import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "./config.js";
import { openDatabase } from "./db.js";
import { createApp, createContext } from "./app.js";

const clientBuilt = fs.existsSync(path.resolve("client/dist/index.html"));
const config = loadConfig({
  serveClient:
    process.env.SERVE_CLIENT === "1" || process.env.NODE_ENV === "production" || clientBuilt,
});
const db = openDatabase(config.dbPath);
const ctx = createContext(db, config);
const app = createApp(ctx);

app.listen(config.port, () => {
  console.log(`Wallet API: http://localhost:${config.port}`);
  console.log(`Провайдер оплаты: ${config.provider}`);
  console.log(`База: ${config.dbPath}`);
  if (!config.serveClient) {
    console.log("UI в режиме разработки: http://localhost:5173");
  }
});
