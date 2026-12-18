import { openDatabase } from "../server/db.js";
import { WalletService } from "../server/wallet.js";
import { AppError } from "../server/types.js";

const dbPath = process.env.WALLET_DB;
const customerId = process.env.CUSTOMER_ID ?? "alice";
const orderId = process.env.ORDER_ID;
const action = process.env.ACTION ?? "pay";

if (!dbPath || !orderId) {
  console.error("WALLET_DB and ORDER_ID required");
  process.exit(2);
}

const db = openDatabase(dbPath);
const wallet = new WalletService(db);

try {
  const result =
    action === "cancel" ? wallet.cancelOrder(customerId, orderId) : wallet.payOrder(customerId, orderId);
  process.stdout.write(JSON.stringify({ ok: true, result }));
} catch (error) {
  if (error instanceof AppError) {
    process.stdout.write(JSON.stringify({ ok: false, code: error.code, message: error.message }));
  } else {
    console.error(error);
    process.exit(1);
  }
} finally {
  db.close();
}
