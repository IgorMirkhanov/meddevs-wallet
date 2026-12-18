import fs from "node:fs";
import path from "node:path";
import cors from "cors";
import express from "express";
import type { AppConfig } from "./config.js";
import type { SqliteDb } from "./db.js";
import { asyncHandler, bearerTokenFrom, errorMiddleware, readIdempotencyKey, routeParam } from "./http.js";
import { loadIdempotentResponse, saveIdempotentResponse } from "./idempotency.js";
import { parseAmountToCents } from "./money.js";
import {
  applyStripeEvent,
  MockGateway,
  StripeGateway,
  type PaymentGateway,
} from "./payments.js";
import { runWalletProcess } from "./race-runner.js";
import { resetDemo, seedIfEmpty } from "./seed.js";
import { WriteQueue } from "./write-queue.js";
import { AppError } from "./types.js";
import { WalletService } from "./wallet.js";

export interface AppContext {
  db: SqliteDb;
  wallet: WalletService;
  config: AppConfig;
  gateway: PaymentGateway;
  stripeGateway: StripeGateway | null;
  mockTimers: Map<string, NodeJS.Timeout>;
  writes: WriteQueue;
}

export function createContext(db: SqliteDb, config: AppConfig): AppContext {
  seedIfEmpty(db);
  const wallet = new WalletService(db);
  const stripeGateway = config.provider === "stripe" ? new StripeGateway(wallet, config) : null;
  const gateway: PaymentGateway =
    stripeGateway ?? new MockGateway(wallet, config.publicUrl);
  return {
    db,
    wallet,
    config,
    gateway,
    stripeGateway,
    mockTimers: new Map(),
    writes: new WriteQueue(),
  };
}

