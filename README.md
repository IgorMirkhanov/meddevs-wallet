# Кошелёк цифровых товаров

Сервис кошелька: пополнение через Stripe (или совместимый mock), оплата заказов с баланса, отмена до выдачи товара и возврат в кошелёк. Один покупатель может продолжить работу с другого устройства по тому же `customer id`.

Репозиторий: https://github.com/IgorMirkhanov/meddevs-wallet

После клонирования достаточно команд ниже. История работы с агентом лежит в [`docs/ai-history/`](./docs/ai-history/).

## Запуск на тестовых данных

Нужен Node.js 20+.

```bash
npm install
npm test
npm run dev
```

- UI: http://localhost:5173
- API: http://localhost:3000

Если в `.env` заданы тестовые ключи Stripe, сервис поднимается в режиме Stripe Checkout. Без ключей остаётся mock. Ключи в репозиторий не входят: скопируйте `.env.example` в `.env`.

Демо-доступ:

- `alice` / `alice-demo-token`
- `bob` / `bob-demo-token`

API принимает только `Authorization: Bearer <token>`. Один и тот же токен открывает кошелёк на телефоне и компьютере.

Основной сценарий:

1. Откройте http://localhost:5173 и войдите как `alice`.
2. Пополните кошелёк на `$100` и нажмите «Оплатить».
3. Можно закрыть страницу оплаты и открыть «Пополнения → Статус» позже.
4. После зачисления создайте заказ и оплатите его с кошелька.
5. Пока товар не выдан, заказ можно отменить — сумма вернётся в кошелёк.

Сборка и один процесс:

```bash
npm run build
npm start
```

Тогда UI и API доступны на http://localhost:3000.

Сброс базы:

```bash
npm run seed
```

## Stripe test

Скопируйте `.env.example` в `.env` и задайте свои тестовые ключи:

```
PAYMENT_PROVIDER=stripe
STRIPE_SECRET_KEY=sk_test_...
STRIPE_PUBLISHABLE_KEY=pk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
PUBLIC_URL=http://localhost:5173
```

Локально вебхуки:

```bash
stripe listen --forward-to localhost:3000/api/webhooks/stripe
```

Если `stripe listen` не запущен, страница статуса сама сверяет Checkout Session в Stripe и зачисляет оплату после `paid`. Success URL сам по себе баланс не меняет.

Тестовая карта Stripe: `4242 4242 4242 4242`, любой будущий срок, любой CVC.

## Проверки

`npm test` поднимает сервис на временной SQLite и прогоняет сценарии из ТЗ.

Отдельная проверка на реалистичный сбой: при балансе `$100` два **разных процесса** одновременно оплачивают заказы по `$80`. Без транзакции и повторной проверки остатка оба списания могли бы пройти, баланс ушёл бы в минус или «потерялся». Тест требует ровно один успех, один `insufficient_funds`, остаток `$20` и одно списание в журнале.

## Если сценарий сломался

1. `GET /api/health` — жив ли процесс и какой провайдер.
2. `GET /api/wallet` с заголовком `Authorization: Bearer alice-demo-token` — остаток, заказы, пополнения, журнал.
3. Сверить `wallets.balance_cents` с последней строкой `ledger.balance_after_cents`.
4. Для пополнения смотреть `topups.status` и таблицу `webhook_events`: повтор вебхука не должен добавлять вторую строку `ledger` с `type=topup`.

Подробности решений — в [DECISIONS.md](./DECISIONS.md). История агента — в [docs/ai-history/README.md](./docs/ai-history/README.md).

## Материалы для сдачи

- Репозиторий: https://github.com/IgorMirkhanov/meddevs-wallet
- Запуск на тестовых данных: этот README, без ключей поднимается mock
- Решения, проверки и ограничения: [DECISIONS.md](./DECISIONS.md)
- Полная история работы с агентом: [docs/ai-history/](./docs/ai-history/)
