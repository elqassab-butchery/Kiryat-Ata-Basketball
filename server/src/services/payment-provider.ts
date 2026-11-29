import { env } from '../env';

/**
 * Payment gateway seam.
 *
 * Today the club records payments by hand (cash / transfer), so the `manual`
 * provider is active. When מסלקה is signed, implement `MaslakaProvider` below
 * and set PAYMENT_PROVIDER=maslaka in .env — no route or UI changes needed.
 */

export interface CheckoutRequest {
  subscriptionId: string;
  installmentId?: string;
  amount: number;
  currency: string;
  description: string;
  payer: { name: string; phone: string; email?: string | null };
  returnUrl: string;
}

export interface CheckoutSession {
  /// Where to send the browser. Null for providers that take payment offline.
  redirectUrl: string | null;
  /// Provider-side id, stored on the Payment row for reconciliation.
  reference: string;
  /// True when no online payment is possible and the admin must record it.
  manual: boolean;
}

export interface WebhookResult {
  reference: string;
  status: 'COMPLETED' | 'FAILED' | 'PENDING';
  amount: number;
  currency: string;
  raw: unknown;
}

export interface PaymentProvider {
  readonly name: string;
  createCheckout(request: CheckoutRequest): Promise<CheckoutSession>;
  /// Verifies the signature and normalises the provider callback.
  handleWebhook(rawBody: string, headers: Record<string, string | string[] | undefined>): Promise<WebhookResult>;
}

/// Offline flow: the parent sees bank details / pays the coach, the admin records it.
class ManualProvider implements PaymentProvider {
  readonly name = 'manual';

  async createCheckout(request: CheckoutRequest): Promise<CheckoutSession> {
    return {
      redirectUrl: null,
      reference: `manual_${request.subscriptionId}_${request.installmentId ?? 'full'}`,
      manual: true,
    };
  }

  async handleWebhook(): Promise<WebhookResult> {
    throw new Error('manual provider has no webhook');
  }
}

/**
 * מסלקה — placeholder.
 *
 * Fill in the three marked spots once the club has credentials and the
 * integration document. Everything around it is already wired: the routes call
 * createCheckout, /api/payments/webhook calls handleWebhook, and a COMPLETED
 * result posts the payment through the same billing code the manual flow uses.
 */
class MaslakaProvider implements PaymentProvider {
  readonly name = 'maslaka';

  async createCheckout(request: CheckoutRequest): Promise<CheckoutSession> {
    if (!env.MASLAKA_BASE_URL || !env.MASLAKA_API_KEY) {
      throw new Error('maslaka_not_configured');
    }

    // TODO(maslaka): POST to the provider checkout endpoint with the merchant
    // credentials and map its response onto CheckoutSession.
    //
    // const response = await fetch(`${env.MASLAKA_BASE_URL}/checkout`, {
    //   method: 'POST',
    //   headers: {
    //     'content-type': 'application/json',
    //     authorization: `Bearer ${env.MASLAKA_API_KEY}`,
    //   },
    //   body: JSON.stringify({
    //     merchantId: env.MASLAKA_MERCHANT_ID,
    //     amount: request.amount,
    //     currency: request.currency,
    //     description: request.description,
    //     customer: request.payer,
    //     successUrl: request.returnUrl,
    //   }),
    // });
    // const data = await response.json();
    // return { redirectUrl: data.paymentUrl, reference: data.transactionId, manual: false };

    throw new Error('maslaka_not_implemented');
  }

  async handleWebhook(): Promise<WebhookResult> {
    // TODO(maslaka): verify the HMAC signature against PAYMENT_WEBHOOK_SECRET
    // before trusting anything in the body, then map the payload:
    //
    // const expected = crypto.createHmac('sha256', env.PAYMENT_WEBHOOK_SECRET!)
    //   .update(rawBody).digest('hex');
    // if (expected !== headers['x-signature']) throw new Error('bad_signature');
    //
    // const payload = JSON.parse(rawBody);
    // return {
    //   reference: payload.transactionId,
    //   status: payload.status === 'approved' ? 'COMPLETED' : 'FAILED',
    //   amount: Number(payload.amount),
    //   currency: payload.currency,
    //   raw: payload,
    // };

    throw new Error('maslaka_not_implemented');
  }
}

let cached: PaymentProvider | null = null;

export function getPaymentProvider(): PaymentProvider {
  if (!cached) {
    cached = env.PAYMENT_PROVIDER === 'maslaka' ? new MaslakaProvider() : new ManualProvider();
  }
  return cached;
}

export const isOnlinePaymentEnabled = (): boolean => env.PAYMENT_PROVIDER !== 'manual';