export function createApp(ctx: AppContext) {
  const app = express();
  app.disable("x-powered-by");
  app.use(cors());

  app.post(
    "/api/webhooks/stripe",
    express.raw({ type: "application/json" }),
    asyncHandler(async (req, res) => {
      if (!ctx.stripeGateway) {
        throw new AppError(404, "stripe_disabled", "Stripe-провайдер выключен, используется mock");
      }
      const signature = req.header("stripe-signature");
      if (!signature) {
        throw new AppError(400, "missing_signature", "Нет заголовка Stripe-Signature");
      }
      if (!ctx.config.stripeWebhookSecret) {
        throw new AppError(
          503,
          "stripe_webhook_secret_missing",
          "STRIPE_WEBHOOK_SECRET не задан: локально статус добирается сверкой Checkout Session",
        );
      }
      const event = ctx.stripeGateway.constructEvent(req.body as Buffer, signature);
      await ctx.writes.run(() => applyStripeEvent(ctx.wallet, event));
      res.json({ received: true });
    }),
  );

  app.use(express.json());

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      provider: ctx.gateway.name,
      publicUrl: ctx.config.publicUrl,
    });
  });

  app.get("/api/customers", (_req, res) => {
    res.json({ customers: ctx.wallet.listCustomers() });
  });

  app.post(
    "/api/login",
    asyncHandler((req, res) => {
      const customerId = String(req.body?.customerId ?? "").trim();
      const token = String(req.body?.token ?? "").trim();
      if (!customerId || !token) {
        throw new AppError(400, "login_required", "Укажите customerId и token");
      }
      const customer = ctx.wallet.login(customerId, token);
      res.json({ customer, token });
    }),
  );

  app.get("/api/products", (_req, res) => {
    res.json({ products: ctx.wallet.listProducts() });
  });

  app.get(
    "/api/wallet",
    asyncHandler((req, res) => {
      const customerId = customerIdFrom(ctx, req);
      res.json(ctx.wallet.snapshot(customerId));
    }),
  );

  app.post(
    "/api/orders",
    asyncHandler((req, res) => {
      const customerId = customerIdFrom(ctx, req);
      const productId = String(req.body?.productId ?? "");
      if (!productId) throw new AppError(400, "product_required", "Укажите productId");
      const order = ctx.wallet.createOrder(customerId, productId);
      res.status(201).json({ order, wallet: ctx.wallet.snapshot(customerId) });
    }),
  );

  app.post(
    "/api/orders/:orderId/pay",
    asyncHandler(async (req, res) => {
      await handleMoneyMutation(ctx, req, res, () => {
        const customerId = customerIdFrom(ctx, req);
        const result = ctx.wallet.payOrder(customerId, routeParam(req, "orderId"));
        const message = result.replayed
          ? "Заказ уже был оплачен ранее. Повторный запрос не создал второе списание."
          : "Заказ оплачен с кошелька.";
        return {
          status: 200,
          body: {
            ...result,
            message,
            wallet: ctx.wallet.snapshot(customerId),
          },
        };
      });
    }),
  );

  app.post(
    "/api/orders/:orderId/cancel",
    asyncHandler(async (req, res) => {
      await handleMoneyMutation(ctx, req, res, () => {
        const customerId = customerIdFrom(ctx, req);
        const result = ctx.wallet.cancelOrder(customerId, routeParam(req, "orderId"));
        const message = result.replayed
          ? "Заказ уже был отменён. Повторная отмена не вернула деньги второй раз."
          : "Заказ отменён, сумма возвращена в кошелёк.";
        return {
          status: 200,
          body: {
            ...result,
            message,
            wallet: ctx.wallet.snapshot(customerId),
          },
        };
      });
    }),
  );

  app.post(
    "/api/orders/:orderId/fulfill",
    asyncHandler(async (req, res) => {
      const customerId = customerIdFrom(ctx, req);
      const order = await ctx.writes.run(() => ctx.wallet.fulfillOrder(customerId, routeParam(req, "orderId")));
      res.json({
        order,
        message: "Товар выдан. Отмена этого заказа больше недоступна.",
        wallet: ctx.wallet.snapshot(customerId),
      });
    }),
  );

  app.post(
    "/api/topups",
    asyncHandler(async (req, res) => {
      const customerId = customerIdFrom(ctx, req);
      let amountCents: number;
      try {
        amountCents =
          typeof req.body?.amountCents === "number"
            ? req.body.amountCents
            : parseAmountToCents(req.body?.amount ?? req.body?.amountCents);
      } catch (error) {
        throw new AppError(400, "invalid_amount", error instanceof Error ? error.message : "Некорректная сумма");
      }

      const created = ctx.wallet.createTopup({
        customerId,
        amountCents,
        provider: ctx.gateway.name,
      });
      const started = await ctx.gateway.startCheckout(created);
      res.status(201).json({
        topup: started.topup,
        checkoutUrl: started.checkoutUrl,
        message: "Пополнение создано. Баланс изменится только после подтверждения платежа.",
      });
    }),
  );

  app.get(
    "/api/topups/:topupId",
    asyncHandler(async (req, res) => {
      const customerId = customerIdFrom(ctx, req);
      let topup = ctx.wallet.getTopup(customerId, routeParam(req, "topupId"));
      if (ctx.stripeGateway && (topup.status === "pending" || topup.status === "processing")) {
        topup = await ctx.stripeGateway.reconcile(topup);
      }
      res.json({
        topup,
        wallet: ctx.wallet.snapshot(customerId),
        customerHint: describeTopup(topup.status, topup.failureReason),
      });
    }),
  );

  app.post(
    "/api/mock/topups/:topupId/start",
    asyncHandler(async (req, res) => {
      ensureMock(ctx);
      const customerId = customerIdFrom(ctx, req);
      const topup = ctx.wallet.getTopup(customerId, routeParam(req, "topupId"));
      if (topup.status === "succeeded" || topup.status === "failed") {
        res.json({ topup, message: describeTopup(topup.status, topup.failureReason) });
        return;
      }
      const processing = await ctx.writes.run(() => ctx.wallet.markTopupProcessing(topup.id));
      scheduleMockConfirm(ctx, processing.id);
      res.json({
        topup: processing,
        message:
          "Платёж обрабатывается. Можно закрыть страницу и вернуться позже — статус сохранится.",
        autoConfirmMs: ctx.config.mockAutoConfirmMs,
      });
    }),
  );

  app.post(
    "/api/mock/topups/:topupId/succeed",
    asyncHandler(async (req, res) => {
      ensureMock(ctx);
      const customerId = customerIdFrom(ctx, req);
      const topup = ctx.wallet.getTopup(customerId, routeParam(req, "topupId"));
      clearMockTimer(ctx, topup.id);
      const eventId = String(req.body?.eventId ?? `mock_evt_success_${topup.id}`);
      const result = await ctx.writes.run(() =>
        ctx.wallet.confirmTopupSuccess({
          topupId: topup.id,
          eventId,
          providerPaymentId: topup.providerPaymentId,
        }),
      );
      res.json({
        ...result,
        message: result.credited
          ? "Оператор подтвердил платёж, кошелёк пополнен."
          : "Подтверждение уже было учтено ранее. Повторно баланс не менялся.",
      });
    }),
  );

  app.post(
    "/api/mock/topups/:topupId/fail",
    asyncHandler(async (req, res) => {
      ensureMock(ctx);
      const customerId = customerIdFrom(ctx, req);
      const topup = ctx.wallet.getTopup(customerId, routeParam(req, "topupId"));
      clearMockTimer(ctx, topup.id);
      const eventId = String(req.body?.eventId ?? `mock_evt_fail_${topup.id}`);
      const result = await ctx.writes.run(() =>
        ctx.wallet.confirmTopupFailure({
          topupId: topup.id,
          eventId,
          reason: String(req.body?.reason ?? "Банк отклонил платёж"),
        }),
      );
      res.json({
        ...result,
        message:
          result.topup.status === "failed"
            ? "Платёж отклонён. Баланс не изменился."
            : "Пополнение уже было в конечном статусе, отказ не применился.",
      });
    }),
  );

  app.post(
    "/api/mock/topups/:topupId/resend",
    asyncHandler(async (req, res) => {
      ensureMock(ctx);
      const customerId = customerIdFrom(ctx, req);
      const topup = ctx.wallet.getTopup(customerId, routeParam(req, "topupId"));
      if (topup.status !== "succeeded") {
        throw new AppError(409, "topup_not_succeeded", "Повторно слать подтверждение можно после успеха");
      }
      const eventId = String(req.body?.eventId ?? `mock_evt_success_${topup.id}`);
      const result = await ctx.writes.run(() =>
        ctx.wallet.confirmTopupSuccess({
          topupId: topup.id,
          eventId,
          providerPaymentId: topup.providerPaymentId,
        }),
      );
      res.json({
        ...result,
        message: "Оператор повторно прислал подтверждение того же платежа. На балансе одно пополнение.",
        wallet: ctx.wallet.snapshot(topup.customerId),
      });
    }),
  );

  app.post(
    "/api/demo/reset",
    asyncHandler((_req, res) => {
      for (const timer of ctx.mockTimers.values()) clearTimeout(timer);
      ctx.mockTimers.clear();
      resetDemo(ctx.db);
      res.json({ ok: true, message: "Демо-данные сброшены." });
    }),
  );

  app.post(
    "/api/demo/credit",
    asyncHandler((req, res) => {
      const customerId = customerIdFrom(ctx, req);
      const amountCents = Number(req.body?.amountCents ?? 10000);
      if (!Number.isInteger(amountCents) || amountCents <= 0) {
        throw new AppError(400, "invalid_amount", "amountCents должен быть положительным целым");
      }
      ctx.wallet.creditDirect(customerId, amountCents, "demo");
      res.json({ wallet: ctx.wallet.snapshot(customerId) });
    }),
  );

  app.post(
    "/api/demo/concurrent-pay",
    asyncHandler(async (req, res) => {
      const customerId = customerIdFrom(ctx, req);
      resetDemo(ctx.db);
      const first = ctx.wallet.createOrder(customerId, "prod_license_a");
      const second = ctx.wallet.createOrder(customerId, "prod_license_b");
      ctx.wallet.creditDirect(customerId, 10000, "race-setup");

      const [a, b] = await Promise.all([
        runWalletProcess(ctx.config.dbPath, customerId, first.id, "pay"),
        runWalletProcess(ctx.config.dbPath, customerId, second.id, "pay"),
      ]);

      const wallet = ctx.wallet.snapshot(customerId);
      const successes = [a, b].filter((item) => item.ok);
      const failures = [a, b].filter((item) => !item.ok);
      res.json({
        scenario: "concurrent-pay",
        results: {
          firstOrder: { orderId: first.id, ...a },
          secondOrder: { orderId: second.id, ...b },
        },
        wallet,
        passed:
          successes.length === 1 &&
          failures.length === 1 &&
          failures[0]?.code === "insufficient_funds" &&
          wallet.balanceCents === 2000 &&
          wallet.ledger.filter((entry) => entry.type === "order_payment").length === 1,
        explanation:
          "При балансе $100 два параллельных списания по $80: одно проходит, второе получает отказ. Остаток $20, в истории одно списание.",
      });
    }),
  );

  const clientDir = path.resolve("client/dist");
  if (ctx.config.serveClient && fs.existsSync(clientDir)) {
    app.use(express.static(clientDir));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api/")) return next();
      res.sendFile(path.join(clientDir, "index.html"));
    });
  }

  app.use(errorMiddleware);
  return app;
}

