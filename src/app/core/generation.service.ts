import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { GENERATION_API_BASE_URL, GENERATION_MODE } from './api-config';
import { nextId } from './designer-store';
import {
  DesignMode,
  FurnitureItem,
  GeneratedResult,
  GenerationCount,
  RoomType,
  StyleType,
} from './models';

/** Was für eine Generierung an generation-backend-python geht. */
export interface GenerationRequest {
  /** Hochgeladenes Raumfoto als Data-URL. */
  roomImage: string;
  /** Katalog-Bild-IDs aus generation-backend — mindestens eine. */
  imageIds: number[];
  prompt: string;
}

/** Fortschritt über alle Bilder eines Klicks auf „Generieren“. */
export interface GenerationProgress {
  total: number;
  queued: number;
  running: number;
  done: number;
  failed: number;
}

export interface GenerationOutcome {
  results: GeneratedResult[];
  /** Fehlermeldungen der Bilder, die nicht erstellt werden konnten. */
  failures: string[];
  /** Guthaben nach der letzten erfolgreichen Abbuchung, falls bekannt. */
  balance: number | null;
}

/** Eine für Nutzer formulierte Fehlermeldung. */
export class GenerationError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

/** Antwort von `POST /api/generate` und `GET /api/jobs/{id}`. */
interface JobResponse {
  jobId: string;
  status: 'queued' | 'running' | 'charging' | 'done' | 'failed';
  tokensSpent?: number;
  balance?: number;
  error?: { code: string; message: string };
}

type JobStatus = JobResponse['status'];

const POLL_INTERVAL_MS = 2500;
/** Länger als VGGT + FLUX im ungünstigsten Fall, inklusive Warteschlange. */
const MAX_WAIT_MS = 10 * 60_000;

/**
 * Bildgenerierung über generation-backend-python.
 *
 * Das Backend arbeitet mit Jobs: `POST /generate` antwortet sofort mit 202 und
 * einer `jobId`, die Generierung läuft im Hintergrund (lokal im Thread-Pool,
 * in Google Cloud über Cloud Tasks). Hier wird pro gewünschtem Bild ein Job
 * gestartet und dann `GET /jobs/{id}` abgefragt, bis er fertig ist.
 *
 * Mit `GENERATION_MODE = 'mock'` gibt es stattdessen Platzhalterbilder ohne Backend.
 */
@Injectable({ providedIn: 'root' })
export class GenerationService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = inject(GENERATION_API_BASE_URL);
  private readonly mode = inject(GENERATION_MODE);

  async generate(
    request: GenerationRequest,
    count: GenerationCount,
    onProgress?: (progress: GenerationProgress) => void,
  ): Promise<GenerationOutcome> {
    if (this.mode === 'mock') return mockGenerate(count);

    if (request.imageIds.length === 0) {
      throw new GenerationError(
        'Bitte wähle im Möbel-Panel mindestens ein Möbelstück aus dem Katalog aus — ' +
          'es wird in deinen Raum eingesetzt.',
        'no_catalogue_images',
      );
    }

    const room = await (await fetch(request.roomImage)).blob();

    // Nacheinander starten: Scheitert schon der erste (z. B. zu wenig Guthaben),
    // werden keine weiteren Jobs angelegt.
    const jobIds: string[] = [];
    for (let i = 0; i < count; i += 1) {
      try {
        jobIds.push(await this.submit(request, room));
      } catch (err) {
        if (jobIds.length === 0) throw toGenerationError(err);
        break; // Die bereits gestarteten Bilder trotzdem abholen.
      }
    }

    const states = new Map<string, JobStatus>(jobIds.map((id) => [id, 'queued']));
    const report = () => onProgress?.(summarize(count, [...states.values()]));
    report();

    const settled = await Promise.allSettled(
      jobIds.map((id) =>
        this.waitForJob(id, (status) => {
          states.set(id, status);
          report();
        }),
      ),
    );

    const results: GeneratedResult[] = [];
    const failures: string[] = [];
    let balance: number | null = null;
    for (const outcome of settled) {
      if (outcome.status === 'fulfilled') {
        results.push(outcome.value.result);
        if (outcome.value.balance !== null) balance = outcome.value.balance;
      } else {
        failures.push(toGenerationError(outcome.reason).message);
      }
    }
    if (jobIds.length < count) {
      failures.push(`${count - jobIds.length} Bild(er) konnten nicht gestartet werden.`);
    }
    if (results.length === 0) {
      throw new GenerationError(failures[0] ?? 'Die Generierung ist fehlgeschlagen.');
    }
    return { results, failures, balance };
  }

  private async submit(request: GenerationRequest, room: Blob): Promise<string> {
    const form = new FormData();
    form.append('prompt', request.prompt);
    form.append('image_ids', JSON.stringify(request.imageIds));
    form.append('rooms', room, 'room1.png');
    const job = await firstValueFrom(this.http.post<JobResponse>(`${this.baseUrl}/generate`, form));
    return job.jobId;
  }

  private async waitForJob(
    jobId: string,
    onStatus: (status: JobStatus) => void,
  ): Promise<{ result: GeneratedResult; balance: number | null }> {
    const deadline = Date.now() + MAX_WAIT_MS;
    while (Date.now() < deadline) {
      const job = await firstValueFrom(this.http.get<JobResponse>(`${this.baseUrl}/jobs/${jobId}`));
      onStatus(job.status);

      if (job.status === 'done') {
        const image = await firstValueFrom(
          this.http.get(`${this.baseUrl}/jobs/${jobId}/image`, { responseType: 'blob' }),
        );
        return {
          result: { id: nextId('result'), imageUrl: URL.createObjectURL(image) },
          balance: job.balance ?? null,
        };
      }
      if (job.status === 'failed') {
        throw new GenerationError(messageFor(job.error?.code, job.error?.message), job.error?.code);
      }
      await delay(POLL_INTERVAL_MS);
    }
    throw new GenerationError(
      'Die Generierung dauert ungewöhnlich lange. Bitte später erneut versuchen.',
      'timeout',
    );
  }
}

