import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';

import { GENERATION_API_BASE_URL, SEGMENTATION_MODE } from './api-config';
import { BoundingBox, FurnitureMask, Point } from './models';

/**
 * Antwort von `POST /segment_selection`. Koordinaten normiert auf 0–1 (x nach rechts,
 * y nach unten), damit die Bildauflösung keine Rolle spielt.
 */
interface SegmentResponse {
  /** Ein Umriss = Liste von `[x, y]`. Mehrere bei verdeckten Teilen. */
  polygons: [number, number][][];
  /** Konfidenz der Maske, nur zur Info. */
  score?: number;
}

/** Wie viele Punkte ein Umriss höchstens behält — reicht für eine saubere Kontur. */
const MAX_POINTS_PER_POLYGON = 400;
const SEGMENT_TIMEOUT_MS = 20_000;

/**
 * Macht aus einem gezogenen Rahmen eine exakte Objektauswahl.
 *
 * Backend: generation-backend-python, SAM 2.1 (`app/sam_selection.py`).
 * `POST /segment_selection` als multipart mit
 * - `image`: das Foto,
 * - `photo_id`: stabile ID des Fotos, damit das Backend das Bild-Embedding
 *   cachen kann (der teure Teil von SAM läuft so nur einmal pro Foto),
 * - `box`: JSON `[x0, y0, x1, y1]`, normiert auf 0–1.
 *
 * Antwort `200 { polygons, score? }` (siehe `SegmentResponse`).
 */
@Injectable({ providedIn: 'root' })
export class SegmentationService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = inject(GENERATION_API_BASE_URL);
  private readonly mode = inject(SEGMENTATION_MODE);

  async segment(photo: { id: string; dataUrl: string }, box: BoundingBox): Promise<FurnitureMask> {
    if (this.mode === 'mock') return mockSegment(box);

    const image = await (await fetch(photo.dataUrl)).blob();
    const form = new FormData();
    form.append('image', image, 'room.png');
    form.append('photo_id', photo.id);
    form.append(
      'box',
      JSON.stringify([
        box.x / 100,
        box.y / 100,
        (box.x + box.width) / 100,
        (box.y + box.height) / 100,
      ]),
    );

    const response = await firstValueFrom(
      this.http
        .post<SegmentResponse>(`${this.baseUrl}/segment_selection`, form)
        .pipe(timeout(SEGMENT_TIMEOUT_MS)),
    );
    const mask = toMask(response);
    if (!mask) throw new Error('Segmentierung lieferte keinen Umriss.');
    return mask;
  }
}

function toMask(response: SegmentResponse | null): FurnitureMask | null {
  const polygons = (response?.polygons ?? [])
    .map((polygon) => decimate(polygon.map(([x, y]) => ({ x: x * 100, y: y * 100 }))))
    .filter((polygon) => polygon.length >= 3)
    .sort((a, b) => area(b) - area(a));
  if (polygons.length === 0) return null;
  return { polygons, bounds: boundsOf(polygons.flat()) };
}

function decimate(points: Point[]): Point[] {
  if (points.length <= MAX_POINTS_PER_POLYGON) return points;
  const step = points.length / MAX_POINTS_PER_POLYGON;
  return Array.from({ length: MAX_POINTS_PER_POLYGON }, (_, i) => points[Math.floor(i * step)]);
}

/** Flächeninhalt (Gaußsche Trapezformel), um den Hauptumriss zu finden. */
function area(points: Point[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum / 2);
}

export function boundsOf(points: Point[]): BoundingBox {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** Platzhalter ohne Backend: Ellipse, leicht kleiner als der Rahmen. */
async function mockSegment(box: BoundingBox): Promise<FurnitureMask> {
  await new Promise((resolve) => setTimeout(resolve, 700));
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const rx = (box.width / 2) * 0.9;
  const ry = (box.height / 2) * 0.9;
  const polygon = Array.from({ length: 48 }, (_, i) => {
    const t = (i / 48) * Math.PI * 2;
    return { x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) };
  });
  return { polygons: [polygon], bounds: boundsOf(polygon) };
}
