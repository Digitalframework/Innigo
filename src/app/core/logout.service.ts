import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, finalize, of } from 'rxjs';

import { AuthFormsService } from './auth-forms.service';
import { AuthService } from './auth.service';
import { UserStore } from './user-store';

/**
 * Meldet den Nutzer ab: Session bei AuthAndSecurity beenden, Token-Cache und
 * lokale Kontodaten verwerfen, zurück zur Startseite.
 *
 * Lokal wird auch dann abgemeldet, wenn der Backend-Aufruf scheitert — sonst
 * bliebe der Nutzer im UI angemeldet. Das gecachte JWT ist danach weg; eine
 * eventuell noch bestehende Session würde beim nächsten Guard-Aufruf erneut
 * ein Token liefern.
 */
@Injectable({ providedIn: 'root' })
export class LogoutService {
  private readonly forms = inject(AuthFormsService);
  private readonly auth = inject(AuthService);
  private readonly userStore = inject(UserStore);
  private readonly router = inject(Router);

  readonly pending = signal(false);

  logout(): void {
    if (this.pending()) return;
    this.pending.set(true);
    this.forms
      .logout()
      .pipe(
        catchError((err) => {
          console.warn('Abmelden bei AuthAndSecurity fehlgeschlagen', err);
          return of(undefined);
        }),
        finalize(() => {
          this.auth.clear();
          this.userStore.reset();
          this.pending.set(false);
          void this.router.navigateByUrl('/');
        }),
      )
      .subscribe();
  }
}
