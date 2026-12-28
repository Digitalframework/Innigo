import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { API_BASE_URL, GENERATION_API_BASE_URL, GENERATION_MODE } from './api-config';
import { nextId } from './designer-store';
import { PhotoMeta } from './photo-meta';
import type { FurnitureCategory } from './furniture-catalog';
import {
  CatalogSelection,
  DesignMode,
  FloorGridOverlay,
  FurnitureItem,
  GeneratedResult,
  GenerationCount,
  RoomType,
  StyleType,
  isFurnitureMoved,
} from './models';

/** Was für eine Generierung an generation-backend-python geht. */
export interface GenerationRequest {
  /**
   * Fotos desselben Raums als Data-URLs, Hauptfoto zuerst. Alle gehen an VGGT;
   * in das erste werden die Möbel eingesetzt.
   */
  roomImages: string[];
  /** Kameradaten je Foto, gleiche Reihenfolge wie `roomImages` (Brennweite für VGGT). */
  roomMeta?: (PhotoMeta | null)[];
  /**
   * Hauptfoto ist schon mit „Raum leeren“ geleert: Bei „Raum komplett neu
   * gestalten“ radiert das Backend sonst die vorhandenen Möbel aus und lässt
   * den Raum in derselben Generierung leeren.
   */
  roomAlreadyEmpty?: boolean;
  designMode?: DesignMode | 'cleanup' | null;
  cleanupContext?: DesignMode | null;
  /** Katalog-Bild-IDs aus generation-backend — mindestens eine. */
  imageIds: number[];
  prompt: string;
  /**
   * Position je Katalog-Möbel (gleiche Reihenfolge wie `imageIds`) und was es
   * ersetzt. Geht als JSON-Feld `edits` an `/generate`.
   */
  edits?: FurnitureEdit[];
}

/** Ein Möbel-Austausch für das Backend — Koordinaten normiert auf 0–1. */
/**
 * Eine Platzierung: ein Katalog-Möbel an einer Position, als Ersatz für ein
 * markiertes Möbelstück. Beliebig viele, auch mehrfach dasselbe Katalog-Möbel.
 * Koordinaten normiert auf 0–1, bezogen auf das Hauptfoto (`roomImages[0]`).
 */
export interface FurnitureEdit {
  /** Welches Katalog-Möbel hier steht — eine der `imageIds`. */
  image_id: number;
  /**
   * Wo das neue Möbel auf dem Boden steht: Mitte der Unterkante der
   * (verschobenen) Auswahl. Unverschoben = an Ort und Stelle ersetzen.
   */
  position: [number, number];
  /** Umriss des alten Möbelstücks — wird vor dem Einsetzen entfernt. */
  remove: [number, number][][];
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
  generatedImageId?: string;
  status: 'queued' | 'running' | 'charging' | 'done' | 'failed';
  tokensSpent?: number;
  balance?: number;
  error?: { code: string; message: string };
}

type JobStatus = JobResponse['status'];

