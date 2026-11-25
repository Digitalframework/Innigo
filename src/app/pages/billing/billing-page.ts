import { Component, OnInit, inject, signal } from '@angular/core';
import { NzIconModule } from 'ng-zorro-antd/icon';
import { NzMessageService } from 'ng-zorro-antd/message';

import { PaypalCheckoutService } from '../../core/paypal-checkout.service';
import { PLANS, PlanId, TOKEN_PACKAGES, TokenPackage, UserStore } from '../../core/user-store';

@Component({
  selector: 'app-billing-page',
  imports: [NzIconModule],
  templateUrl: './billing-page.html',
  styleUrl: './billing-page.scss',
})
export class BillingPage implements OnInit {
  protected readonly userStore = inject(UserStore);
  private readonly message = inject(NzMessageService);
  private readonly checkout = inject(PaypalCheckoutService);

  protected readonly plans = PLANS;
  protected readonly tokenPackages = TOKEN_PACKAGES;

  /** Paket, dessen Checkout gerade startet — sperrt die Buttons gegen Doppelklicks. */
  protected readonly startingPack = signal<string | null>(null);

  ngOnInit(): void {
    void this.userStore.refreshBalance();
  }

  /** Weiter zu PayPal (Sandbox); gutgeschrieben wird nach dem Rücksprung. */
  protected async buyTokens(pkg: TokenPackage): Promise<void> {
    if (this.startingPack()) return;
    this.startingPack.set(pkg.pack);
    try {
      await this.checkout.start(pkg.pack);
    } catch {
      this.startingPack.set(null);
      this.message.error('PayPal konnte nicht geöffnet werden. Bitte versuche es erneut.');
    }
  }

  protected upgrade(planId: PlanId): void {
    if (planId === this.userStore.planId()) return;
    this.userStore.upgradePlan(planId);
    const plan = this.plans.find((p) => p.id === planId);
    this.message.success(`Dein Tarif wurde auf ${plan?.name} aktualisiert.`);
  }
}
