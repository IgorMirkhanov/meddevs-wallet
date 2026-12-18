import { afterEach, describe, expect, it } from "vitest";
import { api, startWorld, type TestWorld } from "./helpers.js";

let world: TestWorld | undefined;

afterEach(async () => {
  if (world) {
    await world.close();
    world = undefined;
  }
});

describe("нагрузка на одной машине", () => {
  it("пачка параллельных оплат $80 при балансе $100 даёт одно списание", async () => {
    world = await startWorld();
    world.ctx.wallet.creditDirect("alice", 10000, "load");
    const orders = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        api(world!, "/api/orders", {
          method: "POST",
          body: JSON.stringify({ productId: index % 2 === 0 ? "prod_license_a" : "prod_license_b" }),
        }),
      ),
    );

    const payments = await Promise.all(
      orders.map((order) => api(world!, `/api/orders/${order.body.order.id}/pay`, { method: "POST" })),
    );

    const successes = payments.filter((item) => item.status === 200);
    const failures = payments.filter((item) => item.status === 409);
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(7);
    expect(failures.every((item) => item.body.error.code === "insufficient_funds")).toBe(true);

    const wallet = await api(world, "/api/wallet");
    expect(wallet.body.balanceCents).toBe(2000);
    expect(wallet.body.ledger.filter((entry: { type: string }) => entry.type === "order_payment")).toHaveLength(1);
  });

  it("параллельные оплаты разных покупателей не смешивают остатки", async () => {
    world = await startWorld();
    world.ctx.wallet.creditDirect("alice", 5000, "load");
    world.ctx.wallet.creditDirect("bob", 5000, "load");

    const aliceOrder = await api(world, "/api/orders", {
      method: "POST",
      customerId: "alice",
      body: JSON.stringify({ productId: "prod_course" }),
    });
    const bobOrder = await api(world, "/api/orders", {
      method: "POST",
      customerId: "bob",
      body: JSON.stringify({ productId: "prod_guide" }),
    });

    const [alicePay, bobPay] = await Promise.all([
      api(world, `/api/orders/${aliceOrder.body.order.id}/pay`, { method: "POST", customerId: "alice" }),
      api(world, `/api/orders/${bobOrder.body.order.id}/pay`, { method: "POST", customerId: "bob" }),
    ]);

    expect(alicePay.status).toBe(200);
    expect(bobPay.status).toBe(200);
    expect((await api(world, "/api/wallet", { customerId: "alice" })).body.balanceCents).toBe(0);
    expect((await api(world, "/api/wallet", { customerId: "bob" })).body.balanceCents).toBe(3000);
  });
});