function customerIdFrom(ctx: AppContext, req: express.Request): string {
  return ctx.wallet.getCustomerByToken(bearerTokenFrom(req)).id;
}

async function handleMoneyMutation(
  ctx: AppContext,
  req: express.Request,
  res: express.Response,
  run: () => { status: number; body: unknown },
): Promise<void> {
  const customerId = customerIdFrom(ctx, req);
  const key = readIdempotencyKey(req);
  if (key) {
    const cached = loadIdempotentResponse(ctx.db, customerId, key);
    if (cached) {
      res.status(cached.status).json(cached.body);
      return;
    }
  }

  try {
    const result = await ctx.writes.run(() => run());
    if (key) {
      saveIdempotentResponse(ctx.db, {
        customerId,
        key,
        method: req.method,
        path: req.path,
        status: result.status,
        body: result.body,
      });
    }
    res.status(result.status).json(result.body);
  } catch (error) {
    if (key && error instanceof AppError) {
      const body = {
        error: { code: error.code, message: error.message, details: error.details ?? null },
      };
      saveIdempotentResponse(ctx.db, {
        customerId,
        key,
        method: req.method,
        path: req.path,
        status: error.status,
        body,
      });
    }
    throw error;
  }
}

function ensureMock(ctx: AppContext): void {
  if (ctx.gateway.name !== "mock") {
    throw new AppError(404, "mock_disabled", "Mock-платежи доступны только при PAYMENT_PROVIDER=mock");
  }
}

