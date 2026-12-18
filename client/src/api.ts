export type OrderStatus = "pending" | "paid" | "cancelled" | "fulfilled";
export type TopupStatus = "pending" | "processing" | "succeeded" | "failed";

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
  provider: "stripe" | "mock";
  providerPaymentId: string | null;
  checkoutUrl: string | null;
  failureReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LedgerEntry {
  id: string;
  customerId: string;
  type: "topup" | "order_payment" | "order_refund";
  amountCents: number;
  balanceAfterCents: number;
  refType: string;
  refId: string;
  createdAt: string;
}

export interface WalletSnapshot {
  customer: Customer;
  balanceCents: number;
  orders: Order[];
  topups: Topup[];
  ledger: LedgerEntry[];
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details: unknown,
  ) {
    super(message);
  }
}

const CUSTOMER_KEY = "wallet.customerId";
const TOKEN_KEY = "wallet.token";

export function getCustomerId(): string {
  return localStorage.getItem(CUSTOMER_KEY) || "";
}

export function getToken(): string {
  return localStorage.getItem(TOKEN_KEY) || "";
}

export function setSession(customerId: string, token: string): void {
  localStorage.setItem(CUSTOMER_KEY, customerId);
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearSession(): void {
  localStorage.removeItem(CUSTOMER_KEY);
  localStorage.removeItem(TOKEN_KEY);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const token = getToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(path, { ...init, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(
      response.status,
      data?.error?.code ?? "request_failed",
      data?.error?.message ?? "Запрос не выполнен",
      data?.error?.details ?? null,
    );
  }
  return data as T;
}

export const api = {
  health: () => request<{ ok: boolean; provider: string }>("/api/health"),
  login: (customerId: string, token: string) =>
    request<{ customer: Customer; token: string }>("/api/login", {
      method: "POST",
      body: JSON.stringify({ customerId, token }),
    }),
  customers: () => request<{ customers: Customer[] }>("/api/customers"),
  products: () => request<{ products: Product[] }>("/api/products"),
  wallet: () => request<WalletSnapshot>("/api/wallet"),
  createOrder: (productId: string) =>
    request<{ order: Order; wallet: WalletSnapshot }>("/api/orders", {
      method: "POST",
      body: JSON.stringify({ productId }),
    }),
  pay: (orderId: string, idempotencyKey?: string) =>
    request<{ order: Order; replayed: boolean; message: string; wallet: WalletSnapshot }>(
      `/api/orders/${orderId}/pay`,
      {
        method: "POST",
        headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
      },
    ),
  cancel: (orderId: string, idempotencyKey?: string) =>
    request<{ order: Order; replayed: boolean; message: string; wallet: WalletSnapshot }>(
      `/api/orders/${orderId}/cancel`,
      {
        method: "POST",
        headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
      },
    ),
  fulfill: (orderId: string) =>
    request<{ order: Order; message: string; wallet: WalletSnapshot }>(`/api/orders/${orderId}/fulfill`, {
      method: "POST",
    }),
  createTopup: (amount: string) =>
    request<{ topup: Topup; checkoutUrl: string; message: string }>("/api/topups", {
      method: "POST",
      body: JSON.stringify({ amount }),
    }),
  topup: (id: string) =>
    request<{ topup: Topup; wallet: WalletSnapshot; customerHint: string }>(`/api/topups/${id}`),
  mockStart: (id: string) =>
    request<{ topup: Topup; message: string; autoConfirmMs: number }>(`/api/mock/topups/${id}/start`, {
      method: "POST",
    }),
  mockSucceed: (id: string) =>
    request<{ topup: Topup; credited: boolean; message: string }>(`/api/mock/topups/${id}/succeed`, {
      method: "POST",
    }),
  mockFail: (id: string) =>
    request<{ topup: Topup; message: string }>(`/api/mock/topups/${id}/fail`, {
      method: "POST",
    }),
  mockResend: (id: string) =>
    request<{ credited: boolean; duplicateEvent: boolean; message: string; wallet: WalletSnapshot }>(
      `/api/mock/topups/${id}/resend`,
      { method: "POST" },
    ),
  reset: () => request<{ ok: boolean }>("/api/demo/reset", { method: "POST" }),
  concurrentPay: () =>
    request<{
      passed: boolean;
      explanation: string;
      wallet: WalletSnapshot;
      results: unknown;
    }>("/api/demo/concurrent-pay", { method: "POST" }),
};

export function usd(cents: number): string {
  const sign = cents < 0 ? "−" : "";
  return `${sign}$${(Math.abs(cents) / 100).toFixed(2)}`;
}

export function statusLabel(status: string): string {
  const map: Record<string, string> = {
    pending: "Ожидает оплаты",
    paid: "Оплачен",
    cancelled: "Отменён",
    fulfilled: "Выдан",
    processing: "Обрабатывается",
    succeeded: "Зачислено",
    failed: "Отказ",
    topup: "Пополнение",
    order_payment: "Списание",
    order_refund: "Возврат",
  };
  return map[status] ?? status;
}
