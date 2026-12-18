export type OrderStatus = "pending" | "paid" | "cancelled" | "fulfilled";
export type TopupStatus = "pending" | "processing" | "succeeded" | "failed";
export type LedgerType = "topup" | "order_payment" | "order_refund";
export type PaymentProviderName = "stripe" | "mock";

export interface Customer {
  id: string;
  name: string;
}

export interface Product {
  id: string;
  title: string;
  description: string;
  priceCents: number;
}

export interface Order {
  id: string;
  customerId: string;
  productId: string;
  title: string;
  amountCents: number;
  status: OrderStatus;
  createdAt: string;
  updatedAt: string;
}

export interface Topup {
  id: string;
  customerId: string;
  amountCents: number;
  status: TopupStatus;
  provider: PaymentProviderName;
  providerPaymentId: string | null;
  checkoutUrl: string | null;
  failureReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LedgerEntry {
  id: string;
  customerId: string;
  type: LedgerType;
  amountCents: number;
  balanceAfterCents: number;
  refType: string;
  refId: string;
  idempotencyKey: string;
  createdAt: string;
}

export interface WalletSnapshot {
  customer: Customer;
  balanceCents: number;
  orders: Order[];
  topups: Topup[];
  ledger: LedgerEntry[];
}

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}
