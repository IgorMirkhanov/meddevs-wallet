import { afterEach, describe, expect, it } from "vitest";
import { api, startWorld, type TestWorld } from "./helpers.js";
import { runWalletProcess } from "../server/race-runner.js";

let world: TestWorld | undefined;

afterEach(async () => {
  if (world) {
    await world.close();
    world = undefined;
  }
});

describe("кошелёк: деньги и идемпотентность", () => {
  it("полный цикл: пополнение, покупка, остаток и история", async () => {
    world = await startWorld();
    const created = await api(world, "/api/topups", {
      method: "POST",
      body: JSON.stringify({ amount: "100.00" }),
    });
    expect(created.status).toBe(201);
    const topupId = created.body.topup.id as string;

    const pending = await api(world, `/api/topups/${topupId}`);
    expect(pending.body.topup.status).toBe("pending");
    expect(pending.body.wallet.balanceCents).toBe(0);

    const started = await api(world, `/api/mock/topups/${topupId}/start`, { method: "POST" });
    expect(started.body.topup.status).toBe("processing");

    const confirmed = await api(world, `/api/mock/topups/${topupId}/succeed`, { method: "POST" });
    expect(confirmed.body.credited).toBe(true);

    const order = await api(world, "/api/orders", {
      method: "POST",
      body: JSON.stringify({ productId: "prod_course" }),
    });
    const paid = await api(world, `/api/orders/${order.body.order.id}/pay`, { method: "POST" });
    expect(paid.status).toBe(200);
    expect(paid.body.wallet.balanceCents).toBe(5000);
    expect(paid.body.order.status).toBe("paid");
    expect(paid.body.wallet.ledger.map((entry: { type: string }) => entry.type)).toEqual([
      "order_payment",
      "topup",
    ]);
  });

  it("повторное подтверждение того же платежа не зачисляет второй раз", async () => {
    world = await startWorld();
    const created = await api(world, "/api/topups", {
      method: "POST",
      body: JSON.stringify({ amount: "40" }),
    });
    const topupId = created.body.topup.id as string;
    await api(world, `/api/mock/topups/${topupId}/succeed`, { method: "POST" });
    const resent = await api(world, `/api/mock/topups/${topupId}/resend`, { method: "POST" });
    expect(resent.body.wallet.balanceCents).toBe(4000);
    expect(resent.body.duplicateEvent).toBe(true);
    const wallet = await api(world, "/api/wallet");
    expect(wallet.body.ledger.filter((entry: { type: string }) => entry.type === "topup")).toHaveLength(1);
  });

  it("повтор оплаты того же заказа даёт одно списание, повтор отмены — один возврат", async () => {
    world = await startWorld();
    world.ctx.wallet.creditDirect("alice", 10000, "test");
    const order = await api(world, "/api/orders", {
      method: "POST",
      body: JSON.stringify({ productId: "prod_course" }),
    });
    const orderId = order.body.order.id as string;

    const firstPay = await api(world, `/api/orders/${orderId}/pay`, {
      method: "POST",
      headers: { "Idempotency-Key": "pay-1" },
    });
    const lostResponseRetry = await api(world, `/api/orders/${orderId}/pay`, { method: "POST" });
    expect(firstPay.body.wallet.balanceCents).toBe(5000);
    expect(lostResponseRetry.body.replayed).toBe(true);
    expect(lostResponseRetry.body.wallet.balanceCents).toBe(5000);

    const cancel = await api(world, `/api/orders/${orderId}/cancel`, { method: "POST" });
    const cancelAgain = await api(world, `/api/orders/${orderId}/cancel`, {
      method: "POST",
      customerId: "alice",
    });
    expect(cancel.body.wallet.balanceCents).toBe(10000);
    expect(cancelAgain.body.replayed).toBe(true);
    expect(cancelAgain.body.wallet.balanceCents).toBe(10000);

    const nextOrder = await api(world, "/api/orders", {
      method: "POST",
      body: JSON.stringify({ productId: "prod_guide" }),
    });
    const paidAgain = await api(world, `/api/orders/${nextOrder.body.order.id}/pay`, { method: "POST" });
    expect(paidAgain.body.wallet.balanceCents).toBe(8000);
  });

  it("отклоняет оплату при нехватке средств и не меняет заказ", async () => {
    world = await startWorld();
    world.ctx.wallet.creditDirect("alice", 1000, "test");
    const order = await api(world, "/api/orders", {
      method: "POST",
      body: JSON.stringify({ productId: "prod_course" }),
    });
    const paid = await api(world, `/api/orders/${order.body.order.id}/pay`, { method: "POST" });
    expect(paid.status).toBe(409);
    expect(paid.body.error.code).toBe("insufficient_funds");
    const wallet = await api(world, "/api/wallet");
    expect(wallet.body.balanceCents).toBe(1000);
    expect(wallet.body.orders[0].status).toBe("pending");
  });
});

