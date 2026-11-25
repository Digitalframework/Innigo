import { Component, OnInit, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { NzMessageService } from 'ng-zorro-antd/message';

import { PaypalCheckoutService, PurchaseOutcome } from '../../core/paypal-checkout.service';
import { UserStore } from '../../core/user-store';

const MESSAGES: Record<PurchaseOutcome, { type: 'success' | 'info' | 'error'; text: string }> = {
  ok: { type: 'success', text: 'Zahlung bestätigt — die Token wurden deinem Guthaben gutgeschrieben.' },
  already: { type: 'info', text: 'Dieser Kauf wurde bereits gutgeschrieben.' },
  cancelled: { type: 'info', text: 'Zahlung abgebrochen — es wurden keine Token gebucht.' },
  unapproved: { type: 'error', text: 'PayPal hat die Zahlung nicht freigegeben.' },
  error: { type: 'error', text: 'Der Kauf konnte nicht abgeschlossen werden. Bitte versuche es erneut.' },
};

/**
 * Rücksprung von PayPal (`/paypal/success` und `/paypal/cancel`): Kauf bei
 * AuthAndSecurity abschließen, Guthaben neu laden, zurück auf die Guthaben-Seite.
 */
@Component({
  selector: 'app-paypal-return-page',
  template: `<p class="paypal-return">Zahlung wird bestätigt …</p>`,
  styles: `
    .paypal-return {
      padding: 4rem 1rem;
      text-align: center;
      opacity: 0.8;
    }
  `,
})
export class PaypalReturnPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly checkout = inject(PaypalCheckoutService);
  private readonly userStore = inject(UserStore);
  private readonly message = inject(NzMessageService);

  async ngOnInit(): Promise<void> {
    const orderId = this.route.snapshot.queryParamMap.get('token');
    const outcome: PurchaseOutcome =
      this.route.snapshot.data['outcome'] === 'cancel'
        ? 'cancelled'
        : orderId
          ? await this.checkout.complete(orderId)
          : 'error';

    await this.userStore.refreshBalance();
    const { type, text } = MESSAGES[outcome];
    this.message[type](text);
    await this.router.navigate(['/guthaben'], { replaceUrl: true });
  }
}
