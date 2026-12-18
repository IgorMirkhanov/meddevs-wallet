import type { SqliteDb } from "./db.js";
import { nowIso } from "./db.js";
import { newId } from "./ids.js";
import { mapLedger, mapOrder, mapProduct, mapTopup } from "./mappers.js";
import { MAX_TOPUP_CENTS, MIN_TOPUP_CENTS } from "./money.js";
import {
  AppError,
  type Customer,
  type LedgerEntry,
  type Order,
  type PaymentProviderName,
  type Product,
  type Topup,
  type WalletSnapshot,
} from "./types.js";

export class WalletService {
  constructor(private readonly db: SqliteDb) {}

  getCustomer(customerId: string): Customer {
    const row = this.db.prepare("SELECT id, name FROM customers WHERE id = ?").get(customerId) as
      | { id: string; name: string }
      | undefined;
    if (!row) {
      throw new AppError(404, "customer_not_found", "Покупатель не найден");
    }
    return row;
  }

  getCustomerByToken(token: string): Customer {
    const row = this.db.prepare("SELECT id, name FROM customers WHERE token = ?").get(token) as
      | { id: string; name: string }
      | undefined;
    if (!row) {
      throw new AppError(401, "invalid_token", "Неверный токен покупателя");
    }
    return row;
  }

  login(customerId: string, token: string): Customer {
    const customer = this.getCustomerByToken(token);
    if (customer.id !== customerId) {
      throw new AppError(401, "invalid_token", "Токен не принадлежит этому покупателю");
    }
    return customer;
  }

  listCustomers(): Customer[] {
    return this.db.prepare("SELECT id, name FROM customers ORDER BY name").all() as Customer[];
  }

  listProducts(): Product[] {
    const rows = this.db.prepare("SELECT * FROM products ORDER BY price_cents, title").all() as Record<
      string,
      unknown
    >[];
    return rows.map(mapProduct);
  }

  getBalance(customerId: string): number {
    this.getCustomer(customerId);
    const row = this.db
      .prepare("SELECT balance_cents FROM wallets WHERE customer_id = ?")
      .get(customerId) as { balance_cents: number };
    return row.balance_cents;
  }

  snapshot(customerId: string): WalletSnapshot {
    const customer = this.getCustomer(customerId);
    return {
      customer,
      balanceCents: this.getBalance(customerId),
      orders: this.listOrders(customerId),
      topups: this.listTopups(customerId),
      ledger: this.listLedger(customerId),
    };
  }

  listOrders(customerId: string): Order[] {
    this.getCustomer(customerId);
    const rows = this.db
      .prepare("SELECT * FROM orders WHERE customer_id = ? ORDER BY created_at DESC")
      .all(customerId) as Record<string, unknown>[];
    return rows.map(mapOrder);
  }

  listTopups(customerId: string): Topup[] {
    this.getCustomer(customerId);
    const rows = this.db
      .prepare("SELECT * FROM topups WHERE customer_id = ? ORDER BY created_at DESC")
      .all(customerId) as Record<string, unknown>[];
    return rows.map(mapTopup);
  }

  listLedger(customerId: string): LedgerEntry[] {
    this.getCustomer(customerId);
    const rows = this.db
      .prepare("SELECT * FROM ledger WHERE customer_id = ? ORDER BY created_at DESC, id DESC")
      .all(customerId) as Record<string, unknown>[];
    return rows.map(mapLedger);
  }

