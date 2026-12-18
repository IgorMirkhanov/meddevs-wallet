import Stripe from "stripe";
import type { AppConfig } from "./config.js";
import type { Topup } from "./types.js";
import { AppError } from "./types.js";
import type { WalletService } from "./wallet.js";

export interface CheckoutStart {
  topup: Topup;
  checkoutUrl: string;
}

export interface PaymentGateway {
  readonly name: "stripe" | "mock";
  startCheckout(topup: Topup): Promise<CheckoutStart>;
}

export class MockGateway implements PaymentGateway {
  readonly name = "mock" as const;

  constructor(
    private readonly wallet: WalletService,
    private readonly publicUrl: string,
  ) {}

  async startCheckout(topup: Topup): Promise<CheckoutStart> {
    const checkoutUrl = `${this.publicUrl.replace(/\/$/, "")}/pay/mock/${topup.id}`;
    const updated = this.wallet.attachCheckout(topup.id, checkoutUrl, `mock_pi_${topup.id}`);
    return { topup: updated, checkoutUrl };
  }
}

export class StripeGateway implements PaymentGateway {
  readonly name = "stripe" as const;
  private readonly stripe: Stripe;

  constructor(
    private readonly wallet: WalletService,
    private readonly config: AppConfig,
  ) {
    this.stripe = new Stripe(config.stripeSecretKey);
  }

  async startCheckout(topup: Topup): Promise<CheckoutStart> {
    const publicUrl = this.config.publicUrl.replace(/\/$/, "");
    const session = await this.stripe.checkout.sessions.create({
      mode: "payment",
      success_url: `${publicUrl}/topups/${topup.id}?returned=1`,
      cancel_url: `${publicUrl}/topups/${topup.id}?canceled=1`,
      client_reference_id: topup.id,
      metadata: {
        topupId: topup.id,
        customerId: topup.customerId,
      },
      payment_intent_data: {
        metadata: {
          topupId: topup.id,
          customerId: topup.customerId,
        },
      },
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: topup.amountCents,
            product_data: {
              name: `Пополнение кошелька ${topup.id}`,
            },
          },
        },
      ],
    });

    if (!session.url) {
      throw new AppError(502, "stripe_session_failed", "Stripe не вернул ссылку на оплату");
    }

    this.wallet.attachCheckout(topup.id, session.url, session.id);
    const updated = this.wallet.markTopupProcessing(topup.id);
    return { topup: updated, checkoutUrl: session.url };
  }

  async reconcile(topup: Topup): Promise<Topup> {
    if (!topup.providerPaymentId || topup.status === "succeeded" || topup.status === "failed") {
      return topup;
    }
    if (!topup.providerPaymentId.startsWith("cs_")) {
      return topup;
    }

    const session = await this.stripe.checkout.sessions.retrieve(topup.providerPaymentId);
    if (session.payment_status === "paid") {
      const paymentId =
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : session.payment_intent?.id ?? session.id;
      this.wallet.confirmTopupSuccess({
        topupId: topup.id,
        eventId: `reconcile_${session.id}_${session.payment_status}`,
        providerPaymentId: paymentId,
      });
      return this.wallet.getTopupById(topup.id);
    }
    if (session.status === "expired") {
      this.wallet.confirmTopupFailure({
        topupId: topup.id,
        eventId: `reconcile_${session.id}_expired`,
        reason: "Сессия оплаты истекла",
      });
      return this.wallet.getTopupById(topup.id);
    }
    return this.wallet.getTopupById(topup.id);
  }

  constructEvent(rawBody: Buffer, signature: string): Stripe.Event {
    if (!this.config.stripeWebhookSecret) {
      throw new AppError(
        500,
        "stripe_webhook_secret_missing",
        "STRIPE_WEBHOOK_SECRET не задан: нельзя проверить подпись вебхука",
      );
    }
    return this.stripe.webhooks.constructEvent(rawBody, signature, this.config.stripeWebhookSecret);
  }
}

export function applyStripeEvent(wallet: WalletService, event: Stripe.Event): void {
  if (event.type === "checkout.session.completed") {
    const session = event.data.object as Stripe.Checkout.Session;
    const topupId = session.metadata?.topupId ?? session.client_reference_id;
    if (!topupId) return;
    if (session.payment_status === "paid") {
      const paymentId =
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : session.payment_intent?.id ?? session.id;
      wallet.confirmTopupSuccess({
        topupId,
        eventId: event.id,
        providerPaymentId: paymentId,
      });
    }
    return;
  }

  if (event.type === "checkout.session.expired" || event.type === "checkout.session.async_payment_failed") {
    const session = event.data.object as Stripe.Checkout.Session;
    const topupId = session.metadata?.topupId ?? session.client_reference_id;
    if (!topupId) return;
    wallet.confirmTopupFailure({
      topupId,
      eventId: event.id,
      reason: event.type === "checkout.session.expired" ? "Сессия оплаты истекла" : "Платёж отклонён",
    });
    return;
  }

  if (event.type === "payment_intent.payment_failed") {
    const intent = event.data.object as Stripe.PaymentIntent;
    const topupId = intent.metadata?.topupId;
    if (!topupId) return;
    wallet.confirmTopupFailure({
      topupId,
      eventId: event.id,
      reason: intent.last_payment_error?.message ?? "Платёж отклонён",
    });
  }
}
