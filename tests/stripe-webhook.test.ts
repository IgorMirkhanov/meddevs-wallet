import { afterEach, describe, expect, it } from "vitest";
import type Stripe from "stripe";
import { applyStripeEvent } from "../server/payments.js";
import { startWorld, type TestWorld } from "./helpers.js";

let world: TestWorld | undefined;

afterEach(async () => {
  if (world) {
    await world.close();
    world = undefined;
  }
});

function completedEvent(topupId: string, eventId: string): Stripe.Event {
  return {
    id: eventId,
    type: "checkout.session.completed",
    data: {
      object: {
        metadata: { topupId },
        client_reference_id: topupId,
        payment_status: "paid",
        payment_intent: `pi_${topupId}`,
      },
    },
  } as unknown as Stripe.Event;
}

describe("Stripe webhook без живого Stripe", () => {
  it("checkout.session.completed зачисляет один раз даже при новом event.id", async () => {
    world = await startWorld();
    const topup = world.ctx.wallet.createTopup({
      customerId: "alice",
      amountCents: 2500,
      provider: "mock",
    });

    applyStripeEvent(world.ctx.wallet, completedEvent(topup.id, "evt_first"));
    applyStripeEvent(world.ctx.wallet, completedEvent(topup.id, "evt_retry_new_id"));

    const snapshot = world.ctx.wallet.snapshot("alice");
    expect(snapshot.balanceCents).toBe(2500);
    expect(snapshot.topups[0]?.status).toBe("succeeded");
    expect(snapshot.ledger.filter((entry) => entry.type === "topup")).toHaveLength(1);
  });

  it("повтор того же event.id не зачисляет второй раз", async () => {
    world = await startWorld();
    const topup = world.ctx.wallet.createTopup({
      customerId: "alice",
      amountCents: 1800,
      provider: "mock",
    });

    applyStripeEvent(world.ctx.wallet, completedEvent(topup.id, "evt_same"));
    applyStripeEvent(world.ctx.wallet, completedEvent(topup.id, "evt_same"));

    expect(world.ctx.wallet.getBalance("alice")).toBe(1800);
  });
});
