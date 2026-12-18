import fs from "node:fs";
import path from "node:path";
import type { PaymentProviderName } from "./types.js";

function loadDotEnv(): void {
  const envPath = path.resolve(".env");
  if (!fs.existsSync(envPath)) return;
  const text = fs.readFileSync(envPath, "utf8");
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

export interface AppConfig {
  port: number;
  dbPath: string;
  provider: PaymentProviderName;
  publicUrl: string;
  stripeSecretKey: string;
  stripeWebhookSecret: string;
  stripePublishableKey: string;
  mockAutoConfirmMs: number;
  serveClient: boolean;
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  loadDotEnv();
  const stripeSecretKey = overrides.stripeSecretKey ?? process.env.STRIPE_SECRET_KEY ?? "";
  const requested = (overrides.provider ?? process.env.PAYMENT_PROVIDER ?? "").toLowerCase();
  let provider: PaymentProviderName = "mock";
  if (requested === "stripe" || requested === "mock") {
    provider = requested;
  } else if (stripeSecretKey) {
    provider = "stripe";
  }

  if (provider === "stripe" && !stripeSecretKey) {
    throw new Error("PAYMENT_PROVIDER=stripe, но STRIPE_SECRET_KEY не задан");
  }

  const port = overrides.port ?? Number(process.env.PORT ?? 3000);
  const serveClient = overrides.serveClient ?? process.env.NODE_ENV === "production";
  const defaultPublicUrl = serveClient ? `http://localhost:${port}` : "http://localhost:5173";

  return {
    port,
    dbPath: overrides.dbPath ?? process.env.WALLET_DB ?? path.resolve("data/wallet.db"),
    provider,
    publicUrl: overrides.publicUrl ?? process.env.PUBLIC_URL ?? defaultPublicUrl,
    stripeSecretKey,
    stripeWebhookSecret: overrides.stripeWebhookSecret ?? process.env.STRIPE_WEBHOOK_SECRET ?? "",
    stripePublishableKey: overrides.stripePublishableKey ?? process.env.STRIPE_PUBLISHABLE_KEY ?? "",
    mockAutoConfirmMs:
      overrides.mockAutoConfirmMs ?? Number(process.env.MOCK_AUTO_CONFIRM_MS ?? 8000),
    serveClient,
  };
}
