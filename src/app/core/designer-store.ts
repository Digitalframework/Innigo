import { Injectable, computed, signal } from '@angular/core';
import {
  CatalogSelection,
  DesignMode,
  FurnitureItem,
  FloorGridOverlay,
  FurnitureMask,
  GeneratedResult,
  GenerationCount,
  MAX_ROOM_PHOTOS,
  RoomPhoto,
  RoomType,
  Point,
  SegmentationState,
  StyleType,
} from './models';
import { readPhotoMeta } from './photo-meta';

let uid = 0;
export function nextId(prefix: string): string {
  uid += 1;
  return `${prefix}-${uid}`;
}

@Injectable({ providedIn: 'root' })
export class DesignerStore {
  /** Hochgeladene Fotos desselben Raums, in Upload-Reihenfolge (max. 3). */
  readonly photos = signal<RoomPhoto[]>([]);
  /** Das groß angezeigte Foto — hier werden Möbel markiert und eingesetzt. */
  readonly mainPhotoId = signal<string | null>(null);

  readonly mainPhoto = computed(
    () => this.photos().find((p) => p.id === this.mainPhotoId()) ?? this.photos()[0] ?? null,
  );
  /** Data-URL des Hauptfotos — `null`, solange nichts hochgeladen ist. */
  readonly uploadedImage = computed(() => this.mainPhoto()?.dataUrl ?? null);
  /** Die übrigen Fotos, als kleine Vorschauen über dem Hauptfoto. */
  readonly otherPhotos = computed(() => this.photos().filter((p) => p !== this.mainPhoto()));
  readonly canAddPhoto = computed(() => this.photos().length < MAX_ROOM_PHOTOS);
  /** Wie viele weitere Ansichten noch möglich sind (Empfehlung, keine Pflicht). */
  readonly missingPhotos = computed(() => Math.max(0, MAX_ROOM_PHOTOS - this.photos().length));
  /** Für das Backend: Hauptfoto zuerst (wird komponiert), dann die anderen Ansichten. */
  readonly photosForGeneration = computed(() => {
    const main = this.mainPhoto();
    return main ? [main, ...this.otherPhotos()].map((p) => p.dataUrl) : [];
  });
  /** Kameradaten in derselben Reihenfolge wie `photosForGeneration`. */
  readonly photoMetaForGeneration = computed(() => {
    const main = this.mainPhoto();
    return main ? [main, ...this.otherPhotos()].map((p) => p.meta ?? null) : [];
  });
  /** Foto-IDs in derselben Reihenfolge wie `photosForGeneration`. */
  readonly photoIdsForGeneration = computed(() => {
    const main = this.mainPhoto();
    return main ? [main, ...this.otherPhotos()].map((p) => p.id) : [];
  });
  /** Möbelrahmen, die auf dem aktuell großen Foto gezeichnet wurden. */
  readonly furnitureOnMainPhoto = computed(() =>
    this.furniture().filter((item) => item.photoId === this.mainPhoto()?.id),
  );
  /**
   * Markierte Möbel des Hauptfotos, die ersetzt werden — in Markier-Reihenfolge.
   * Je markiertem Möbelstück wird genau ein Katalog-Möbel gewählt (1. ↔ 1. usw.).
   */
  readonly markedForReplacement = computed(() =>
    this.furnitureOnMainPhoto().filter((item) => item.label.trim()),
  );

  readonly mode = signal<DesignMode | null>(null);
  readonly room = signal<RoomType | null>(null);
  readonly style = signal<StyleType | null>(null);
  readonly furniture = signal<FurnitureItem[]>([]);
  readonly generationCount = signal<GenerationCount>(1);
  readonly isGenerating = signal(false);
  readonly results = signal<GeneratedResult[]>([]);

  /** Bodenraster aus „Validieren“ — gilt nur für die Fotos, aus denen es berechnet wurde. */
  readonly floorGrid = signal<FloorGridOverlay | null>(null);
  readonly floorGridVisible = signal(false);
  readonly isValidating = signal(false);
  /** Schlüssel der aktuellen Fotoauswahl, Hauptfoto zuerst. */
  readonly photoKey = computed(() => this.photoIdsForGeneration().join('|'));
  /** Das Raster, wenn es zu den aktuellen Fotos passt; sonst `null`. */
  readonly currentFloorGrid = computed(() => {
    const grid = this.floorGrid();
    return grid && grid.photoKey === this.photoKey() ? grid : null;
  });
  /** Im Möbel-Panel angeklickte Katalogkacheln. */
  readonly catalogSelection = signal<CatalogSelection[]>([]);

  /** Kachel-IDs der Auswahl — für die Markierung im Panel. */
  readonly catalogSelectionIds = computed(() =>
    this.catalogSelection().map((entry) => entry.itemId),
  );

  /**
   * Bild-IDs der ausgewählten Möbel, wie generation-backend sie kennt.
   *
   * Kacheln ohne `imageId` (Mock-Katalog) fallen raus — die Liste enthält
   * damit nur IDs, die serverseitig auflösbar sind.
   */
  readonly selectedFurnitureImageIds = computed(() =>
    this.catalogSelection()
      .map((entry) => entry.imageId)
      .filter((id): id is number => id !== null),
  );

