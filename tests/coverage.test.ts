import { afterEach, describe, expect, it } from "vitest";
import { api, startWorld, type TestWorld } from "./helpers.js";

let world: TestWorld | undefined;

afterEach(async () => {
  if (world) {
    await world.close();
    world = undefined;
  }
});

describe("недостающие сценарии ТЗ и ownership", () => {
  it("отказ пополнения не меняет баланс, статус виден позже", async () => {
    world = await startWorld();
    const created = await api(world, "/api/topups", {
      method: "POST",
      body: JSON.stringify({ amount: "25" }),
    });
    const topupId = created.body.topup.id as string;
    await api(world, `/api/mock/topups/${topupId}/start`, { method: "POST" });
    const failed = await api(world, `/api/mock/topups/${topupId}/fail`, { method: "POST" });
    expect(failed.body.topup.status).toBe("failed");

    const later = await api(world, `/api/topups/${topupId}`);
    expect(later.body.topup.status).toBe("failed");
    expect(later.body.wallet.balanceCents).toBe(0);
    expect(later.body.wallet.ledger).toHaveLength(0);
  });

  it("после выдачи товара отмена запрещена", async () => {
    world = await startWorld();
    world.ctx.wallet.creditDirect("alice", 5000, "test");
    const order = await api(world, "/api/orders", {
      method: "POST",
      body: JSON.stringify({ productId: "prod_course" }),
    });
    const orderId = order.body.order.id as string;
    await api(world, `/api/orders/${orderId}/pay`, { method: "POST" });
    const fulfilled = await api(world, `/api/orders/${orderId}/fulfill`, { method: "POST" });
    expect(fulfilled.body.order.status).toBe("fulfilled");

    const cancel = await api(world, `/api/orders/${orderId}/cancel`, { method: "POST" });
    expect(cancel.status).toBe(409);
    expect(cancel.body.error.code).toBe("order_fulfilled");
    expect((await api(world, "/api/wallet")).body.balanceCents).toBe(0);
  });

  it("повтор подтверждения с новым event id не зачисляет второй раз", async () => {
    world = await startWorld();
    const created = await api(world, "/api/topups", {
      method: "POST",
      body: JSON.stringify({ amount: "40" }),
    });
    const topupId = created.body.topup.id as string;
    await api(world, `/api/mock/topups/${topupId}/succeed`, {
      method: "POST",
      body: JSON.stringify({ eventId: "evt_a" }),
    });
    const second = await api(world, `/api/mock/topups/${topupId}/succeed`, {
      method: "POST",
      body: JSON.stringify({ eventId: "evt_b" }),
    });
    expect(second.body.credited).toBe(false);
    expect((await api(world, "/api/wallet")).body.balanceCents).toBe(4000);
  });

  it("чужой токен не подтверждает и не читает чужое пополнение", async () => {
    world = await startWorld();
    const created = await api(world, "/api/topups", {
      method: "POST",
      body: JSON.stringify({ amount: "15" }),
    });
    const topupId = created.body.topup.id as string;

    const read = await api(world, `/api/topups/${topupId}`, { customerId: "bob" });
    expect(read.status).toBe(404);

    const succeed = await api(world, `/api/mock/topups/${topupId}/succeed`, {
      method: "POST",
      customerId: "bob",
    });
    expect(succeed.status).toBe(404);
    expect((await api(world, "/api/wallet")).body.balanceCents).toBe(0);
  });
});
