import type { SqliteDb } from "./db.js";
import { nowIso } from "./db.js";

export interface StoredResponse {
  status: number;
  body: unknown;
}

export function loadIdempotentResponse(
  db: SqliteDb,
  customerId: string,
  key: string,
): StoredResponse | null {
  const row = db
    .prepare(
      "SELECT response_status, response_body FROM idempotency_keys WHERE customer_id = ? AND key = ?",
    )
    .get(customerId, key) as { response_status: number; response_body: string } | undefined;
  if (!row) return null;
  return { status: row.response_status, body: JSON.parse(row.response_body) };
}

export function saveIdempotentResponse(
  db: SqliteDb,
  params: {
    customerId: string;
    key: string;
    method: string;
    path: string;
    status: number;
    body: unknown;
  },
): void {
  db.prepare(
    `INSERT OR IGNORE INTO idempotency_keys
     (key, customer_id, method, path, response_status, response_body, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    params.key,
    params.customerId,
    params.method,
    params.path,
    params.status,
    JSON.stringify(params.body),
    nowIso(),
  );
}
