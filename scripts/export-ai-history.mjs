import fs from "node:fs";
import path from "node:path";

const src =
  process.argv[2] ??
  "C:/Users/Igorm/.cursor/projects/d-Wallet/agent-transcripts/1e3714f7-5b0c-42bc-9015-adf26d0cac54/1e3714f7-5b0c-42bc-9015-adf26d0cac54.jsonl";
const dst = path.resolve("docs/ai-history/session-1-wallet-implementation.jsonl");

fs.mkdirSync(path.dirname(dst), { recursive: true });
let text = fs.readFileSync(src, "utf8");
const before = text;
text = text
  .replace(/sk_live_[A-Za-z0-9]+/g, "sk_live_[REDACTED]")
  .replace(/sk_test_[A-Za-z0-9]+/g, "sk_test_[REDACTED]")
  .replace(/pk_test_[A-Za-z0-9]+/g, "pk_test_[REDACTED]")
  .replace(/pk_live_[A-Za-z0-9]+/g, "pk_live_[REDACTED]")
  .replace(/whsec_[A-Za-z0-9]+/g, "whsec_[REDACTED]")
  .replace(/rk_live_[A-Za-z0-9]+/g, "rk_live_[REDACTED]")
  .replace(/rk_test_[A-Za-z0-9]+/g, "rk_test_[REDACTED]")
  .replace(/51UnyAnEafxMTbmPc[A-Za-z0-9]*/g, "[STRIPE_ACCOUNT_REDACTED]");
fs.writeFileSync(dst, text);
const lines = text.trim() ? text.trim().split(/\n/).length : 0;
console.log(JSON.stringify({ dst, lines, bytes: Buffer.byteLength(text), redacted: before !== text }));
