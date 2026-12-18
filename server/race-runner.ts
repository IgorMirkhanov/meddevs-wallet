import { spawn } from "node:child_process";
import path from "node:path";

export interface PayProcessResult {
  ok: boolean;
  code?: string;
  message?: string;
  result?: unknown;
}

export function runWalletProcess(
  dbPath: string,
  customerId: string,
  orderId: string,
  action: "pay" | "cancel" = "pay",
): Promise<PayProcessResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [path.resolve("node_modules/tsx/dist/cli.mjs"), path.resolve("tests/pay-once.ts")],
      {
        env: {
          ...process.env,
          WALLET_DB: dbPath,
          CUSTOMER_ID: customerId,
          ORDER_ID: orderId,
          ACTION: action,
        },
        cwd: process.cwd(),
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`worker exited ${code}: ${stderr || stdout}`));
        return;
      }
      resolve(JSON.parse(stdout) as PayProcessResult);
    });
  });
}
