import { Component, input } from '@angular/core';

@Component({
  selector: 'app-room-illustration',
  templateUrl: './room-illustration.html',
  styles: `
    :host,
    svg {
      display: block;
      width: 100%;
    }
    .sofa {
      fill: var(--sofa, #d4c5a7);
      transition: fill 0.45s;
    }
    .accent-wall {
      fill: var(--wall, #c9c6b1);
      transition: fill 0.45s;
    }
    @media (prefers-reduced-motion: reduce) {
      * {
        transition: none;
      }
    }
  `,
})
export class RoomIllustration {
  readonly palette = input('Natur');
}
