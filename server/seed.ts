import type { SqliteDb } from "./db.js";

export const DEMO_CUSTOMERS = [
  { id: "alice", name: "Алиса", token: "alice-demo-token" },
  { id: "bob", name: "Боб", token: "bob-demo-token" },
] as const;

export const DEMO_PRODUCTS = [
  {
    id: "prod_guide",
    title: "Гайд по архитектуре API",
    description: "PDF и чеклист для проектирования HTTP API.",
    priceCents: 2000,
  },
  {
    id: "prod_course",
    title: "Курс: платежи без сюрпризов",
    description: "Видеокурс про идемпотентность и сверку.",
    priceCents: 5000,
  },
  {
    id: "prod_license_a",
    title: "Лицензия IDE — тариф A",
    description: "Годовая лицензия цифрового инструмента.",
    priceCents: 8000,
  },
  {
    id: "prod_license_b",
    title: "Лицензия IDE — тариф B",
    description: "Вторая лицензия для проверки гонки списаний.",
    priceCents: 8000,
  },
  {
    id: "prod_pack",
    title: "Набор шаблонов",
    description: "Пакет цифровых шаблонов для команды.",
    priceCents: 3500,
  },
] as const;

export function seedIfEmpty(db: SqliteDb): void {
  const count = db.prepare("SELECT COUNT(*) AS n FROM customers").get() as { n: number };
  if (count.n > 0) return;
  seed(db);
}

export function seed(db: SqliteDb): void {
  const insertCustomer = db.prepare("INSERT OR IGNORE INTO customers (id, name, token) VALUES (?, ?, ?)");
  const insertWallet = db.prepare(
    "INSERT OR IGNORE INTO wallets (customer_id, balance_cents) VALUES (?, 0)",
  );
  const insertProduct = db.prepare(
    "INSERT OR IGNORE INTO products (id, title, description, price_cents) VALUES (?, ?, ?, ?)",
  );

  const tx = db.transaction(() => {
    for (const customer of DEMO_CUSTOMERS) {
      insertCustomer.run(customer.id, customer.name, customer.token);
      insertWallet.run(customer.id);
    }
    for (const product of DEMO_PRODUCTS) {
      insertProduct.run(product.id, product.title, product.description, product.priceCents);
    }
  });
  tx();
}

export function resetDemo(db: SqliteDb): void {
  const tx = db.transaction(() => {
    db.exec(`
      DELETE FROM idempotency_keys;
      DELETE FROM webhook_events;
      DELETE FROM ledger;
      DELETE FROM topups;
      DELETE FROM orders;
      DELETE FROM wallets;
      DELETE FROM products;
      DELETE FROM customers;
    `);
    seed(db);
  });
  tx();
}
