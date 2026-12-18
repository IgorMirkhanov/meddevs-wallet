import { afterEach, describe, expect, it } from "vitest";
import { api, startWorld, type TestWorld } from "./helpers.js";

let world: TestWorld | undefined;

afterEach(async () => {
  if (world) {
    await world.close();
    world = undefined;
  }
});

describe("доступ к кошельку", () => {
  it("пускает по своему токену и закрывает чужой или пустой", async () => {
    world = await startWorld();

    const ok = await api(world, "/api/wallet");
    expect(ok.status).toBe(200);
    expect(ok.body.customer.id).toBe("alice");

    const missing = await fetch(`${world.baseUrl}/api/wallet`);
    expect(missing.status).toBe(401);

    const stolen = await fetch(`${world.baseUrl}/api/wallet`, {
      headers: { Authorization: "Bearer bob-demo-token", "X-Customer-Id": "alice" },
    });
    const stolenBody = await stolen.json();
    expect(stolen.status).toBe(200);
    expect(stolenBody.customer.id).toBe("bob");

    const forged = await fetch(`${world.baseUrl}/api/wallet`, {
      headers: { Authorization: "Bearer wrong-token" },
    });
    expect(forged.status).toBe(401);
  });

  it("Bob не видит заказ Alice", async () => {
    world = await startWorld();
    const created = await api(world, "/api/orders", {
      method: "POST",
      body: JSON.stringify({ productId: "prod_guide" }),
    });
    const asBob = await api(world, "/api/wallet", { customerId: "bob" });
    expect(asBob.body.orders).toHaveLength(0);

    const pay = await api(world, `/api/orders/${created.body.order.id}/pay`, {
      method: "POST",
      customerId: "bob",
    });
    expect(pay.status).toBe(404);
  });
});
