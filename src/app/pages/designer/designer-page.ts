import { Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { NzIconModule } from 'ng-zorro-antd/icon';
import { NzUploadModule, NzUploadFile } from 'ng-zorro-antd/upload';
import { NzTooltipModule } from 'ng-zorro-antd/tooltip';
import { NzMessageService } from 'ng-zorro-antd/message';

import { DesignerStore } from '../../core/designer-store';
import {
  GenerationError,
  GenerationProgress,
  GenerationService,
  buildFurnitureEdits,
  unpairedFurnitureCount,
  buildGenerationPrompt,
} from '../../core/generation.service';
import { SegmentationService } from '../../core/segmentation.service';
import { UserStore } from '../../core/user-store';
import { AuthService } from '../../core/auth.service';
import {
  BoundingBox,
  FurnitureItem,
  GenerationCount,
  MAX_ROOM_PHOTOS,
  Point,
  RoomType,
  StyleType,
  furnitureBounds,
  isFurnitureMoved,
} from '../../core/models';

import { ModeSelectModal } from './mode-select-modal/mode-select-modal';
import { RoomStyleModal } from './room-style-modal/room-style-modal';
// DEPRECATED: Markier-Dialog, siehe furniture-box-modal.ts — bei Bedarf wieder einbinden.
// import { FurnitureBoxModal, FurnitureDraft } from './furniture-box-modal/furniture-box-modal';
import { FurniturePanel } from './furniture-panel/furniture-panel';
import { LoadingOverlay } from './loading-overlay/loading-overlay';
import { PhotoSetupModal } from './photo-setup-modal/photo-setup-modal';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

@Component({
  selector: 'app-designer-page',
  imports: [
    NzIconModule,
    NzUploadModule,
    NzTooltipModule,
    ModeSelectModal,
    RoomStyleModal,
    // FurnitureBoxModal, // DEPRECATED, siehe oben
    FurniturePanel,
    LoadingOverlay,
    PhotoSetupModal,
  ],
  templateUrl: './designer-page.html',
  styleUrl: './designer-page.scss',
  host: { '(document:keydown.escape)': 'cancelMove()' },
})
export class DesignerPage {
  protected readonly store = inject(DesignerStore);
  private readonly generationService = inject(GenerationService);
  private readonly message = inject(NzMessageService);
  private readonly userStore = inject(UserStore);
  private readonly segmentation = inject(SegmentationService);
  private readonly auth = inject(AuthService);

  /** „Validieren“ (Bodenraster) ist ein Admin-Werkzeug. Nur UI — das Backend prüft selbst. */
  protected readonly isAdmin = computed(() => this.auth.roles().includes('ADMIN'));

  /** Statuszeile im Lade-Overlay, z. B. „1 von 2 fertig · 1 in Arbeit“. */
  protected readonly generationStatus = signal<string | null>(null);

  protected readonly generationOptions: GenerationCount[] = [1, 2, 3, 4];

  protected readonly showModeModal = signal(false);
  /** Vorgeschaltet: weitere Perspektiven anbieten bzw. Hauptbild bestätigen. */
  protected readonly showPhotoSetupModal = signal(false);
  /** Ob der Fotodialog für dieses Projekt schon bestätigt wurde. */
  private readonly photoSetupDone = signal(false);
  protected readonly showRoomStyleModal = signal(false);
  // DEPRECATED (Markier-Dialog): siehe furniture-box-modal.ts.
  // protected readonly showFurnitureModal = signal(false);
  protected readonly selectToolActive = signal(false);
  // DEPRECATED (Markier-Dialog): siehe furniture-box-modal.ts.
  // protected readonly editingFurnitureId = signal<string | null>(null);
  // /** Gerade gezogener Rahmen, dessen Dialog noch offen ist — Abbrechen verwirft ihn. */
  // private readonly newFurnitureId = signal<string | null>(null);

  // ---- Bühne: exakt die Fläche des angezeigten Bildes ----

  private readonly canvasWrapper = viewChild<ElementRef<HTMLElement>>('canvasWrapper');
  private readonly canvasImage = viewChild<ElementRef<HTMLImageElement>>('canvasImage');

  /**
   * Lage des Bildes im Wrapper in px. Rahmen, Masken und Verschiebungen sind
   * in Prozent *des Bildes* gespeichert; das Bild ist per `object-fit: contain`
   * eingepasst und füllt den Wrapper nicht immer, daher diese eigene Ebene.
   */
  protected readonly stage = signal<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);

  /** Laufende Verschiebung: Startpunkt des Zeigers und Ausgangs-Offset. */
  private readonly moving = signal<{ id: string; start: Point; startOffset: Point } | null>(null);
  protected readonly movingId = computed(() => this.moving()?.id ?? null);

  protected readonly furnitureBounds = furnitureBounds;
  protected readonly isFurnitureMoved = isFurnitureMoved;

  private readonly isDragging = signal(false);
  private readonly dragStart = signal<{ x: number; y: number } | null>(null);
  private readonly dragCurrent = signal<{ x: number; y: number } | null>(null);

  protected readonly draftBox = computed<BoundingBox | null>(() => {
    const start = this.dragStart();
    const current = this.dragCurrent();
    if (!start || !current) return null;
    return {
      x: Math.min(start.x, current.x),
      y: Math.min(start.y, current.y),
      width: Math.abs(current.x - start.x),
      height: Math.abs(current.y - start.y),
    };
  });

  // DEPRECATED (Markier-Dialog): siehe furniture-box-modal.ts.
  // protected readonly editingDraft = computed<FurnitureDraft | null>(() => {
  //   const id = this.editingFurnitureId();
  //   // Ein neuer Rahmen öffnet den Dialog im Hinzufügen-Modus.
  //   if (!id || id === this.newFurnitureId()) return null;
  //   const item = this.store.furniture().find((f) => f.id === id);
  //   return item
  //     ? { label: item.label, replaceMode: item.replaceMode, replacement: item.replacement }
  //     : null;
  // });

  /** Nummer des markierten Möbelstücks (1, 2, …) — wie in der Liste im Panel. */
  protected markedNumber(item: FurnitureItem): number {
    return this.store.markedForReplacement().findIndex((entry) => entry.id === item.id) + 1;
  }

  protected readonly maxPhotos = MAX_ROOM_PHOTOS;

  constructor() {
    effect((onCleanup) => {
      const wrapper = this.canvasWrapper()?.nativeElement;
      if (!wrapper) {
        this.stage.set(null);
        return;
      }
      const observer = new ResizeObserver(() => this.updateStage());
      observer.observe(wrapper);
      onCleanup(() => observer.disconnect());
    });
  }

  protected updateStage(): void {
    const wrapper = this.canvasWrapper()?.nativeElement;
    const image = this.canvasImage()?.nativeElement;
    if (!wrapper || !image || !image.complete || image.naturalWidth === 0) {
      this.stage.set(null);
      return;
    }
    const outer = wrapper.getBoundingClientRect();
    const inner = image.getBoundingClientRect();
    this.stage.set({
      left: inner.left - outer.left,
      top: inner.top - outer.top,
      width: inner.width,
      height: inner.height,
    });
  }

  /** Zeigerposition in Prozent des Bildes, ungeklemmt. */
  private toImagePercent(event: PointerEvent): Point | null {
    const image = this.canvasImage()?.nativeElement;
    if (!image) return null;
    const rect = image.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    return {
      x: ((event.clientX - rect.left) / rect.width) * 100,
      y: ((event.clientY - rect.top) / rect.height) * 100,
    };
  }

  /**
   * Dropzone und „+“-Kachel teilen sich das: Jede gewählte Datei wird ein Foto,
   * bis drei erreicht sind. Mehrfachauswahl ist erlaubt.
   */
  protected readonly beforeUpload = (file: NzUploadFile): boolean => {
    const rawFile = file as unknown as File;
    const reader = new FileReader();
    reader.onload = () => {
      const isFirst = this.store.photos().length === 0;
      if (!this.store.addPhoto(reader.result as string)) {
        this.message.info(`Es werden höchstens ${MAX_ROOM_PHOTOS} Fotos verwendet.`);
        return;
      }
      // Erst Fotos klären, dann Modus wählen.
      if (isFirst && !this.photoSetupDone()) this.showPhotoSetupModal.set(true);
    };
    reader.readAsDataURL(rawFile);
    return false;
  };

  protected selectMainPhoto(id: string): void {
    this.store.setMainPhoto(id);
    this.dragStart.set(null);
    this.dragCurrent.set(null);
  }

  protected removePhoto(id: string, event: Event): void {
    event.stopPropagation();
    this.store.removePhoto(id);
  }

  // ---- Photo setup (vor der Modus-Auswahl) ----

  protected openPhotoSetupModal(): void {
    this.showPhotoSetupModal.set(true);
  }

  protected closePhotoSetupModal(): void {
    this.showPhotoSetupModal.set(false);
  }

  protected onPhotoSetupConfirmed(): void {
    this.showPhotoSetupModal.set(false);
    this.photoSetupDone.set(true);
    if (!this.store.mode()) this.showModeModal.set(true);
  }

  // ---- Mode / Room / Style modals ----

  /** Ohne bestätigte Fotos geht es zuerst in den Fotodialog. */
  protected openModeModal(): void {
    if (!this.photoSetupDone()) {
      this.showPhotoSetupModal.set(true);
      return;
    }
    this.showModeModal.set(true);
  }

  protected closeModeModal(): void {
    this.showModeModal.set(false);
  }

  protected onModeSelected(mode: 'redesign' | 'furniture'): void {
    this.store.setMode(mode);
    this.showModeModal.set(false);
    if (mode === 'redesign') {
      this.showRoomStyleModal.set(true);
    } else {
      this.selectToolActive.set(true);
    }
  }

  protected openRoomStyleModal(): void {
    this.showRoomStyleModal.set(true);
  }

  protected closeRoomStyleModal(): void {
    this.showRoomStyleModal.set(false);
  }

  protected onRoomStyleConfirmed(value: { room: RoomType; style: StyleType }): void {
    this.store.setRoomAndStyle(value.room, value.style);
    this.showRoomStyleModal.set(false);
  }

  // ---- Furniture bounding boxes ----

  protected toggleSelectTool(): void {
    if (this.store.mode() !== 'furniture' || !this.store.uploadedImage()) return;
    this.selectToolActive.update((v) => !v);
  }

  protected onBoxPointerDown(event: PointerEvent): void {
    if (!this.selectToolActive() || this.store.mode() !== 'furniture') return;
    const target = event.currentTarget as HTMLElement;
    const raw = this.toImagePercent(event);
    // Nur auf dem Bild selbst beginnen, nicht im leeren Rand daneben.
    if (!raw || raw.x < 0 || raw.x > 100 || raw.y < 0 || raw.y > 100) return;
    const point = { x: raw.x, y: raw.y };
    this.dragStart.set(point);
    this.dragCurrent.set(point);
    this.isDragging.set(true);
    target.setPointerCapture(event.pointerId);
  }

  protected onBoxPointerMove(event: PointerEvent): void {
    if (!this.isDragging()) return;
    const raw = this.toImagePercent(event);
    if (!raw) return;
    this.dragCurrent.set({ x: clamp(raw.x, 0, 100), y: clamp(raw.y, 0, 100) });
  }

  protected onBoxPointerUp(): void {
    if (!this.isDragging()) return;
    this.isDragging.set(false);
    const box = this.draftBox();
    this.dragStart.set(null);
    this.dragCurrent.set(null);
    if (box && box.width > 2.5 && box.height > 2.5) {
      // Ohne Dialog: Rahmen anlegen und erkennen lassen. Womit ersetzt wird,
      // wählt man im Möbel-Panel; der Name ist nur noch eine Anzeige.
      const id = this.store.addFurniture({
        label: 'Möbelstück', replaceMode: 'same', replacement: '', box,
      });
      if (!id) return;
      void this.segment(id);
      // DEPRECATED (Markier-Dialog): siehe furniture-box-modal.ts.
      // this.newFurnitureId.set(id);
      // this.editingFurnitureId.set(id);
      // this.showFurnitureModal.set(true);
    }
  }

  /** Rahmen → exakte Auswahl. Scheitert sie, bleibt der Rahmen als Fläche. */
  private async segment(id: string): Promise<void> {
    const item = this.store.furniture().find((f) => f.id === id);
    const photo = this.store.photos().find((p) => p.id === item?.photoId);
    if (!item || !photo) return;
    this.store.setSegmentation(id, 'pending', null);
    try {
      const mask = await this.segmentation.segment(photo, item.box);
      if (!this.store.furniture().some((f) => f.id === id)) return; // inzwischen gelöscht
      this.store.setSegmentation(id, 'ready', mask);
    } catch (err) {
      console.warn('Segmentierung fehlgeschlagen', err);
      if (!this.store.furniture().some((f) => f.id === id)) return;
      this.store.setSegmentation(id, 'failed', null);
      this.message.warning(
        'Das Objekt konnte nicht genau erkannt werden – es wird der gezogene Rahmen verwendet.',
      );
    }
  }

  protected retrySegmentation(item: FurnitureItem, event: Event): void {
    event.stopPropagation();
    void this.segment(item.id);
  }

  // DEPRECATED (Markier-Dialog): siehe furniture-box-modal.ts.
  // protected editFurniture(item: FurnitureItem): void {
  //   if (this.movingId()) return;
  //   this.editingFurnitureId.set(item.id);
  //   this.showFurnitureModal.set(true);
  // }

  /** X oben rechts am Rahmen. */
  protected deleteFurniture(item: FurnitureItem, event: Event): void {
    event.stopPropagation();
    this.store.removeFurniture(item.id);
  }

  protected resetPosition(item: FurnitureItem, event: Event): void {
    event.stopPropagation();
    this.store.moveFurniture(item.id, { x: 0, y: 0 });
  }

  // ---- Verschieben (Kreuz in der Mitte der Auswahl) ----

  protected startMove(item: FurnitureItem, event: PointerEvent): void {
    event.stopPropagation();
    event.preventDefault();
    if (item.segmentation === 'pending') return;
    const start = this.toImagePercent(event);
    if (!start) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    this.moving.set({ id: item.id, start, startOffset: item.offset });
  }

  protected onMove(event: PointerEvent): void {
    const move = this.moving();
    if (!move) return;
    const item = this.store.furniture().find((f) => f.id === move.id);
    const point = this.toImagePercent(event);
    if (!item || !point) return;
    // Auswahl bleibt vollständig im Bild.
    const b = furnitureBounds(item);
    this.store.moveFurniture(item.id, {
      x: clamp(move.startOffset.x + point.x - move.start.x, -b.x, 100 - b.x - b.width),
      y: clamp(move.startOffset.y + point.y - move.start.y, -b.y, 100 - b.y - b.height),
    });
  }

  protected endMove(event: PointerEvent): void {
    if (!this.moving()) return;
    event.stopPropagation();
    // Den folgenden click noch abfangen, damit nicht der Dialog aufgeht.
    setTimeout(() => this.moving.set(null));
  }

  /** Escape bricht das Verschieben ab und setzt die Auswahl zurück. */
  protected cancelMove(): void {
    const move = this.moving();
    if (!move) return;
    this.store.moveFurniture(move.id, move.startOffset);
    this.moving.set(null);
  }

  // ---- Darstellung der Auswahl ----

  protected polygonPoints(polygon: Point[]): string {
    return polygon.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
  }

  /** Hauptumriss als CSS-`clip-path` für die mitwandernde Vorschau. */
  protected clipPath(item: FurnitureItem): string {
    const polygon = item.mask?.polygons[0];
    if (!polygon) {
      const b = item.box;
      return `inset(${b.y}% ${100 - b.x - b.width}% ${100 - b.y - b.height}% ${b.x}%)`;
    }
    return `polygon(${polygon.map((p) => `${p.x.toFixed(2)}% ${p.y.toFixed(2)}%`).join(', ')})`;
  }

  // DEPRECATED (Markier-Dialog): siehe furniture-box-modal.ts.
  // protected onFurnitureConfirmed(draft: FurnitureDraft): void {
  //   const id = this.editingFurnitureId();
  //   if (!id) return;
  //   const isNew = this.newFurnitureId() === id;
  //   this.store.updateFurniture(id, draft);
  //   this.newFurnitureId.set(null);
  //   this.message.success(isNew ? 'Möbelstück hinzugefügt.' : 'Möbelstück aktualisiert.');
  //   this.closeFurnitureModal();
  // }
  //
  // protected onFurnitureDeleted(): void {
  //   const id = this.editingFurnitureId();
  //   if (id) this.store.removeFurniture(id);
  //   this.newFurnitureId.set(null);
  //   this.closeFurnitureModal();
  // }
  //
  // /** Abbrechen: ein gerade erst gezogener Rahmen wird verworfen. */
  // protected closeFurnitureModal(): void {
  //   const newId = this.newFurnitureId();
  //   if (newId) this.store.removeFurniture(newId);
  //   this.newFurnitureId.set(null);
  //   this.showFurnitureModal.set(false);
  //   this.editingFurnitureId.set(null);
  // }

  // ---- Generation ----

  protected selectGenerationCount(count: GenerationCount): void {
    this.store.setGenerationCount(count);
  }

  protected async generate(cleanup = false): Promise<void> {
    const roomImages = this.store.photosForGeneration();
    if (!roomImages.length || (!cleanup && !this.store.canGenerate()) || this.store.isGenerating()) return;
    const count = cleanup ? 1 : this.store.generationCount();

    // Je markiertem Möbelstück ein Katalog-Möbel, der Reihe nach
    // (1. markiertes ↔ 1. gewähltes).
    const imageIds = this.store.selectedFurnitureImageIds();
    const mainPhotoId = this.store.mainPhoto()?.id ?? null;
    const unpaired = unpairedFurnitureCount(this.store.furniture(), mainPhotoId, imageIds.length);
    if (!cleanup && this.store.mode() === 'furniture' && unpaired > 0) {
      this.message.warning(
        `${unpaired} markierte(s) Möbelstück(e) ohne Katalog-Möbel. Wähle je markiertem ` +
          'Möbelstück eines aus (in derselben Reihenfolge).',
      );
      return;
    }

    this.store.isGenerating.set(true);
    this.generationStatus.set(null);
    try {
      const outcome = await this.generationService.generate(
        {
          roomImages: cleanup ? roomImages.slice(0, 1) : roomImages,
          roomMeta: this.store.photoMetaForGeneration(),
          roomAlreadyEmpty: !cleanup && !!this.store.mainPhoto()?.cleaned,
          imageIds: cleanup ? [] : imageIds,
          cleanupContext: cleanup ? this.store.mode() : undefined,
          designMode: cleanup ? 'cleanup' : this.store.mode(),
          prompt: cleanup ? '' : buildGenerationPrompt({
            mode: this.store.mode(),
            room: this.store.room(),
            style: this.store.style(),
            furniture: this.store.markedForReplacement(),
            selection: this.store.catalogSelection(),
          }),
          edits:
            !cleanup && this.store.mode() === 'furniture'
              ? buildFurnitureEdits(this.store.furniture(), mainPhotoId, imageIds)
              : undefined,
        },
        count,
        (progress) => this.generationStatus.set(describeProgress(progress)),
      );
      if (cleanup && mainPhotoId) {
        if (outcome.balance !== null) this.userStore.tokens.set(outcome.balance);
        try {
          const url = outcome.results[0].imageUrl;
          const dataUrl = url.startsWith('blob:') ? await photoDataUrl(url) : url;
          if (this.store.replaceWithCleanedPhoto(mainPhotoId, dataUrl)) {
            revokeBlobUrls(this.store.results());
            this.store.results.set([]);
            this.message.success('Raum geleert. Du kannst jetzt Möbel auswählen und generieren.');
          }
        } finally {
          revokeBlobUrls(outcome.results);
        }
        return;
      }
      revokeBlobUrls(this.store.results());
      this.store.results.set(outcome.results);
      if (outcome.balance !== null) this.userStore.tokens.set(outcome.balance);
      const saved = outcome.results.filter((result) => result.generatedImageId).length;
      if (outcome.results.some((result) => result.generatedImageId === null)) {
        this.message.warning(
          `${saved} von ${outcome.results.length} erstellten Bildern gespeichert. Bitte lade die Bilder jetzt herunter.`,
        );
      } else if (outcome.failures.length > 0) {
        this.message.warning(
          `${outcome.results.length} von ${count} Bildern erstellt und gespeichert. ${outcome.failures[0]}`,
        );
      } else if (saved === 0) {
        this.message.success('Deine Bilder wurden erstellt!');
      } else {
        this.message.success(
          saved === 1 ? 'Dein Bild wurde im Konto gespeichert.' : 'Deine Bilder wurden im Konto gespeichert.',
        );
      }
    } catch (err) {
      this.message.error(
        err instanceof GenerationError ? err.message : 'Die Generierung ist fehlgeschlagen.',
      );
    } finally {
      this.store.isGenerating.set(false);
      this.generationStatus.set(null);
    }
  }

  // ---- Validieren: 80-cm-Bodenraster ----

  /** Raster vom Backend holen; danach schaltet derselbe Platz auf Ein-/Ausblenden um. */
  protected async validateRoom(): Promise<void> {
    if (this.store.isValidating() || this.store.photos().length === 0) return;
    this.store.isValidating.set(true);
    try {
      const grid = await this.generationService.validateRoom(
        this.store.photosForGeneration(),
        this.store.photoKey(),
        this.store.photoMetaForGeneration(),
      );
      this.store.setFloorGrid(grid);
      const size = Math.round(grid.cellSizeM * 100);
      this.message.success(
        `Raster A1–${grid.lastCell} (${size} × ${size} cm). Wirken die Felder quadratisch ` +
          'und laufen die Linien parallel zu den Wänden, ist der Raum richtig erkannt.',
        { nzDuration: 6000 },
      );
      if (grid.alignedTo !== 'back wall') {
        this.message.warning('Keine Rückwand erkannt — das Raster folgt der Kamerarichtung.');
      }
    } catch (err) {
      this.message.error(
        err instanceof GenerationError ? err.message : 'Die Prüfung ist fehlgeschlagen.',
      );
    } finally {
      this.store.isValidating.set(false);
    }
  }

  protected toggleFloorGrid(): void {
    this.store.floorGridVisible.update((visible) => !visible);
  }

  protected newUpload(): void {
    this.store.resetProject();
    this.photoSetupDone.set(false);
    this.selectToolActive.set(false);
  }

  protected resetProject(): void {
    this.store.resetProject();
    this.photoSetupDone.set(false);
    this.selectToolActive.set(false);
    this.message.info('Projekt zurückgesetzt.');
  }
}

async function photoDataUrl(url: string): Promise<string> {
  const blob = await (await fetch(url)).blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function describeProgress(p: GenerationProgress): string {
  if (p.done === 0 && p.running === 0) return 'In der Warteschlange…';
  const parts = [`${p.done} von ${p.total} fertig`];
  if (p.running > 0) parts.push(`${p.running} in Arbeit`);
  if (p.queued > 0) parts.push(`${p.queued} wartend`);
  return parts.join(' · ');
}

/** Generierte Bilder sind Blob-URLs; alte freigeben, bevor neue sie ersetzen. */
function revokeBlobUrls(results: { imageUrl: string }[]): void {
  for (const result of results) {
    if (result.imageUrl.startsWith('blob:')) URL.revokeObjectURL(result.imageUrl);
  }
}
