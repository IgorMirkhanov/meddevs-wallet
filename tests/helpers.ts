import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createServer, type Server } from "node:http";
import { createApp, createContext, type AppContext } from "../server/app.js";
import { loadConfig } from "../server/config.js";
import { openDatabase, type SqliteDb } from "../server/db.js";
import { resetDemo } from "../server/seed.js";

export interface TestWorld {
  dbPath: string;
  db: SqliteDb;
  ctx: AppContext;
  server: Server;
  baseUrl: string;
  close: () => Promise<void>;
}

export async function startWorld(): Promise<TestWorld> {
  const dbPath = path.join(os.tmpdir(), `wallet-test-${Date.now()}-${Math.random().toString(16).slice(2)}.db`);
  const db = openDatabase(dbPath);
  resetDemo(db);
  const config = loadConfig({
    dbPath,
    provider: "mock",
    publicUrl: "http://localhost:5173",
    mockAutoConfirmMs: 0,
    serveClient: false,
    port: 0,
  });
  const ctx = createContext(db, config);
  const app = createApp(ctx);
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    dbPath,
    db,
    ctx,
    server,
    baseUrl,
    close: async () => {
      for (const timer of ctx.mockTimers.values()) clearTimeout(timer);
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
      db.close();
      for (const suffix of ["", "-wal", "-shm"]) {
        const file = dbPath + suffix;
        if (fs.existsSync(file)) fs.unlinkSync(file);
      }
    },
  };
}

export async function api(
  world: TestWorld,
  pathname: string,
  init: RequestInit & { customerId?: string } = {},
) {
  const headers = new Headers(init.headers);
  const customerId = init.customerId ?? "alice";
  headers.set("Authorization", `Bearer ${customerId}-demo-token`);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(`${world.baseUrl}${pathname}`, { ...init, headers });
  const body = await response.json();
  return { status: response.status, body };
}
