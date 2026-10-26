import { Component, inject } from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';
import { BeforeAfter } from '../../shared/before-after/before-after';
import { AuthService } from '../../core/auth.service';

@Component({
  selector: 'app-landing-page',
  imports: [RouterLink, RouterOutlet, BeforeAfter],
  templateUrl: './landing-page.html',
  styleUrl: './landing-page.scss',
})
export class LandingPage {
  protected readonly auth = inject(AuthService);

  /** Alle Bilder der Startseite liegen in public/landing/. */
  protected readonly images = {
    before: '/landing/hero-before.jpg',
    after: '/landing/hero-after.jpg',
    styles: '/landing/feature-styles.jpg',
    select: '/landing/feature-select.jpg',
  };
}