// ---- Prompt ----

const ROOM_EN: Record<RoomType, string> = {
  Wohnzimmer: 'living room',
  Schlafzimmer: 'bedroom',
  Küche: 'kitchen',
  Badezimmer: 'bathroom',
  Büro: 'home office',
  Esszimmer: 'dining room',
  Sonstiges: 'room',
};

const STYLE_EN: Record<StyleType, string> = {
  Modern: 'modern',
  Minimalistisch: 'minimalist',
  Skandinavisch: 'Scandinavian',
  Industrial: 'industrial',
  Rustikal: 'rustic',
  Japandi: 'Japandi',
  Luxus: 'luxury',
  Klassisch: 'classic',
};

/** Baut den Text-Prompt aus den Angaben im Designer. */
export function buildGenerationPrompt(input: {
  mode: DesignMode | null;
  room: RoomType | null;
  style: StyleType | null;
  furniture: FurnitureItem[];
}): string {
  const parts: string[] = [];
  if (input.mode === 'redesign' && input.room && input.style) {
    parts.push(`Redesign this ${ROOM_EN[input.room]} in a ${STYLE_EN[input.style]} interior style.`);
  }
  if (input.mode === 'furniture' && input.furniture.length > 0) {
    const swaps = input.furniture.map((item) =>
      item.replaceMode === 'custom' && item.replacement.trim()
        ? `replace the ${item.label} with ${item.replacement.trim()}`
        : `replace the ${item.label} with a new ${item.label}`,
    );
    parts.push(`In this room, ${swaps.join('; ')}. Keep everything else unchanged.`);
  }
  parts.push('Place the selected catalogue furniture naturally in the room.');
  parts.push('Photorealistic interior photograph, natural lighting.');
  return parts.join(' ');
}

// ---- Helpers ----

function summarize(total: number, states: JobStatus[]): GenerationProgress {
  const count = (...wanted: JobStatus[]) => states.filter((s) => wanted.includes(s)).length;
  return {
    total,
    queued: count('queued'),
    running: count('running', 'charging'),
    done: count('done'),
    failed: count('failed'),
  };
}

const MESSAGES: Record<string, string> = {
  insufficient_tokens: 'Dein Guthaben reicht für diese Generierung nicht aus.',
  content_moderated:
    'Der Inhaltsfilter hat die Anfrage abgelehnt. Bitte passe Foto oder Auswahl an.',
  placement_conflict:
    'Die Möbel passen so nicht in den Raum. Bitte wähle weniger oder kleinere Stücke.',
  scene_unsolvable:
    'Der Raum konnte auf dem Foto nicht erkannt werden. Bitte nutze ein anderes Foto.',
  unauthorized: 'Deine Sitzung ist abgelaufen. Bitte erneut generieren.',
  model_unavailable: 'Die Bildgenerierung ist gerade nicht verfügbar.',
  generation_timeout: 'Die Bildgenerierung hat zu lange gedauert. Bitte erneut versuchen.',
  upstream_unavailable: 'Ein Dienst ist gerade nicht erreichbar. Bitte später erneut versuchen.',
};

function messageFor(code?: string, fallback?: string): string {
  return (code && MESSAGES[code]) || fallback || 'Die Generierung ist fehlgeschlagen.';
}

function toGenerationError(err: unknown): GenerationError {
  if (err instanceof GenerationError) return err;
  if (err instanceof HttpErrorResponse) {
    // 0: kein Backend; 502/504 vom Dev-Proxy, wenn Port 5000 nicht antwortet.
    if (err.status === 0 || ((err.status === 502 || err.status === 504) && !err.error?.error)) {
      return new GenerationError(
        'Das Generierungs-Backend ist nicht erreichbar (läuft generation-backend-python auf Port 5000?).',
        'unreachable',
      );
    }
    const body = err.error as { error?: string; message?: string } | null;
    return new GenerationError(messageFor(body?.error, body?.message), body?.error);
  }
  return new GenerationError('Die Generierung ist fehlgeschlagen.');
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---- Mock (GENERATION_MODE = 'mock') ----

const PLACEHOLDER_SEEDS = ['innigo-a', 'innigo-b', 'innigo-c', 'innigo-d', 'innigo-e', 'innigo-f'];

async function mockGenerate(count: GenerationCount): Promise<GenerationOutcome> {
  const seeds = shuffle(PLACEHOLDER_SEEDS).slice(0, count);
  await delay(2400);
  return {
    results: seeds.map((seed) => ({
      id: nextId('result'),
      imageUrl: `https://picsum.photos/seed/${seed}-${Date.now()}/900/650`,
    })),
    failures: [],
    balance: null,
  };
}

function shuffle<T>(arr: readonly T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