const POLL_INTERVAL_MS = 2500;
/** Fehler, nach denen ein Bild neu versucht wird — vor allem das FLUX-Rate-Limit. */
const RETRYABLE_CODES = new Set(['upstream_unavailable', 'generation_timeout']);
/** Pausen vor dem 1., 2. und 3. neuen Versuch eines Bildes. */
const RETRY_DELAYS_MS = [5_000, 10_000, 20_000];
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
  private readonly imageApi = inject(API_BASE_URL);

  async generate(
    request: GenerationRequest,
    count: GenerationCount,
    onProgress?: (progress: GenerationProgress) => void,
  ): Promise<GenerationOutcome> {
    if (this.mode === 'mock') return mockGenerate(count);

    if (request.designMode !== 'cleanup' && request.imageIds.length === 0) {
      throw new GenerationError(
        'Bitte wähle im Möbel-Panel mindestens ein Möbelstück aus dem Katalog aus — ' +
          'es wird in deinen Raum eingesetzt.',
        'no_catalogue_images',
      );
    }

    const rooms = await Promise.all(
      request.roomImages.map(async (dataUrl) => (await fetch(dataUrl)).blob()),
    );

    // Nacheinander starten: Scheitert schon der erste (z. B. zu wenig Guthaben),
    // werden keine weiteren Jobs angelegt.
    const jobIds: string[] = [];
    for (let i = 0; i < count; i += 1) {
      try {
        jobIds.push(await this.submit(request, rooms));
      } catch (err) {
        if (jobIds.length === 0) throw toGenerationError(err);
        break; // Die bereits gestarteten Bilder trotzdem abholen.
      }
    }

    // Ein Status je Bild, nicht je Job: ein wiederholtes Bild bekommt einen
    // neuen Job, bleibt aber dasselbe Bild in der Fortschrittsanzeige.
    const states: JobStatus[] = jobIds.map(() => 'queued');
    const report = () => onProgress?.(summarize(count, states));
    report();

    const settled = await Promise.allSettled(
      jobIds.map((id, slot) =>
        this.runWithRetry(id, request, rooms, (status) => {
          states[slot] = status;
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

  /**
   * Wartet auf einen Job und startet ihn bei vorübergehenden Fehlern neu.
   *
   * Mehrere Bilder laufen gleichzeitig, und die FLUX-API lehnt dann oft einzelne
   * Anfragen ab („Rate limited by the FLUX API“, Code `upstream_unavailable`).
   * Ein gescheiterter Job kostet nichts — abgebucht wird erst nach dem Bild —,
   * also wird er nach einer kurzen, wachsenden Pause einfach neu eingereicht.
   */
  private async runWithRetry(
    jobId: string,
    request: GenerationRequest,
    rooms: Blob[],
    onStatus: (status: JobStatus) => void,
  ): Promise<{ result: GeneratedResult; balance: number | null }> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.waitForJob(jobId, onStatus);
      } catch (err) {
        const error = toGenerationError(err);
        if (attempt >= RETRY_DELAYS_MS.length || !RETRYABLE_CODES.has(error.code ?? '')) {
          throw error;
        }
        onStatus('queued');
        await delay(RETRY_DELAYS_MS[attempt] + Math.random() * 1000);
        jobId = await this.submit(request, rooms);
      }
    }
  }

  /**
   * „Validieren“: das 80-cm-Bodenraster für das Hauptfoto, ohne FLUX und ohne
   * Tokens. Dieselben Fotos wie bei der Generierung, damit das Raster genau die
   * Rekonstruktion zeigt, die eine Generierung verwenden würde.
   */
  async validateRoom(
    roomImages: string[],
    photoKey: string,
    roomMeta: (PhotoMeta | null)[] = [],
  ): Promise<FloorGridOverlay> {
    if (this.mode === 'mock') {
      throw new GenerationError('Das Raster braucht das echte Backend (GENERATION_MODE = api).');
    }
    if (roomImages.length === 0) {
      throw new GenerationError('Bitte lade zuerst ein Foto des Raums hoch.');
    }
    const form = new FormData();
    const rooms = await Promise.all(roomImages.map(async (url) => (await fetch(url)).blob()));
    rooms.forEach((room, i) => form.append('rooms', room, `room${i + 1}.png`));
    appendRoomMeta(form, roomMeta);

    try {
      const response = await firstValueFrom(
        this.http.post(`${this.baseUrl}/generate/grid`, form, {
          observe: 'response',
          responseType: 'blob',
        }),
      );
      const header = (name: string) => response.headers.get(name) ?? '';
      return {
        imageUrl: URL.createObjectURL(response.body as Blob),
        columns: Number(header('X-Grid-Columns')) || 0,
        rows: Number(header('X-Grid-Rows')) || 0,
        cellSizeM: Number(header('X-Grid-Cell-Size-M')) || 0.8,
        lastCell: header('X-Grid-Last-Cell'),
        alignedTo: header('X-Grid-Aligned-To'),
        photoKey,
      };
    } catch (err) {
      throw toGenerationError(await withJsonBody(err));
    }
  }

  private async submit(request: GenerationRequest, rooms: Blob[]): Promise<string> {
    const form = new FormData();
    if (request.cleanupContext) form.append('cleanup_context', request.cleanupContext);
    if (request.designMode) form.append('design_mode', request.designMode);
    form.append('prompt', request.prompt);
    form.append('image_ids', JSON.stringify(request.imageIds));
    if (request.edits?.length) form.append('edits', JSON.stringify(request.edits));
    // Reihenfolge zählt: room1 ist die Ansicht, in die eingesetzt wird.
    rooms.forEach((room, i) => form.append('rooms', room, `room${i + 1}.png`));
    appendRoomMeta(form, request.roomMeta?.slice(0, rooms.length) ?? []);
    if (request.roomAlreadyEmpty) form.append('room_already_empty', '1');
    const job = await firstValueFrom(this.http.post<JobResponse>(`${this.baseUrl}/generate`, form));
    return job.jobId;
  }

  // Ältere Worker liefern nur das PNG. Dieselbe UUID wie im Worker verhindert
  // einen zweiten Datenbankeintrag, falls die Bestätigung fehlt.
  private async saveResult(jobId: string, image: Blob): Promise<string | null> {
    const form = new FormData();
    form.append('jobId', jobId.replace(
      /^(.{8})(.{4})(.{4})(.{4})(.{12})$/,
      '$1-$2-$3-$4-$5',
    ));
    form.append('file', image, 'result.png');
    try {
      const saved = await firstValueFrom(
        this.http.post<{ id: string }>(`${this.imageApi}/generated-images`, form),
      );
      return saved.id || null;
    } catch {
      // Das bereits bezahlte Bild bleibt auch bei einem Speicherfehler verfügbar.
      return null;
    }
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
        const generatedImageId = job.generatedImageId ?? await this.saveResult(jobId, image);
        return {
          result: {
            id: generatedImageId ?? nextId('result'),
            generatedImageId,
            imageUrl: URL.createObjectURL(image),
          },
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

/** Katalog-Kategorien, wie der englische Prompt sie nennt. */
const CATEGORY_EN: Record<FurnitureCategory, string> = {
  Armchair: 'armchair',
  Coffeetable: 'coffee table',
  Highboard: 'highboard',
  Lowboards: 'lowboard',
  Mediawall: 'media wall',
  Ottoman: 'ottoman',
  Shelves: 'shelf',
  Sideboard: 'sideboard',
  Sidetable: 'side table',
  Sofa: 'sofa',
};

/** Namen aus dem Markier-Dialog auf Englisch; „Sonstiges“-Texte bleiben, wie getippt. */
const LABEL_EN: Record<string, string> = {
  Sofa: 'sofa',
  Couchtisch: 'coffee table',
  Fernseher: 'TV',
  Sessel: 'armchair',
  Lampe: 'lamp',
  Teppich: 'rug',
  Regal: 'shelf',
  Bett: 'bed',
  Schrank: 'wardrobe',
  Esstisch: 'dining table',
  Stuhl: 'chair',
};

/** Baut den Text-Prompt aus den Angaben im Designer. */
export function buildGenerationPrompt(input: {
  mode: DesignMode | null;
  room: RoomType | null;
  style: StyleType | null;
  /** Möbel-Modus: die zu ersetzenden Möbel in Markier-Reihenfolge. */
  furniture: FurnitureItem[];
  /** Möbel-Modus: die im Panel gewählten Katalog-Möbel, gleiche Reihenfolge. */
  selection?: CatalogSelection[];
}): string {
  const parts: string[] = [];
  if (input.mode === 'redesign' && input.room && input.style) {
    parts.push(
      `Redesign this ${ROOM_EN[input.room]} in a ${STYLE_EN[input.style]} interior style.`,
    );
  }
  if (input.mode === 'furniture' && input.furniture.length > 0) {
    // Die Lage steht im Composite und in den `edits`; Richtungswörter wie
    // „weiter rechts“ bezögen sich auf ein Möbelstück, das FLUX nicht mehr sieht.
    // Womit ersetzt wird, bestimmt die Auswahl im Möbel-Panel: das n-te
    // gewählte Katalog-Möbel ersetzt das n-te markierte.
    const swaps = input.furniture.map((item, index) => {
      const chosen = input.selection?.[index];
      const target = chosen?.category
        ? `the catalogue ${CATEGORY_EN[chosen.category]}`
        : 'the catalogue piece';
      const old = LABEL_EN[item.label] ?? item.label;
      return isFurnitureMoved(item)
        ? `remove the ${old}; ${target} stands at the new spot the user chose`
        : `replace the ${old} with ${target} in the same spot`;
    });
    // DEPRECATED: Der Tausch-Satz („remove the …; the catalogue … stands …“) stand
    // im STYLE REQUEST des Backends und doppelte nur # REPLACED FURNITURE und
    // # FIXED POSITIONS. Bei Bedarf wieder aktivieren.
    // parts.push(`In this room, ${swaps.join('; ')}.`);
    void swaps;
    // Kein Prompt im Möbel-Modus: Das Backend beschreibt Positionen (# FIXED
    // POSITIONS), Ausradiertes (# REPLACED FURNITURE) und Aufräumen (# ROOM
    // CLEANUP) selbst; dieser Text hat das nur wiederholt und landete im
    // # STYLE REQUEST. Mit leerem Prompt lässt das Backend den Abschnitt weg.
    // Bei Bedarf wieder aktivieren:
    // parts.push(
    //   'Keep everything else unchanged except for the explicitly requested room cleanup and furniture replacement. ' +
    //     'Preserve all existing furniture and equipment not designated for replacement, while removing small loose clutter.',
    // );
    // parts.push('Keep every catalogue piece exactly where it is placed.');
    // parts.push('Photorealistic interior photograph, natural lighting.');
    return '';
  } else {
    parts.push('Place the selected catalogue furniture naturally in the room.');
  }
  parts.push('Photorealistic interior photograph, natural lighting.');
  return parts.join(' ');
}

/**
 * Jedes markierte Möbelstück des Hauptfotos wird eine Platzierung.
 *
 * Zuordnung zum Katalog: je markiertem Möbelstück genau ein Katalog-Möbel, in
 * derselben Reihenfolge — das erste markierte bekommt das erste gewählte usw.
 * Generieren ist erst möglich, wenn beide Zahlen gleich sind
 * (`DesignerStore.canGenerate`, `unpairedFurnitureCount`).
 */
export function buildFurnitureEdits(
  furniture: FurnitureItem[],
  mainPhotoId: string | null,
  imageIds: number[],
): FurnitureEdit[] {
  if (imageIds.length === 0) return [];
  const n = (v: number) => Math.round(v * 10) / 1000; // % → 0–1, 4 Nachkommastellen
  return markedOnPhoto(furniture, mainPhotoId)
    .slice(0, imageIds.length)
    .map((item, index) => {
      const b = item.mask?.bounds ?? item.box;
      const outline = item.mask?.polygons ?? [
        [
          { x: item.box.x, y: item.box.y },
          { x: item.box.x + item.box.width, y: item.box.y },
          { x: item.box.x + item.box.width, y: item.box.y + item.box.height },
          { x: item.box.x, y: item.box.y + item.box.height },
        ],
      ];
      return {
        image_id: imageIds[index],
        position: [n(b.x + item.offset.x + b.width / 2), n(b.y + item.offset.y + b.height)],
        remove: outline.map((polygon) => polygon.map((p): [number, number] => [n(p.x), n(p.y)])),
      };
    });
}

/** Wie viele markierte Möbel kein Katalog-Möbel abbekommen (0 = alles zugeordnet). */
export function unpairedFurnitureCount(
  furniture: FurnitureItem[],
  mainPhotoId: string | null,
  catalogueCount: number,
): number {
  return Math.max(0, markedOnPhoto(furniture, mainPhotoId).length - catalogueCount);
}

function markedOnPhoto(furniture: FurnitureItem[], photoId: string | null): FurnitureItem[] {
  return furniture.filter((item) => item.label.trim() && item.photoId === photoId);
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

/** Mit `responseType: 'blob'` kommt auch die JSON-Fehlermeldung als Blob — auspacken. */
async function withJsonBody(err: unknown): Promise<unknown> {
  if (!(err instanceof HttpErrorResponse) || !(err.error instanceof Blob)) return err;
  try {
    const body = JSON.parse(await err.error.text());
    return new HttpErrorResponse({
      error: body,
      headers: err.headers,
      status: err.status,
      statusText: err.statusText,
      url: err.url ?? undefined,
    });
  } catch {
    return err;
  }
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

/** `room_meta`: ein Eintrag je Foto (oder `null`), nur wenn irgendein Foto Kameradaten hat. */
function appendRoomMeta(form: FormData, meta: (PhotoMeta | null)[]): void {
  if (meta.some((m) => m)) form.append('room_meta', JSON.stringify(meta.map((m) => m ?? null)));
}
