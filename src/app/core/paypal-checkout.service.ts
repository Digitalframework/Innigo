import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';

import { AUTH_FORMS_BASE_URL } from './api-config';
import { AuthFormsService } from './auth-forms.service';
import { TokenPackId } from './user-store';

/** Wie AuthAndSecurity den Kauf abgeschlossen hat (`?purchase=` seiner Weiterleitung). */
export type PurchaseOutcome = 'ok' | 'already' | 'unapproved' | 'cancelled' | 'error';

/**
 * Token-Kauf über den PayPal-Checkout von AuthAndSecurity.
 *
 * Hinweg: ein echter Formular-POST auf `/paypal/create` (Top-Level-Navigation,
 * kein XHR), denn die Antwort ist eine Weiterleitung zu paypal.com, der ein XHR
 * wegen CORS nicht folgen könnte. CSRF bleibt dabei an — der Wert kommt wie bei
 * Login und Logout aus der Session.
 *
 * Rückweg: AuthAndSecurity baut die Rücksprung-URL aus dem Host der Anfrage; über
 * den Dev-Proxy ist das `localhost:4200`, PayPal schickt also zurück auf
 * `/paypal/success` bzw. `/paypal/cancel` dieser App. Von dort ruft
 * {@link complete} den eigentlichen Abschluss bei AuthAndSecurity auf.
 */
@Injectable({ providedIn: 'root' })
export class PaypalCheckoutService {
  private readonly http = inject(HttpClient);
  private readonly forms = inject(AuthFormsService);
  private readonly base = inject(AUTH_FORMS_BASE_URL);

  /** Verlässt die App Richtung PayPal. Kehrt nur bei einem Fehler zurück. */
  async start(pack: TokenPackId): Promise<void> {
    const csrf = await firstValueFrom(this.forms.csrfToken().pipe(timeout(20_000)));

    const form = document.createElement('form');
    form.method = 'POST';
    form.action = `${this.base}/paypal/create`;
    form.style.display = 'none';
    for (const [name, value] of Object.entries({ pack, _csrf: csrf })) {
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = name;
      input.value = value;
      form.appendChild(input);
    }
    document.body.appendChild(form);
    form.submit();
  }

  /**
   * Schreibt die freigegebene Zahlung gut. `orderId` ist der `token`-Parameter,
   * den PayPal an die Rücksprung-URL hängt (die PayPal-Order-ID, kein Login-Token).
   */
  async complete(orderId: string): Promise<PurchaseOutcome> {
    try {
      const response = await firstValueFrom(
        this.http
          .get(`${this.base}/paypal/success`, {
            params: { token: orderId },
            responseType: 'text',
            observe: 'response',
            withCredentials: true,
          })
          .pipe(timeout(30_000)),
      );
      // AuthAndSecurity antwortet mit einer Weiterleitung auf `/?purchase=…`;
      // ausgewertet wird nur diese Ziel-URL, nie das HTML.
      const outcome = new URL(response.url ?? '', window.location.origin).searchParams.get(
        'purchase',
      );
      return isOutcome(outcome) ? outcome : 'error';
    } catch {
      return 'error';
    }
  }
}

function isOutcome(value: string | null): value is PurchaseOutcome {
  return (
    value === 'ok' ||
    value === 'already' ||
    value === 'unapproved' ||
    value === 'cancelled' ||
    value === 'error'
  );
}