  readonly hasProject = computed(() => this.mode() !== null);
  readonly canGenerate = computed(() => {
    if (this.photos().length === 0) return false;
    if (this.mode() === 'redesign') return !!this.room() && !!this.style();
    if (this.mode() === 'furniture') {
      const marked = this.markedForReplacement().length;
      const chosen = this.selectedFurnitureImageIds().length;
      // Je markiertem Möbelstück genau ein Katalog-Möbel.
      if (marked > 0) return chosen === marked;
      return !!this.mainPhoto()?.cleaned && chosen > 0;
    }
    return false;
  });

  /** Fügt ein Foto hinzu; das erste wird Hauptfoto. `false`, wenn schon drei da sind. */
  addPhoto(dataUrl: string): boolean {
    if (!this.canAddPhoto()) return false;
    const photo: RoomPhoto = { id: nextId('photo'), dataUrl, meta: readPhotoMeta(dataUrl) };
    this.photos.update((list) => [...list, photo]);
    if (!this.mainPhotoId()) this.mainPhotoId.set(photo.id);
    this.results.set([]);
    return true;
  }

  replaceWithCleanedPhoto(id: string, dataUrl: string): boolean {
    if (!this.photos().some(photo => photo.id === id)) return false;
    // Das bereinigte Bild hat keine EXIF-Daten, stammt aber aus derselben Kamera.
    const original = this.photos().find(photo => photo.id === id);
    const cleaned = { id: nextId('photo'), dataUrl, cleaned: true, meta: original?.meta ?? null };
    const wasMain = this.mainPhoto()?.id === id;
    this.photos.update(photos => photos.map(photo => photo.id === id ? cleaned : photo));
    if (wasMain) this.mainPhotoId.set(cleaned.id);
    this.furniture.update(items => items.filter(item => item.photoId !== id));
    this.setFloorGrid(null);
    return true;
  }

  setMainPhoto(id: string): void {
    if (this.photos().some((p) => p.id === id)) this.mainPhotoId.set(id);
  }

  /** Entfernt ein Foto samt der darauf gezeichneten Möbelrahmen. */
  removePhoto(id: string): void {
    this.photos.update((list) => list.filter((p) => p.id !== id));
    this.furniture.update((list) => list.filter((item) => item.photoId !== id));
    if (this.mainPhotoId() === id) this.mainPhotoId.set(this.photos()[0]?.id ?? null);
    this.results.set([]);
  }

  setMode(mode: DesignMode): void {
    this.mode.set(mode);
  }

  setRoomAndStyle(room: RoomType, style: StyleType): void {
    this.room.set(room);
    this.style.set(style);
  }

  /**
   * Neuer Rahmen — gehört zum aktuell großen Foto. Die Segmentierung startet
   * als `pending`. Gibt die neue ID zurück, `null` ohne Foto.
   */
  addFurniture(
    item: Pick<FurnitureItem, 'label' | 'replaceMode' | 'replacement' | 'box'>,
  ): string | null {
    const photoId = this.mainPhoto()?.id;
    if (!photoId) return null;
    const id = nextId('furniture');
    this.furniture.update((list) => [
      ...list,
      { ...item, id, photoId, segmentation: 'pending', mask: null, offset: { x: 0, y: 0 } },
    ]);
    return id;
  }

  setSegmentation(id: string, segmentation: SegmentationState, mask: FurnitureMask | null): void {
    this.updateFurniture(id, { segmentation, mask });
  }

  moveFurniture(id: string, offset: Point): void {
    this.updateFurniture(id, { offset });
  }

  updateFurniture(id: string, patch: Partial<FurnitureItem>): void {
    this.furniture.update((list) =>
      list.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
  }

  removeFurniture(id: string): void {
    this.furniture.update((list) => list.filter((item) => item.id !== id));
  }

  toggleCatalogItem(item: CatalogSelection): void {
    this.catalogSelection.update((list) =>
      list.some((entry) => entry.itemId === item.itemId)
        ? list.filter((entry) => entry.itemId !== item.itemId)
        : [...list, item],
    );
  }

  isCatalogItemSelected(itemId: string): boolean {
    return this.catalogSelection().some((entry) => entry.itemId === itemId);
  }

  /** Neues Raster übernehmen (altes Blob freigeben) und gleich anzeigen. */
  setFloorGrid(grid: FloorGridOverlay | null): void {
    const previous = this.floorGrid();
    if (previous && previous.imageUrl !== grid?.imageUrl) URL.revokeObjectURL(previous.imageUrl);
    this.floorGrid.set(grid);
    this.floorGridVisible.set(grid !== null);
  }

  setGenerationCount(count: GenerationCount): void {
    this.generationCount.set(count);
  }

  resetProject(): void {
    this.photos.set([]);
    this.mainPhotoId.set(null);
    this.mode.set(null);
    this.room.set(null);
    this.style.set(null);
    this.furniture.set([]);
    this.results.set([]);
    this.catalogSelection.set([]);
    this.isGenerating.set(false);
    this.setFloorGrid(null);
    this.isValidating.set(false);
  }
}
