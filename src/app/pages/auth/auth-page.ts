import { Component, DestroyRef, DOCUMENT, HostListener, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { Location } from '@angular/common';
import { Observable, finalize, switchMap, timeout } from 'rxjs';
import { AUTH_GOOGLE_URL } from '../../core/api-config';
import { AuthFormError, AuthFormsService } from '../../core/auth-forms.service';
import { AuthService, NotAuthenticatedError } from '../../core/auth.service';

export function minimumAge(control: AbstractControl): Record<string, boolean> | null {
  if (!control.value) return null;
  const value = String(control.value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return { date: true };
  const [year, month, day] = value.split('-').map(Number);
  const birth = new Date(year, month - 1, day);
  if (birth.getFullYear() !== year || birth.getMonth() !== month - 1 || birth.getDate() !== day)
    return { date: true };
  const today = new Date();
  const age =
    today.getFullYear() -
    year -
    (today.getMonth() < month - 1 || (today.getMonth() === month - 1 && today.getDate() < day)
      ? 1
      : 0);
  return age >= 16 ? null : { age: true };
}

@Component({
  selector: 'app-auth-page',
  imports: [ReactiveFormsModule, RouterLink],
  templateUrl: './auth-page.html',
  styleUrl: './auth-page.scss',
})
export class AuthPage {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly forms = inject(AuthFormsService);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly mode = this.route.snapshot.data['mode'] as 'login' | 'register' | 'confirm';
  protected readonly googleUrl = inject(AUTH_GOOGLE_URL);
  protected readonly busy = signal(false);
  protected readonly submitted = signal(false);
  protected readonly error = signal('');
  protected readonly googlePending = signal(false);
  protected readonly next = this.destination();
  protected readonly hasEmailToken =
    this.mode === 'confirm' && this.route.snapshot.queryParamMap.has('token');
  protected readonly form = new FormGroup({
    email: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.email, Validators.maxLength(254)],
    }),
    firstname: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/\S/), Validators.maxLength(100)],
    }),
    surname: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/\S/), Validators.maxLength(100)],
    }),
    dateOfBirth: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, minimumAge],
    }),
    token: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/\S/)],
    }),
  });

  constructor() {
    const active =
      this.mode === 'register'
        ? ['email', 'firstname', 'surname', 'dateOfBirth']
        : this.mode === 'confirm'
          ? ['token']
          : ['email'];
    for (const [name, control] of Object.entries(this.form.controls)) {
      if (!active.includes(name)) control.disable();
    }
    if (this.hasEmailToken) {
      this.form.controls.token.setValue(this.route.snapshot.queryParamMap.get('token') ?? '');
      // Do not leave a one-time credential in browser history or referrer URLs.
      this.location.replaceState('/login/ott', `next=${encodeURIComponent(this.next)}`);
    }
    // Als Pop-up über der Startseite: Seite dahinter nicht mitscrollen lassen.
    const body = inject(DOCUMENT).body;
    body.style.overflow = 'hidden';
    this.destroyRef.onDestroy(() => (body.style.overflow = ''));
    // Store only an allow-listed destination, never credentials or registration data.
    try {
      sessionStorage.setItem('innigo.auth.next', this.next);
    } catch {
      /* Storage may be disabled. */
    }
  }

  /** Schließt das Pop-up und lässt die Startseite stehen. */
  protected close(): void {
    void this.router.navigate(['/']);
  }

  @HostListener('document:keydown.escape')
  protected onEscape(): void {
    this.close();
  }

  protected invalid(name: keyof typeof this.form.controls): boolean {
    const control = this.form.controls[name];
    return control.invalid && (control.touched || this.submitted());
  }

  protected submit(): void {
    if (this.busy()) return;
    this.submitted.set(true);
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    const value = this.form.getRawValue();
    if (this.mode === 'confirm') {
      this.run(
        this.forms.confirm(value.token).pipe(
          switchMap(() => {
            this.auth.clear();
            return this.auth.getToken();
          }),
        ),
        () => this.openDesigner(),
      );
    } else {
      this.run(
        this.mode === 'register'
          ? this.forms.register(value)
          : this.forms.requestLogin(value.email),
        () => {
          void this.router.navigate(['/login/ott'], { queryParams: { next: this.next } });
        },
      );
    }
  }

  protected startGoogle(): void {
    this.googlePending.set(true);
    this.error.set('');
  }

  @HostListener('window:focus')
  protected onFocus(): void {
    if (this.googlePending()) this.checkSession();
  }

  protected checkSession(): void {
    this.run(this.auth.getToken(), () => this.openDesigner());
  }

  private run<T>(request: Observable<T>, onSuccess: () => void): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    request
      .pipe(
        timeout(25_000),
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.busy.set(false)),
      )
      .subscribe({
        next: onSuccess,
        error: (error: unknown) => {
          this.error.set(
            error instanceof AuthFormError
              ? error.message
              : error instanceof NotAuthenticatedError
                ? 'Die Anmeldung ist noch nicht abgeschlossen. Bestätige deinen Code oder schließe die Google-Anmeldung ab.'
                : error instanceof HttpErrorResponse && error.status === 403
                  ? 'Die Sitzung ist abgelaufen. Bitte sende das Formular erneut.'
                  : 'Der Anmeldedienst ist gerade nicht erreichbar. Bitte versuche es gleich noch einmal.',
          );
        },
      });
  }

  private openDesigner(): void {
    void this.router.navigateByUrl(this.next);
  }

  private destination(): string {
    let saved: string | null = null;
    try {
      saved = sessionStorage.getItem('innigo.auth.next');
    } catch {
      /* Optional convenience only. */
    }
    const next = this.route.snapshot.queryParamMap.get('next') ?? saved;
    return next && ['/designer', '/profil', '/guthaben'].includes(next) ? next : '/designer';
  }
}
