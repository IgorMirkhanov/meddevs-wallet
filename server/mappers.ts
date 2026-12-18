import type { LedgerEntry, Order, Product, Topup } from "./types.js";

export function mapOrder(row: Record<string, unknown>): Order {
  return {
    id: String(row.id),
    customerId: String(row.customer_id),
    productId: String(row.product_id),
    title: String(row.title),
    amountCents: Number(row.amount_cents),
    status: row.status as Order["status"],
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapTopup(row: Record<string, unknown>): Topup {
  return {
    id: String(row.id),
    customerId: String(row.customer_id),
    amountCents: Number(row.amount_cents),
    status: row.status as Topup["status"],
    provider: row.provider as Topup["provider"],
    providerPaymentId: row.provider_payment_id ? String(row.provider_payment_id) : null,
    checkoutUrl: row.checkout_url ? String(row.checkout_url) : null,
    failureReason: row.failure_reason ? String(row.failure_reason) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapLedger(row: Record<string, unknown>): LedgerEntry {
  return {
    id: String(row.id),
    customerId: String(row.customer_id),
    type: row.type as LedgerEntry["type"],
    amountCents: Number(row.amount_cents),
    balanceAfterCents: Number(row.balance_after_cents),
    refType: String(row.ref_type),
    refId: String(row.ref_id),
    idempotencyKey: String(row.idempotency_key),
    createdAt: String(row.created_at),
  };
}

export function mapProduct(row: Record<string, unknown>): Product {
  return {
    id: String(row.id),
    title: String(row.title),
    description: String(row.description),
    priceCents: Number(row.price_cents),
  };
}
