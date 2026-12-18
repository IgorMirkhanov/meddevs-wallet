import path from "node:path";
import { openDatabase } from "./db.js";
import { resetDemo } from "./seed.js";

const dbPath = process.env.WALLET_DB ?? path.resolve("data/wallet.db");
const db = openDatabase(dbPath);
resetDemo(db);
db.close();
console.log(`База сброшена и заполнена тестовыми данными: ${dbPath}`);
