import { Component, input, signal } from '@angular/core';

/**
 * Vorher/Nachher-Vergleich mit verschiebbarem Regler (Startseite, Hero).
 * Eigene Komponente, damit die Styles nicht das CSS-Budget der Startseite sprengen.
 */
@Component({
  selector: 'app-before-after',
  templateUrl: './before-after.html',
  styleUrl: './before-after.scss',
})
export class BeforeAfter {
  readonly before = input.required<string>();
  readonly after = input.required<string>();
  readonly beforeAlt = input('');
  readonly afterAlt = input('');
  readonly width = input<number | null>(null);
  readonly height = input<number | null>(null);

  /** Position des Reglers in Prozent (0 = nur Vorher, 100 = nur Nachher). */
  protected readonly position = signal(50);

  protected onInput(event: Event): void {
    this.position.set(Number((event.target as HTMLInputElement).value));
  }
}
