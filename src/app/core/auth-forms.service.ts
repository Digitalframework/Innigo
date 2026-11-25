import { HttpClient, HttpParams, HttpResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { map, switchMap, timeout } from 'rxjs';
import { AUTH_FORMS_BASE_URL } from './api-config';

export interface RegistrationDetails {
  firstname: string;
  surname: string;
  dateOfBirth: string;
  email: string;
}

export class AuthFormError extends Error {}

/** Adapter for the existing Spring form endpoints; keeps CSRF protection enabled.
 * Only reads form tokens and redirect URLs. Server HTML is never rendered in Angular.
 */
@Injectable({ providedIn: 'root' })
export class AuthFormsService {
  private readonly http = inject(HttpClient);
  private readonly base = inject(AUTH_FORMS_BASE_URL);

  requestLogin(email: string) {
    return this.submit('/login', '/ott/generate', { username: email.trim() }).pipe(
      map((response) => this.expectSent(response)),
    );
  }

  register(details: RegistrationDetails) {
    return this.submit('/register', '/register', {
      firstname: details.firstname.trim(),
      surname: details.surname.trim(),
      dateOfBirth: details.dateOfBirth,
      email: details.email.trim(),
    }).pipe(map((response) => this.expectSent(response)));
  }

  confirm(token: string) {
    return this.submit('/login/ott', '/login/ott', { token: token.trim() }).pipe(
      map((response) => {
        this.checkError(response);
        const path = new URL(response.url ?? '', window.location.origin).pathname;
        if (path.endsWith('/login') || path.endsWith('/login/ott')) {
          throw new AuthFormError(
            'Dieser Code ist ungültig oder abgelaufen. Fordere bitte einen neuen an.',
          );
        }
      }),
    );
  }

  /**
   * Beendet die Session bei AuthAndSecurity (Spring Security `POST /logout`).
   * Der CSRF-Wert stammt wie bei den übrigen Formularen aus der Login-Seite.
   */
  logout() {
    return this.submit('/login', '/logout', {}).pipe(map(() => undefined));
  }

  /**
   * CSRF-Wert der aktuellen Session, gelesen aus dem Formular einer Spring-Seite.
   * Auch für echte Formular-Submits außerhalb von Angular (PayPal-Checkout).
   */
  csrfToken(page = '/login') {
    return this.http
      .get(`${this.base}${page}`, { responseType: 'text', withCredentials: true })
      .pipe(
        map((html) => {
          const document = new DOMParser().parseFromString(html, 'text/html');
          const csrf = document.querySelector<HTMLInputElement>('input[name="_csrf"]')?.value;
          if (!csrf)
            throw new AuthFormError(
              'Die Anmeldung konnte nicht vorbereitet werden. Bitte versuche es erneut.',
            );
          return csrf;
        }),
      );
  }

  private submit(page: string, action: string, values: Record<string, string>) {
    return this.csrfToken(page)
      .pipe(
        map((csrf) => new HttpParams({ fromObject: { ...values, _csrf: csrf } })),
        switchMap((body) =>
          this.http.post(`${this.base}${action}`, body, {
            responseType: 'text',
            observe: 'response',
            withCredentials: true,
          }),
        ),
        timeout(20_000),
      );
  }

  private expectSent(response: HttpResponse<string>): void {
    this.checkError(response);
    if (!new URL(response.url ?? '', window.location.origin).pathname.endsWith('/ott/sent')) {
      throw new AuthFormError(
        'Bitte prüfe deine Angaben. Für die Registrierung musst du mindestens 16 Jahre alt sein.',
      );
    }
  }

  private checkError(response: HttpResponse<string>): void {
    const url = new URL(response.url ?? '', window.location.origin);
    const error = url.searchParams.get('error');
    if (!error) return;
    const messages: Record<string, string> = {
      email: 'Bitte gib eine gültige E-Mail-Adresse ein.',
      throttled: 'Du hast gerade einen Link angefordert. Bitte warte kurz und versuche es erneut.',
      quota:
        'Für diese Adresse wurden zu viele Links angefordert. Bitte versuche es später erneut.',
      invalid: 'Dieser Code ist ungültig oder abgelaufen. Fordere bitte einen neuen an.',
    };
    throw new AuthFormError(
      messages[error] ?? 'Die Anmeldung ist fehlgeschlagen. Bitte versuche es erneut.',
    );
  }
}
