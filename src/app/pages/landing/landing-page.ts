import { Component, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { RoomIllustration } from '../../shared/room-illustration/room-illustration';

@Component({
  selector: 'app-landing-page',
  imports: [RouterLink, RoomIllustration],
  templateUrl: './landing-page.html',
  styleUrl: './landing-page.scss',
})
export class LandingPage {
  protected readonly palette = signal('Natur');
  protected readonly palettes = ['Natur', 'Salbei', 'Terrakotta'];
}