  getOrder(customerId: string, orderId: string): Order {
    const row = this.db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId) as
      | Record<string, unknown>
      | undefined;
    if (!row) throw new AppError(404, "order_not_found", "Заказ не найден");
    const order = mapOrder(row);
    if (order.customerId !== customerId) {
      throw new AppError(404, "order_not_found", "Заказ не найден");
    }
    return order;
  }

  getTopup(customerId: string, topupId: string): Topup {
    const row = this.db.prepare("SELECT * FROM topups WHERE id = ?").get(topupId) as
      | Record<string, unknown>
      | undefined;
    if (!row) throw new AppError(404, "topup_not_found", "Пополнение не найдено");
    const topup = mapTopup(row);
    if (topup.customerId !== customerId) {
      throw new AppError(404, "topup_not_found", "Пополнение не найдено");
    }
    return topup;
  }

  getTopupById(topupId: string): Topup {
    const row = this.db.prepare("SELECT * FROM topups WHERE id = ?").get(topupId) as
      | Record<string, unknown>
      | undefined;
    if (!row) throw new AppError(404, "topup_not_found", "Пополнение не найдено");
    return mapTopup(row);
  }

  createOrder(customerId: string, productId: string): Order {
    this.getCustomer(customerId);
    const product = this.db.prepare("SELECT * FROM products WHERE id = ?").get(productId) as
      | Record<string, unknown>
      | undefined;
    if (!product) throw new AppError(404, "product_not_found", "Товар не найден");

    const id = newId("ord");
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO orders (id, customer_id, product_id, title, amount_cents, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
      )
      .run(id, customerId, productId, String(product.title), Number(product.price_cents), ts, ts);
    return this.getOrder(customerId, id);
  }

  createTopup(params: {
    customerId: string;
    amountCents: number;
    provider: PaymentProviderName;
  }): Topup {
    this.getCustomer(params.customerId);
    if (!Number.isInteger(params.amountCents)) {
      throw new AppError(400, "invalid_amount", "Сумма должна быть целым числом центов");
    }
    if (params.amountCents < MIN_TOPUP_CENTS || params.amountCents > MAX_TOPUP_CENTS) {
      throw new AppError(
        400,
        "invalid_amount",
        `Сумма пополнения от $${(MIN_TOPUP_CENTS / 100).toFixed(2)} до $${(MAX_TOPUP_CENTS / 100).toFixed(2)}`,
      );
    }

    const id = newId("tup");
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO topups (id, customer_id, amount_cents, status, provider, created_at, updated_at)
         VALUES (?, ?, ?, 'pending', ?, ?, ?)`,
      )
      .run(id, params.customerId, params.amountCents, params.provider, ts, ts);
    return this.getTopup(params.customerId, id);
  }

  attachCheckout(topupId: string, checkoutUrl: string, providerPaymentId: string | null): Topup {
    const ts = nowIso();
    this.db
      .prepare(
        `UPDATE topups
         SET checkout_url = ?, provider_payment_id = COALESCE(?, provider_payment_id),
             updated_at = ?
         WHERE id = ?`,
      )
      .run(checkoutUrl, providerPaymentId, ts, topupId);
    return this.getTopupById(topupId);
  }

  markTopupProcessing(topupId: string): Topup {
    const ts = nowIso();
    this.db
      .prepare(
        `UPDATE topups
         SET status = CASE WHEN status IN ('pending', 'processing') THEN 'processing' ELSE status END,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(ts, topupId);
    return this.getTopupById(topupId);
  }

  payOrder(customerId: string, orderId: string): { order: Order; replayed: boolean; balanceCents: number } {
    const run = this.db.transaction(() => {
      const order = this.lockOrder(orderId, customerId);

      if (order.status === "paid" || order.status === "fulfilled") {
        return { order, replayed: true, balanceCents: this.readBalance(customerId) };
      }
      if (order.status === "cancelled") {
        throw new AppError(409, "order_cancelled", "Заказ уже отменён, оплатить его нельзя", {
          order,
          balanceCents: this.readBalance(customerId),
        });
      }

      const balance = this.readBalance(customerId);
      if (balance < order.amountCents) {
        throw new AppError(409, "insufficient_funds", "Недостаточно средств на кошельке", {
          order,
          balanceCents: balance,
          requiredCents: order.amountCents,
        });
      }

      const nextBalance = balance - order.amountCents;
      const ts = nowIso();
      this.db
        .prepare("UPDATE wallets SET balance_cents = ? WHERE customer_id = ?")
        .run(nextBalance, customerId);
      this.db
        .prepare("UPDATE orders SET status = 'paid', updated_at = ? WHERE id = ?")
        .run(ts, orderId);
      this.insertLedger({
        customerId,
        type: "order_payment",
        amountCents: -order.amountCents,
        balanceAfterCents: nextBalance,
        refType: "order",
        refId: orderId,
        idempotencyKey: `pay:${orderId}`,
        createdAt: ts,
      });

      return {
        order: this.lockOrder(orderId, customerId),
        replayed: false,
        balanceCents: nextBalance,
      };
    });

    return run.immediate();
  }

  cancelOrder(customerId: string, orderId: string): { order: Order; replayed: boolean; balanceCents: number } {
    const run = this.db.transaction(() => {
      const order = this.lockOrder(orderId, customerId);

      if (order.status === "cancelled") {
        return { order, replayed: true, balanceCents: this.readBalance(customerId) };
      }
      if (order.status === "pending") {
        throw new AppError(
          409,
          "order_not_paid",
          "Заказ ещё не оплачен: отмена доступна только для оплаченного заказа до выдачи",
          { order, balanceCents: this.readBalance(customerId) },
        );
      }
      if (order.status === "fulfilled") {
        throw new AppError(409, "order_fulfilled", "Товар уже выдан, отменить заказ нельзя", {
          order,
          balanceCents: this.readBalance(customerId),
        });
      }

      const balance = this.readBalance(customerId);
      const nextBalance = balance + order.amountCents;
      const ts = nowIso();
      this.db
        .prepare("UPDATE wallets SET balance_cents = ? WHERE customer_id = ?")
        .run(nextBalance, customerId);
      this.db
        .prepare("UPDATE orders SET status = 'cancelled', updated_at = ? WHERE id = ?")
        .run(ts, orderId);
      this.insertLedger({
        customerId,
        type: "order_refund",
        amountCents: order.amountCents,
        balanceAfterCents: nextBalance,
        refType: "order",
        refId: orderId,
        idempotencyKey: `refund:${orderId}`,
        createdAt: ts,
      });

      return {
        order: this.lockOrder(orderId, customerId),
        replayed: false,
        balanceCents: nextBalance,
      };
    });

    return run.immediate();
  }

  fulfillOrder(customerId: string, orderId: string): Order {
    const run = this.db.transaction(() => {
      const order = this.lockOrder(orderId, customerId);
      if (order.status === "fulfilled") return order;
      if (order.status !== "paid") {
        throw new AppError(409, "order_not_paid", "Выдать можно только оплаченный заказ", {
          order,
        });
      }
      this.db
        .prepare("UPDATE orders SET status = 'fulfilled', updated_at = ? WHERE id = ?")
        .run(nowIso(), orderId);
      return this.lockOrder(orderId, customerId);
    });
    return run.immediate();
  }

  confirmTopupSuccess(params: {
    topupId: string;
    eventId: string;
    providerPaymentId?: string | null;
  }): { topup: Topup; credited: boolean; duplicateEvent: boolean; balanceCents: number } {
    const run = this.db.transaction(() => {
      const existingEvent = this.db
        .prepare("SELECT event_id FROM webhook_events WHERE event_id = ?")
        .get(params.eventId) as { event_id: string } | undefined;

      const topup = this.lockTopup(params.topupId);

      if (existingEvent) {
        return {
          topup,
          credited: false,
          duplicateEvent: true,
          balanceCents: this.readBalance(topup.customerId),
        };
      }

      this.db
        .prepare("INSERT INTO webhook_events (event_id, processed_at) VALUES (?, ?)")
        .run(params.eventId, nowIso());

      if (params.providerPaymentId) {
        this.db
          .prepare("UPDATE topups SET provider_payment_id = COALESCE(provider_payment_id, ?) WHERE id = ?")
          .run(params.providerPaymentId, topup.id);
      }

      if (topup.status === "succeeded") {
        return {
          topup: this.lockTopup(topup.id),
          credited: false,
          duplicateEvent: false,
          balanceCents: this.readBalance(topup.customerId),
        };
      }

      if (topup.status === "failed") {
        return {
          topup,
          credited: false,
          duplicateEvent: false,
          balanceCents: this.readBalance(topup.customerId),
        };
      }

      const balance = this.readBalance(topup.customerId);
      const nextBalance = balance + topup.amountCents;
      const ts = nowIso();
      this.db
        .prepare("UPDATE wallets SET balance_cents = ? WHERE customer_id = ?")
        .run(nextBalance, topup.customerId);
      this.db
        .prepare("UPDATE topups SET status = 'succeeded', failure_reason = NULL, updated_at = ? WHERE id = ?")
        .run(ts, topup.id);
      this.insertLedger({
        customerId: topup.customerId,
        type: "topup",
        amountCents: topup.amountCents,
        balanceAfterCents: nextBalance,
        refType: "topup",
        refId: topup.id,
        idempotencyKey: `topup:${topup.id}`,
        createdAt: ts,
      });

      return {
        topup: this.lockTopup(topup.id),
        credited: true,
        duplicateEvent: false,
        balanceCents: nextBalance,
      };
    });

    return run.immediate();
  }

  confirmTopupFailure(params: {
    topupId: string;
    eventId: string;
    reason: string;
  }): { topup: Topup; duplicateEvent: boolean } {
    const run = this.db.transaction(() => {
      const existingEvent = this.db
        .prepare("SELECT event_id FROM webhook_events WHERE event_id = ?")
        .get(params.eventId) as { event_id: string } | undefined;
      const topup = this.lockTopup(params.topupId);

      if (existingEvent) {
        return { topup, duplicateEvent: true };
      }

      this.db
        .prepare("INSERT INTO webhook_events (event_id, processed_at) VALUES (?, ?)")
        .run(params.eventId, nowIso());

      if (topup.status === "succeeded" || topup.status === "failed") {
        return { topup, duplicateEvent: false };
      }

      this.db
        .prepare("UPDATE topups SET status = 'failed', failure_reason = ?, updated_at = ? WHERE id = ?")
        .run(params.reason, nowIso(), topup.id);

      return { topup: this.lockTopup(topup.id), duplicateEvent: false };
    });

    return run.immediate();
  }

  creditDirect(customerId: string, amountCents: number, note: string): number {
    const run = this.db.transaction(() => {
      this.getCustomer(customerId);
      const balance = this.readBalance(customerId);
      const next = balance + amountCents;
      const ts = nowIso();
      const refId = newId("adj");
      this.db.prepare("UPDATE wallets SET balance_cents = ? WHERE customer_id = ?").run(next, customerId);
      this.insertLedger({
        customerId,
        type: "topup",
        amountCents,
        balanceAfterCents: next,
        refType: "adjustment",
        refId,
        idempotencyKey: `adj:${refId}:${note}`,
        createdAt: ts,
      });
      return next;
    });
    return run.immediate();
  }

  private lockOrder(orderId: string, customerId: string): Order {
    const row = this.db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId) as
      | Record<string, unknown>
      | undefined;
    if (!row) throw new AppError(404, "order_not_found", "Заказ не найден");
    const order = mapOrder(row);
    if (order.customerId !== customerId) {
      throw new AppError(404, "order_not_found", "Заказ не найден");
    }
    return order;
  }

  private lockTopup(topupId: string): Topup {
    const row = this.db.prepare("SELECT * FROM topups WHERE id = ?").get(topupId) as
      | Record<string, unknown>
      | undefined;
    if (!row) throw new AppError(404, "topup_not_found", "Пополнение не найдено");
    return mapTopup(row);
  }

  private readBalance(customerId: string): number {
    const row = this.db
      .prepare("SELECT balance_cents FROM wallets WHERE customer_id = ?")
      .get(customerId) as { balance_cents: number } | undefined;
    if (!row) throw new AppError(404, "customer_not_found", "Покупатель не найден");
    return row.balance_cents;
  }

  private insertLedger(entry: {
    customerId: string;
    type: LedgerEntry["type"];
    amountCents: number;
    balanceAfterCents: number;
    refType: string;
    refId: string;
    idempotencyKey: string;
    createdAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO ledger
         (id, customer_id, type, amount_cents, balance_after_cents, ref_type, ref_id, idempotency_key, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        newId("led"),
        entry.customerId,
        entry.type,
        entry.amountCents,
        entry.balanceAfterCents,
        entry.refType,
        entry.refId,
        entry.idempotencyKey,
        entry.createdAt,
      );
  }
}
