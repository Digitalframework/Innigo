import { Component, computed, input, output } from '@angular/core';
import { NzModalModule } from 'ng-zorro-antd/modal';
import { NzIconModule } from 'ng-zorro-antd/icon';
import { NzUploadFile, NzUploadModule } from 'ng-zorro-antd/upload';

import { RoomPhoto } from '../../../core/models';

/**
 * Vorgeschaltet vor der Modus-Auswahl.
 *
 * - Ein Foto: Hinweis, dass weitere Perspektiven die Raumvermessung verbessern,
 *   mit der Möglichkeit, sie direkt hier hochzuladen oder fortzufahren.
 * - Mehrere Fotos: Hauptbild bestätigen — in dieses werden die Möbel eingesetzt.
 *
 * Kommen im ersten Schritt Fotos dazu, wechselt der Dialog von selbst zur
 * Hauptbild-Auswahl, weil der Schritt aus der Anzahl der Fotos folgt.
 */
@Component({
  selector: 'app-photo-setup-modal',
  imports: [NzModalModule, NzIconModule, NzUploadModule],
  templateUrl: './photo-setup-modal.html',
  styleUrl: './photo-setup-modal.scss',
})
export class PhotoSetupModal {
  readonly visible = input(false);
  readonly photos = input<RoomPhoto[]>([]);
  readonly mainPhotoId = input<string | null>(null);
  readonly maxPhotos = input(3);
  /** Derselbe Upload-Handler wie in der Dropzone des Designers. */
  readonly beforeUpload = input.required<(file: NzUploadFile) => boolean>();

  readonly closed = output<void>();
  readonly mainSelected = output<string>();
  readonly confirmed = output<void>();

  protected readonly step = computed(() => (this.photos().length > 1 ? 'main' : 'more'));
  protected readonly canAddPhoto = computed(() => this.photos().length < this.maxPhotos());
  protected readonly remaining = computed(() => this.maxPhotos() - this.photos().length);
  protected readonly effectiveMainId = computed(
    () => this.mainPhotoId() ?? this.photos()[0]?.id ?? null,
  );

  protected select(id: string): void {
    this.mainSelected.emit(id);
  }

  protected confirm(): void {
    this.confirmed.emit();
  }

  protected onCancel(): void {
    this.closed.emit();
  }
}
