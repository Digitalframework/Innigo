import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { TopNav } from './top-nav/top-nav';

@Component({
  selector: 'app-workspace-layout',
  imports: [RouterOutlet, TopNav],
  template: '<app-top-nav /><main><router-outlet /></main>',
  styles:
    ':host { display: flex; flex-direction: column; height: 100dvh; } main { flex: 1; min-height: 0; overflow: hidden; }',
})
export class WorkspaceLayout {}