function describeTopup(status: string, reason: string | null): string {
  if (status === "pending") return "Пополнение создано, оплата ещё не начата.";
  if (status === "processing") return "Платёж обрабатывается. Баланс пока не изменён.";
  if (status === "succeeded") return "Платёж подтверждён, сумма зачислена на кошелёк.";
  if (status === "failed") return reason ? `Платёж не прошёл: ${reason}` : "Платёж не прошёл.";
  return "Статус пополнения обновлён.";
}

function scheduleMockConfirm(ctx: AppContext, topupId: string): void {
  if (ctx.config.mockAutoConfirmMs <= 0) return;
  clearMockTimer(ctx, topupId);
  const timer = setTimeout(() => {
    ctx.mockTimers.delete(topupId);
    try {
      const topup = ctx.wallet.getTopupById(topupId);
      if (topup.status === "processing") {
        void ctx.writes.run(() =>
          ctx.wallet.confirmTopupSuccess({
            topupId,
            eventId: `mock_evt_success_${topupId}`,
            providerPaymentId: topup.providerPaymentId,
          }),
        );
      }
    } catch (error) {
      console.error("mock auto-confirm failed", error);
    }
  }, ctx.config.mockAutoConfirmMs);
  ctx.mockTimers.set(topupId, timer);
}

function clearMockTimer(ctx: AppContext, topupId: string): void {
  const timer = ctx.mockTimers.get(topupId);
  if (timer) {
    clearTimeout(timer);
    ctx.mockTimers.delete(topupId);
  }
}