describe("реалистичная проверка гонки списаний", () => {
  it("два процесса не могут списать $80 + $80 с баланса $100", async () => {
    world = await startWorld();
    world.ctx.wallet.creditDirect("alice", 10000, "race");
    const first = world.ctx.wallet.createOrder("alice", "prod_license_a");
    const second = world.ctx.wallet.createOrder("alice", "prod_license_b");

    const [a, b] = await Promise.all([
      runWalletProcess(world.dbPath, "alice", first.id),
      runWalletProcess(world.dbPath, "alice", second.id),
    ]);

    const outcomes = [a, b];
    const successes = outcomes.filter((item) => item.ok);
    const failures = outcomes.filter((item) => !item.ok);
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    expect(failures[0]?.code).toBe("insufficient_funds");

    const snapshot = world.ctx.wallet.snapshot("alice");
    expect(snapshot.balanceCents).toBe(2000);
    expect(snapshot.ledger.filter((entry) => entry.type === "order_payment")).toHaveLength(1);
    const statuses = snapshot.orders.map((order) => order.status).sort();
    expect(statuses).toEqual(["paid", "pending"]);
  });
});

describe("почти одновременные оплата и отмена одного заказа", () => {
  it("итог всегда согласован: либо оплачен, либо отменён с возвратом", async () => {
    world = await startWorld();
    world.ctx.wallet.creditDirect("alice", 5000, "race");
    const order = world.ctx.wallet.createOrder("alice", "prod_course");

    const [pay, cancel] = await Promise.all([
      runWalletProcess(world.dbPath, "alice", order.id, "pay"),
      runWalletProcess(world.dbPath, "alice", order.id, "cancel"),
    ]);

    const snapshot = world.ctx.wallet.snapshot("alice");
    const current = snapshot.orders.find((item) => item.id === order.id)!;
    const payments = snapshot.ledger.filter((entry) => entry.type === "order_payment" && entry.refId === order.id);
    const refunds = snapshot.ledger.filter((entry) => entry.type === "order_refund" && entry.refId === order.id);

    if (current.status === "paid") {
      expect(pay.ok).toBe(true);
      expect(cancel.ok).toBe(false);
      expect(payments).toHaveLength(1);
      expect(refunds).toHaveLength(0);
      expect(snapshot.balanceCents).toBe(0);
    } else if (current.status === "cancelled") {
      expect(pay.ok).toBe(true);
      expect(cancel.ok).toBe(true);
      expect(payments).toHaveLength(1);
      expect(refunds).toHaveLength(1);
      expect(snapshot.balanceCents).toBe(5000);
    } else {
      throw new Error(`Недопустимый итоговый статус: ${current.status}; pay=${JSON.stringify(pay)} cancel=${JSON.stringify(cancel)}`);
    }
  });
});

describe("demo concurrent-pay", () => {
  it("endpoint гоняет два процесса и оставляет остаток $20", async () => {
    world = await startWorld();
    const result = await api(world, "/api/demo/concurrent-pay", { method: "POST" });
    expect(result.status).toBe(200);
    expect(result.body.passed).toBe(true);
    expect(result.body.wallet.balanceCents).toBe(2000);
  });
});
