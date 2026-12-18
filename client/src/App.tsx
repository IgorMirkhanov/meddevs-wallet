import { useEffect, useMemo, useState } from "react";
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  api,
  ApiError,
  clearSession,
  getCustomerId,
  getToken,
  setSession,
  statusLabel,
  usd,
  type Customer,
  type Product,
  type WalletSnapshot,
} from "./api";

type Tab = "shop" | "orders" | "topups" | "history" | "scenarios";

export function App() {
  const [authed, setAuthed] = useState(Boolean(getToken() && getCustomerId()));
  if (!authed) {
    return <LoginScreen onLogin={() => setAuthed(true)} />;
  }
  return (
    <Routes>
      <Route path="/" element={<WalletHome onLogout={() => { clearSession(); setAuthed(false); }} />} />
      <Route path="/topups/:topupId" element={<TopupStatusPage />} />
      <Route path="/pay/mock/:topupId" element={<MockPayPage />} />
    </Routes>
  );
}

function LoginScreen({ onLogin }: { onLogin: () => void }) {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerId, setCustomerId] = useState("alice");
  const [token, setToken] = useState("alice-demo-token");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.customers().then((data) => setCustomers(data.customers)).catch((err) => setError(err.message));
  }, []);

  return (
    <div className="shell">
      <div className="card" style={{ maxWidth: 460, margin: "48px auto" }}>
        <h3>Вход в кошелёк</h3>
        <p className="hint">Один и тот же id и токен открывают кошелёк на телефоне и компьютере.</p>
        {error && <div className="banner err">{error}</div>}
        <div className="form">
          <select
            value={customerId}
            onChange={(event) => {
              setCustomerId(event.target.value);
              setToken(`${event.target.value}-demo-token`);
            }}
          >
            {customers.map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.name} ({customer.id})
              </option>
            ))}
          </select>
          <input value={token} onChange={(event) => setToken(event.target.value)} placeholder="Токен" />
          <button
            className="btn primary"
            onClick={async () => {
              try {
                const result = await api.login(customerId, token);
                setSession(result.customer.id, result.token);
                onLogin();
              } catch (err) {
                setError(err instanceof Error ? err.message : "Не удалось войти");
              }
            }}
          >
            Войти
          </button>
        </div>
        <p className="hint">Демо: alice / alice-demo-token, bob / bob-demo-token.</p>
      </div>
    </div>
  );
}

