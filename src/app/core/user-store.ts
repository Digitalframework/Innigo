import { HttpClient } from '@angular/common/http';
import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { AUTH_BASE_URL } from './api-config';
import { AuthService } from './auth.service';

export type PlanId = 'free' | 'premium' | 'business';

export interface Plan {
  id: PlanId;
  name: string;
  priceLabel: string;
  tokensPerMonth: number;
  features: string[];
}

/** Paketnamen aus `TokenPack` in AuthAndSecurity — nur der Name wird gesendet, nie ein Preis. */
export type TokenPackId = 'SMALL' | 'MEDIUM' | 'LARGE';

export interface TokenPackage {
  pack: TokenPackId;
  tokens: number;
  priceLabel: string;
  highlight?: boolean;
}

export interface PaymentMethod {
  brand: string;
  last4: string;
  expiry: string;
}

export interface Address {
  street: string;
  postalCode: string;
  city: string;
  country: string;
}

export const PLANS: Plan[] = [
  {
    id: 'free',
    name: 'Free',
    priceLabel: '0 € / Monat',
    tokensPerMonth: 20,
    features: ['20 Token pro Monat', 'Raum neu gestalten', 'Standard-Qualität'],
  },
  {
    id: 'premium',
    name: 'Premium',
    priceLabel: '19 € / Monat',
    tokensPerMonth: 500,
    features: ['500 Token pro Monat', 'Möbel einzeln austauschen', 'Hohe Qualität', 'Priorisierte Generierung'],
  },
  {
    id: 'business',
    name: 'Business',
    priceLabel: '49 € / Monat',
    tokensPerMonth: 2000,
    features: ['2000 Token pro Monat', 'Team-Zugriff', 'Höchste Qualität', 'API-Zugriff'],
  },
];

/**
 * Spiegel von `TokenPack` in AuthAndSecurity. Was PayPal tatsächlich berechnet,
 * entscheidet allein der Server anhand des Paketnamens — bei Preisänderungen dort
 * auch hier anpassen, sonst zeigt die Seite einen anderen Preis als PayPal.
 */
export const TOKEN_PACKAGES: TokenPackage[] = [
  { pack: 'SMALL', tokens: 100, priceLabel: '4,99 €' },
  { pack: 'MEDIUM', tokens: 500, priceLabel: '19,99 €', highlight: true },
  { pack: 'LARGE', tokens: 1200, priceLabel: '39,99 €' },
];

@Injectable({ providedIn: 'root' })
export class UserStore {
  private readonly auth = inject(AuthService);
  private readonly http = inject(HttpClient);
  private readonly authBaseUrl = inject(AUTH_BASE_URL);

  constructor() {
    // Echtes Guthaben laden, sobald jemand angemeldet ist.
    effect(() => {
      if (this.auth.isAuthenticated()) void this.refreshBalance();
    });
  }

  /** E-Mail des angemeldeten Kontos (aus dem Token). */
  readonly email = computed(() => this.auth.email() ?? '');

  /**
   * Lokal geänderter Name. Noch ohne Backend-Anbindung: gilt nur bis zum
   * Neuladen. TODO(API): Profil laden/speichern, sobald es einen Endpunkt gibt.
   */
  private readonly nameOverride = signal<string | null>(null);
  /** Name aus dem Token, sonst der Teil der E-Mail vor dem @. */
  readonly name = computed(
    () => this.nameOverride() ?? this.auth.displayName() ?? (this.email().split('@')[0] || ''),
  );
  readonly avatarUrl = signal<string | null>(null);

  /** TODO(API): Adresse und Zahlungsmethode vom Backend laden. */
  readonly address = signal<Address | null>(null);
  readonly paymentMethod = signal<PaymentMethod | null>(null);

  readonly planId = signal<PlanId>('free');
  /** Token-Guthaben aus `app_user.token_balance` in AuthAndSecurity. */
  readonly tokens = signal(0);

  readonly plan = computed(() => PLANS.find((p) => p.id === this.planId())!);

  /** Lokale Kontodaten verwerfen, z. B. nach dem Abmelden. */
  reset(): void {
    this.nameOverride.set(null);
    this.avatarUrl.set(null);
    this.address.set(null);
    this.paymentMethod.set(null);
  }

  setName(name: string): void {
    this.nameOverride.set(name);
  }

  updateAvatar(dataUrl: string): void {
    this.avatarUrl.set(dataUrl);
  }

  /**
   * Guthaben neu von AuthAndSecurity lesen (`GET /api/tokens/balance`, mit JWT).
   * Fehler lassen den angezeigten Wert stehen — er ist nur Anzeige, abgebucht und
   * geprüft wird ausschließlich im Backend.
   */
  async refreshBalance(): Promise<void> {
    try {
      const body = await firstValueFrom(
        this.http.get<{ tokenBalance?: number; balance?: number }>(
          `${this.authBaseUrl}/tokens/balance`,
        ),
      );
      const balance = body.tokenBalance ?? body.balance;
      if (typeof balance === 'number') this.tokens.set(balance);
    } catch {
      // bewusst still, siehe oben
    }
  }

  upgradePlan(id: PlanId): void {
    this.planId.set(id);
  }
}
