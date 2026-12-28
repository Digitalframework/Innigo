import type { FurnitureCategory } from './furniture-catalog';
import { PhotoMeta } from './photo-meta';

export type DesignMode = 'redesign' | 'furniture';

export const ROOM_TYPES = [
  'Wohnzimmer',
  'Schlafzimmer',
  'Küche',
  'Badezimmer',
  'Büro',
  'Esszimmer',
  'Sonstiges',
] as const;
export type RoomType = (typeof ROOM_TYPES)[number];

export const STYLE_TYPES = [
  'Modern',
  'Minimalistisch',
  'Skandinavisch',
  'Industrial',
  'Rustikal',
  'Japandi',
  'Luxus',
  'Klassisch',
] as const;
export type StyleType = (typeof STYLE_TYPES)[number];

export interface BoundingBox {
  x: number; // percentage of image width, 0-100
  y: number; // percentage of image height, 0-100
  width: number;
  height: number;
}

/** Punkt in Prozent der Bildbreite bzw. -höhe (0–100). */
export interface Point {
  x: number;
  y: number;
}

/**
 * Exakte Objektauswahl aus der Segmentierung (Segment Anything o. Ä.).
 * Alle Koordinaten in Prozent des Bildes.
 */
export interface FurnitureMask {
  /** Umrisse des Objekts; der größte zuerst. Mehrere bei verdeckten Teilen. */
  polygons: Point[][];
  /** Umgebendes Rechteck aller Umrisse. */
  bounds: BoundingBox;
}

/** `pending`: wird erkannt · `ready`: Maske da · `failed`: nur der Rahmen gilt. */
export type SegmentationState = 'pending' | 'ready' | 'failed';

/** Womit ein markiertes Möbelstück ersetzt wird: gleiche Art, oder frei benannt. */
export type ReplaceMode = 'same' | 'custom';

export interface FurnitureItem {
  id: string;
  /** Auf welchem Raumfoto der Rahmen gezeichnet wurde (`RoomPhoto.id`). */
  photoId: string;
  label: string;
  box: BoundingBox;
  replaceMode: ReplaceMode;
  /** Nur bei `replaceMode === 'custom'` gefüllt. */
  replacement: string;
  segmentation: SegmentationState;
  /** Exakte Auswahl; `null`, solange sie läuft oder wenn sie fehlschlug. */
  mask: FurnitureMask | null;
  /**
   * Verschiebung in Prozent des Bildes. `{0, 0}`: das neue Möbelstück
   * entsteht an derselben Stelle, sonst wird das alte entfernt und das neue
   * an der verschobenen Position eingesetzt.
   */
  offset: Point;
}

/** Fläche, die ein Möbelstück im Bild einnimmt: Maske, sonst Rahmen. */
export function furnitureBounds(item: FurnitureItem): BoundingBox {
  return item.mask?.bounds ?? item.box;
}

export function isFurnitureMoved(item: FurnitureItem): boolean {
  return Math.abs(item.offset.x) > 0.01 || Math.abs(item.offset.y) > 0.01;
}

/**
 * Eine im Möbel-Panel angeklickte Katalogkachel.
 *
 * `itemId` ist die Identität in der Oberfläche, `imageId` die des Bilds in
 * generation-backend. Beides getrennt zu halten ist nötig, weil der noch
 * vorhandene Mock-Katalog Kacheln ohne serverseitiges Bild liefert — die
 * tragen `imageId: null` und dürfen in keinen Request wandern.
 */
export interface CatalogSelection {
  itemId: string;
  imageId: number | null;
  /** Katalog-Kategorie (z. B. `Armchair`): womit ein markiertes Möbel ersetzt wird. */
  category?: FurnitureCategory;
  /** Anzeigename, damit die Auswahl ohne erneuten Katalogzugriff darstellbar ist. */
  name: string;
}

/** Ein hochgeladenes Foto des Raums. */
export interface RoomPhoto {
  cleaned?: boolean;
  id: string;
  dataUrl: string;
  /** Kameradaten aus dem Originalfoto (Brennweite usw.), siehe photo-meta.ts. */
  meta?: PhotoMeta | null;
}

/**
 * Höchstzahl an Fotos desselben Raums. Eines genügt für die Generierung.
 *
 * VGGT rekonstruiert Maße und Wände aus mehreren Blickwinkeln deutlich genauer
 * als aus einem; das Backend nimmt bis zu drei. Das Hauptfoto ist das, in das
 * die Möbel eingesetzt werden — die anderen dienen nur der Rekonstruktion.
 */
export const MAX_ROOM_PHOTOS = 3;

export interface GeneratedResult {
  generatedImageId?: string | null;
  id: string;
  imageUrl: string;
}

export type GenerationCount = 1 | 2 | 3 | 4;

/**
 * Ergebnis von „Validieren“: das 80-cm-Bodenraster als transparentes PNG in
 * Größe des Hauptfotos, wie generation-backend-python es aus der
 * VGGT-Rekonstruktion berechnet. A1 ist vorne links, Buchstaben laufen nach
 * rechts, Zahlen zur Rückwand.
 */
export interface FloorGridOverlay {
  /** Blob-URL des transparenten Raster-PNGs. */
  imageUrl: string;
  columns: number;
  rows: number;
  cellSizeM: number;
  /** Letztes Feld hinten rechts, z. B. „F7“. */
  lastCell: string;
  /** `back wall` oder `camera` (keine Rückwand erkannt). */
  alignedTo: string;
  /** Fotos, für die das Raster gilt (Hauptfoto zuerst) — ändern sie sich, ist es veraltet. */
  photoKey: string;
}