function WalletHome({ onLogout }: { onLogout: () => void }) {
  const [tab, setTab] = useState<Tab>("shop");
  const [wallet, setWallet] = useState<WalletSnapshot | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [provider, setProvider] = useState("mock");
  const customerId = getCustomerId();
  const [amount, setAmount] = useState("100");
  const [notice, setNotice] = useState<{ kind: "ok" | "err" | "warn"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  async function refresh() {
    const [w, p, c, h] = await Promise.all([api.wallet(), api.products(), api.customers(), api.health()]);
    setWallet(w);
    setProducts(p.products);
    setCustomers(c.customers);
    setProvider(h.provider);
  }

  useEffect(() => {
    refresh().catch((error) => {
      if (error instanceof ApiError && error.status === 401) {
        onLogout();
        return;
      }
      setNotice({ kind: "err", text: error.message });
    });
  }, [customerId]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      const text = error instanceof ApiError ? error.message : "Не удалось выполнить действие";
      setNotice({ kind: "err", text });
      await refresh().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  const pendingTopups = useMemo(
    () => wallet?.topups.filter((item) => item.status === "pending" || item.status === "processing") ?? [],
    [wallet],
  );

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          Кошелёк
          <span>Цифровые товары · один покупатель с телефона и компьютера</span>
        </div>
        <div className="identity">
          <label>Покупатель: скопируйте id и токен на другое устройство</label>
          <div className="row">
            <strong>
              {customers.find((customer) => customer.id === customerId)?.name ?? customerId} ({customerId})
            </strong>
            <button className="btn" onClick={() => navigator.clipboard.writeText(`${customerId} ${getToken()}`)}>
              Копировать доступ
            </button>
            <button className="btn" onClick={onLogout}>
              Выйти
            </button>
          </div>
          <p className="hint">Провайдер оплаты: {provider === "stripe" ? "Stripe test" : "mock-заглушка"}</p>
        </div>
      </header>

      {wallet && (
        <section className="balance">
          <div className="label">Текущий остаток</div>
          <div className="amount">{usd(wallet.balanceCents)}</div>
          <div className="meta">
            {wallet.customer.name} · заказов {wallet.orders.length} · операций {wallet.ledger.length}
            {pendingTopups.length > 0 ? ` · незавершённых пополнений: ${pendingTopups.length}` : ""}
          </div>
        </section>
      )}

      {notice && <div className={`banner ${notice.kind}`}>{notice.text}</div>}

      <div className="tabs">
        {(
          [
            ["shop", "Витрина"],
            ["orders", "Заказы"],
            ["topups", "Пополнения"],
            ["history", "История"],
            ["scenarios", "Сценарии ТЗ"],
          ] as const
        ).map(([id, label]) => (
          <button key={id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>

      {tab === "shop" && (
        <>
          <div className="card">
            <h3>Пополнить кошелёк</h3>
            <p className="hint">Сумма в долларах. После создания платежа можно закрыть страницу и вернуться позже.</p>
            <div className="form">
              <input value={amount} onChange={(event) => setAmount(event.target.value)} />
              <button
                className="btn primary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const created = await api.createTopup(amount);
                    setNotice({ kind: "ok", text: created.message });
                    window.location.href = created.checkoutUrl;
                  })
                }
              >
                Перейти к оплате
              </button>
            </div>
          </div>
          <div className="grid" style={{ marginTop: 12 }}>
            {products.map((product) => (
              <article className="card" key={product.id}>
                <h3>{product.title}</h3>
                <p className="hint">{product.description}</p>
                <div className="price">{usd(product.priceCents)}</div>
                <button
                  className="btn primary"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const created = await api.createOrder(product.id);
                      setWallet(created.wallet);
                      setTab("orders");
                      setNotice({ kind: "ok", text: `Заказ ${created.order.id} создан и ждёт оплаты.` });
                    })
                  }
                >
                  Создать заказ
                </button>
              </article>
            ))}
          </div>
        </>
      )}

      {tab === "orders" && wallet && (
        <div className="list">
          {wallet.orders.length === 0 && <p className="hint">Заказов пока нет.</p>}
          {wallet.orders.map((order) => (
            <div className="item" key={order.id}>
              <div>
                <div className="title">{order.title}</div>
                <div className="hint">
                  {order.id} · {usd(order.amountCents)}
                </div>
                <span className={`badge ${order.status}`}>{statusLabel(order.status)}</span>
              </div>
              <div className="row">
                {order.status === "pending" && (
                  <button
                    className="btn primary"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        const result = await api.pay(order.id);
                        setWallet(result.wallet);
                        setNotice({ kind: "ok", text: result.message });
                      })
                    }
                  >
                    Оплатить
                  </button>
                )}
                {order.status === "paid" && (
                  <>
                    <button
                      className="btn danger"
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          const result = await api.cancel(order.id);
                          setWallet(result.wallet);
                          setNotice({ kind: "ok", text: result.message });
                        })
                      }
                    >
                      Отменить
                    </button>
                    <button
                      className="btn"
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          const result = await api.fulfill(order.id);
                          setWallet(result.wallet);
                          setNotice({ kind: "warn", text: result.message });
                        })
                      }
                    >
                      Выдать товар
                    </button>
                  </>
                )}
                {order.status === "cancelled" && (
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        const result = await api.cancel(order.id);
                        setWallet(result.wallet);
                        setNotice({ kind: "ok", text: result.message });
                      })
                    }
                  >
                    Повторить отмену
                  </button>
                )}
                {order.status === "paid" && (
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        const result = await api.pay(order.id);
                        setWallet(result.wallet);
                        setNotice({ kind: "ok", text: result.message });
                      })
                    }
                  >
                    Повторить оплату
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === "topups" && wallet && (
        <div className="list">
          {wallet.topups.length === 0 && <p className="hint">Пополнений пока нет.</p>}
          {wallet.topups.map((topup) => (
            <div className="item" key={topup.id}>
              <div>
                <div className="title">{usd(topup.amountCents)}</div>
                <div className="hint">{topup.id}</div>
                <span className={`badge ${topup.status}`}>{statusLabel(topup.status)}</span>
                {topup.failureReason && <p className="hint">{topup.failureReason}</p>}
              </div>
              <div className="row">
                <Link className="btn" to={`/topups/${topup.id}`}>
                  Статус
                </Link>
                {topup.checkoutUrl && (topup.status === "pending" || topup.status === "processing") && (
                  <a className="btn primary" href={topup.checkoutUrl}>
                    Продолжить оплату
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === "history" && wallet && (
        <div className="list">
          {wallet.ledger.length === 0 && <p className="hint">История пуста.</p>}
          {wallet.ledger.map((entry) => (
            <div className="item" key={entry.id}>
              <div>
                <div className="title">{statusLabel(entry.type)}</div>
                <div className="hint">
                  {entry.refId} · остаток после операции {usd(entry.balanceAfterCents)}
                </div>
              </div>
              <strong>{usd(entry.amountCents)}</strong>
            </div>
          ))}
        </div>
      )}

      {tab === "scenarios" && (
        <Scenarios
          busy={busy}
          provider={provider}
          onNotice={setNotice}
          onWallet={setWallet}
          run={run}
          refresh={refresh}
          navigate={navigate}
        />
      )}
    </div>
  );
}

function Scenarios(props: {
  busy: boolean;
  provider: string;
  onNotice: (notice: { kind: "ok" | "err" | "warn"; text: string } | null) => void;
  onWallet: (wallet: WalletSnapshot) => void;
  run: (action: () => Promise<void>) => Promise<void>;
  refresh: () => Promise<void>;
  navigate: ReturnType<typeof useNavigate>;
}) {
  return (
    <div>
      <article className="card scenario">
        <h3>1. Полный цикл</h3>
        <p className="hint">Пополните кошелёк, подтвердите платёж, купите товар и проверьте остаток с историей.</p>
      </article>
      <article className="card scenario">
        <h3>2. Два заказа по $80 при балансе $100</h3>
        <p className="hint">
          Два отдельных процесса одновременно оплачивают заказы по $80 при балансе $100. Первый проходит, второй
          получает отказ. Проверка сбрасывает демо-данные.
        </p>
        <button
          className="btn primary"
          disabled={props.busy}
          onClick={() =>
            props.run(async () => {
              await api.reset();
              const result = await api.concurrentPay();
              props.onWallet(result.wallet);
              props.onNotice({
                kind: result.passed ? "ok" : "err",
                text: result.passed ? result.explanation : "Проверка гонки не прошла",
              });
            })
          }
        >
          Запустить проверку
        </button>
      </article>
      <article className="card scenario">
        <h3>3. Закрыли страницу пополнения</h3>
        <p className="hint">
          Создайте пополнение, на странице оплаты нажмите «Оплатить», закройте вкладку и откройте статус позже.
          {props.provider === "mock"
            ? " В mock успех придёт автоматически через несколько секунд, либо можно сымитировать отказ."
            : " В Stripe статус подтянется со страницы пополнения: processing, succeeded или failed."}
        </p>
      </article>
      <article className="card scenario">
        <h3>4. Повтор оплаты и отмены</h3>
        <p className="hint">
          На вкладке «Заказы» после оплаты нажмите «Повторить оплату» — второго списания не будет. После отмены
          «Повторить отмену» не вернёт деньги дважды. Тот же id и токен можно открыть на другом устройстве.
        </p>
      </article>
      <article className="card scenario">
        <h3>Сброс демо</h3>
        <button
          className="btn"
          disabled={props.busy}
          onClick={() =>
            props.run(async () => {
              await api.reset();
              await props.refresh();
              props.onNotice({ kind: "warn", text: "Демо-данные сброшены." });
            })
          }
        >
          Сбросить
        </button>
      </article>
    </div>
  );
}

function TopupStatusPage() {
  const { topupId } = useParams();
  const [search] = useSearchParams();
  const [hint, setHint] = useState("Загружаем статус…");
  const [status, setStatus] = useState("");
  const [balance, setBalance] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [provider, setProvider] = useState("mock");

  useEffect(() => {
    let timer: number | undefined;
    let stopped = false;

    async function load() {
      try {
        const [data, health] = await Promise.all([api.topup(topupId!), api.health()]);
        if (stopped) return;
        setProvider(health.provider);
        setHint(data.customerHint);
        setStatus(data.topup.status);
        setBalance(data.wallet.balanceCents);
        if (data.topup.status === "pending" || data.topup.status === "processing") {
          timer = window.setTimeout(load, 1000);
        }
      } catch (err) {
        if (!stopped) setError(err instanceof Error ? err.message : "Ошибка");
      }
    }

    load();
    return () => {
      stopped = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [topupId]);

  return (
    <div className="shell">
      <p>
        <Link to="/">← К кошельку</Link>
      </p>
      <div className="card">
        <h3>Состояние пополнения</h3>
        <p className="hint">{topupId}</p>
        {search.get("canceled") && <div className="banner warn">Вы вернулись со страницы оплаты. Статус ниже.</div>}
        {error && <div className="banner err">{error}</div>}
        <p>
          Статус: <span className={`badge ${status}`}>{statusLabel(status || "pending")}</span>
        </p>
        <p>{hint}</p>
        {balance !== null && <p>Текущий остаток: {usd(balance)}</p>}
        {provider === "mock" && (status === "processing" || status === "pending") && (
          <MockOperatorControls topupId={topupId!} />
        )}
        {provider === "mock" && status === "succeeded" && <ResendButton topupId={topupId!} />}
      </div>
    </div>
  );
}

function MockOperatorControls({ topupId }: { topupId: string }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <div className="row" style={{ marginTop: 12 }}>
      <button
        className="btn primary"
        onClick={async () => {
          const result = await api.mockSucceed(topupId);
          setText(result.message);
        }}
      >
        Оператор: подтвердить
      </button>
      <button
        className="btn danger"
        onClick={async () => {
          const result = await api.mockFail(topupId);
          setText(result.message);
        }}
      >
        Оператор: отказ
      </button>
      {text && <p className="hint">{text}</p>}
    </div>
  );
}

function ResendButton({ topupId }: { topupId: string }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <div style={{ marginTop: 12 }}>
      <button
        className="btn"
        onClick={async () => {
          const result = await api.mockResend(topupId);
          setText(`${result.message} Остаток ${usd(result.wallet.balanceCents)}.`);
        }}
      >
        Повторно прислать подтверждение
      </button>
      {text && <p className="hint">{text}</p>}
    </div>
  );
}

function MockPayPage() {
  const { topupId } = useParams();
  const navigate = useNavigate();
  const [message, setMessage] = useState("Можно оплатить или закрыть страницу — платёж живёт на сервере.");
  const [status, setStatus] = useState("pending");

  useEffect(() => {
    api.topup(topupId!).then((data) => {
      setStatus(data.topup.status);
      setMessage(data.customerHint);
    });
  }, [topupId]);

  return (
    <div className="shell">
      <div className="card">
        <h3>Mock-оплата Stripe</h3>
        <p className="hint">Заглушка тестового эквайринга. Карта не нужна.</p>
        <p>
          Пополнение {topupId}: <span className={`badge ${status}`}>{statusLabel(status)}</span>
        </p>
        <p>{message}</p>
        <div className="row">
          <button
            className="btn primary"
            onClick={async () => {
              const started = await api.mockStart(topupId!);
              setStatus(started.topup.status);
              setMessage(started.message);
            }}
          >
            Оплатить
          </button>
          <button className="btn" onClick={() => navigate(`/topups/${topupId}`)}>
            Вернуться к статусу
          </button>
          <Link className="btn ghost" to="/">
            Закрыть и уйти в кошелёк
          </Link>
        </div>
        <p className="hint" style={{ marginTop: 12 }}>
          Чтобы увидеть отказ, после старта откройте статус и нажмите «Оператор: отказ» до автоподтверждения.
        </p>
      </div>
    </div>
  );
}
