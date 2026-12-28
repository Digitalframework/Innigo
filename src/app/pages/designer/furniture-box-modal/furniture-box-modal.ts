/**
 * @deprecated Markier-Dialog („Möbelstück markieren / bearbeiten“) — nicht mehr eingebunden.
 *
 * Womit ein markiertes Möbel ersetzt wird, wählt man jetzt im Möbel-Panel
 * (je Markierung ein Katalog-Möbel, gleiche Reihenfolge). Der Name aus diesem
 * Dialog stand nur noch im Prompt-Satz „remove the …“, der ebenfalls
 * auskommentiert ist (generation.service.ts). Neue Rahmen heißen „Möbelstück“.
 *
 * Wieder einbinden: in designer-page.ts/.html die mit „DEPRECATED
 * (Markier-Dialog)“ markierten Stellen einkommentieren.
 */
import { Component, computed, effect, input, output, signal } from '@angular/core';
import { NzModalModule } from 'ng-zorro-antd/modal';
import { NzIconModule } from 'ng-zorro-antd/icon';
import { NzInputModule } from 'ng-zorro-antd/input';
import { FormsModule } from '@angular/forms';

import { ReplaceMode } from '../../../core/models';

export interface FurnitureDraft {
  label: string;
  replaceMode: ReplaceMode;
  replacement: string;
}

const COMMON_FURNITURE = [
  'Sofa',
  'Couchtisch',
  'Fernseher',
  'Sessel',
  'Lampe',
  'Teppich',
  'Regal',
  'Bett',
  'Schrank',
  'Esstisch',
  'Stuhl',
];

@Component({
  selector: 'app-furniture-box-modal',
  imports: [NzModalModule, NzIconModule, NzInputModule, FormsModule],
  templateUrl: './furniture-box-modal.html',
  styleUrl: './furniture-box-modal.scss',
})
export class FurnitureBoxModal {
  readonly visible = input(false);
  readonly initial = input<FurnitureDraft | null>(null);

  readonly closed = output<void>();
  readonly confirmed = output<FurnitureDraft>();
  readonly deleted = output<void>();

  protected readonly commonItems = COMMON_FURNITURE;
  /** Gewählter Chip; bei „Sonstiges“ leer, dann zählt `otherText`. */
  protected readonly label = signal('');
  protected readonly isOther = signal(false);
  /** Freitext für „Sonstiges“ — darf zum Speichern nicht leer sein. */
  protected readonly otherText = signal('');

  protected get isEdit(): boolean {
    return this.initial() !== null;
  }

  /** Der Name, unter dem das Möbelstück gespeichert wird. */
  private readonly finalLabel = computed(() =>
    (this.isOther() ? this.otherText() : this.label()).trim(),
  );

  protected readonly canConfirm = computed(() => !!this.finalLabel());

  constructor() {
    effect(() => {
      if (this.visible()) {
        const label = this.initial()?.label ?? '';
        // Ein gespeicherter Name, der keiner der Chips ist, war „Sonstiges“.
        const other = !!label && !COMMON_FURNITURE.includes(label);
        this.isOther.set(other);
        this.label.set(other ? '' : label);
        this.otherText.set(other ? label : '');
      }
    });
  }

  pick(item: string): void {
    this.isOther.set(false);
    this.label.set(item);
  }

  pickOther(): void {
    this.isOther.set(true);
    this.label.set('');
  }

  confirm(): void {
    if (!this.canConfirm()) return;
    // Womit ersetzt wird, bestimmt die Auswahl im Möbel-Panel, nicht dieser Dialog.
    this.confirmed.emit({ label: this.finalLabel(), replaceMode: 'same', replacement: '' });
  }

  remove(): void {
    this.deleted.emit();
  }

  onCancel(): void {
    this.closed.emit();
  }
}
