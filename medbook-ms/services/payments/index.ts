// Сервис payments (порт 4050): оплата приёма через внешнего провайдера PayDemo.
//
//   POST /api/appointments/:id/pay      — начать оплату → { widgetUrl } (gateway шлёт сюда, а не в clinic)
//   GET  /api/appointments/:id/payment  — статус оплаты; ?refresh=1 — спросить провайдера напрямую
//   POST /api/webhooks/paydemo          — сюда провайдер присылает результат (вебхук)
//
// Запись к целителю живёт в clinic, поэтому перед оплатой payments СПРАШИВАЕТ clinic по API:
// «чья это запись, какой статус, сколько стоит?» (GET /internal/appointments/:id). clinic лежит → 503.
// Результат оплаты payments сообщает событиями (топик medbook.payments): clinic обновит статус
// в записи, notifications пришлёт уведомление и чек.
//
// Правила вебхука те же, что в монолите: неверная подпись → 401; повтор события → 200 без повторной обработки.
import express from "express";
import crypto from "node:crypto";
import { createService } from "../../shared/service.ts";
import { openDb, createPlatformTables, dropAllTables, dbFile } from "../../shared/db.ts";
import { startBroker, publish } from "../../shared/broker.ts";
import { TOPICS } from "../../shared/topics.ts";
import { TEST_API, PAYDEMO_URL, PAY_API_KEY, PAY_WEBHOOK_SECRET, urlOf } from "../../shared/config.ts";
import { verifyToken, readToken } from "../../shared/auth.ts";
import { callService, ServiceUnavailable } from "../../shared/http.ts";
import { flags, settings, resetFlags, resetSettings } from "../../shared/settings.ts";
import { log } from "../../shared/log.ts";
import { now } from "../../shared/dates.ts";

const db = openDb("payments");
function createTables() {
  createPlatformTables(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS payments (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      appointment_id INTEGER NOT NULL,        -- id записи в clinic (другая база!)
      user_id        INTEGER NOT NULL,
      session_id     TEXT NOT NULL UNIQUE,    -- номер сессии у провайдера
      amount         INTEGER NOT NULL,
      status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed')),
      error          TEXT,
      doctor_name    TEXT NOT NULL,           -- для чека: копия на момент оплаты
      date           TEXT NOT NULL,
      time           TEXT NOT NULL,
      created_at     TEXT NOT NULL,
      updated_at     TEXT NOT NULL
    );
    -- Обработанные события вебхуков: повтор того же события не должен оплатить дважды
    CREATE TABLE IF NOT EXISTS webhook_events (event_id TEXT PRIMARY KEY, received_at TEXT NOT NULL);
  `);
}
createTables();

type Payment = { id: number; appointment_id: number; user_id: number; session_id: string; amount: number; status: "pending" | "paid" | "failed";
  error: string | null; doctor_name: string; date: string; time: string; created_at: string; updated_at: string };
type Appt = { id: number; userId: number; status: string; date: string; time: string; doctor: { id: number; name: string; price: number } };

const paymentJson = (p: Payment | undefined) => p ? { status: p.status, amount: p.amount, error: p.error, updatedAt: p.updated_at } : null;
const lastPayment = (appointmentId: number) =>
  db.prepare("SELECT * FROM payments WHERE appointment_id = ? ORDER BY id DESC LIMIT 1").get(appointmentId) as Payment | undefined;
const sign = (body: string) => "sha256=" + crypto.createHmac("sha256", PAY_WEBHOOK_SECRET).update(body).digest("hex");

async function provider(path: string, init: RequestInit = {}) {
  const res = await fetch(`${PAYDEMO_URL}${path}`, {
    ...init, headers: { "Content-Type": "application/json", "X-Api-Key": PAY_API_KEY }, signal: AbortSignal.timeout(settings.httpTimeoutMs),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`PayDemo ответил ${res.status}: ${JSON.stringify(data)}`);
  return data;
}

function applyResult(p: Payment, ok: boolean, reason: string | null) {
  if (p.status !== "pending") return false; // уже обработали — ничего не делаем повторно
  db.prepare("UPDATE payments SET status = ?, error = ?, updated_at = ? WHERE id = ?").run(ok ? "paid" : "failed", ok ? null : reason, now(), p.id);
  publish(TOPICS.payments, ok ? "payment.succeeded" : "payment.failed", p.appointment_id, {
    appointmentId: p.appointment_id, userId: p.user_id, sessionId: p.session_id, amount: p.amount, currency: "BYN",
    reason: ok ? null : reason, doctorName: p.doctor_name, date: p.date, time: p.time,
  });
  return true;
}

const { app, start } = createService("payments", { dbFile: dbFile("payments") });

// Вебхук — до express.json: подпись проверяют по «сырому» телу
app.post("/api/webhooks/paydemo", express.raw({ type: "*/*" }), (req, res) => {
  const body = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
  const got = req.get("X-PayDemo-Signature") ?? "";
  const expected = sign(body);
  if (got.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected))) return res.status(401).json({ error: "invalid_signature" });
  let event: { id?: string; type?: string; data?: { sessionId?: string; reason?: string } };
  try { event = JSON.parse(body); } catch { return res.status(400).json({ error: "invalid_json" }); }
  if (!event.id || !event.data?.sessionId || !["payment.succeeded", "payment.failed"].includes(event.type ?? "")) return res.status(400).json({ error: "invalid_event" });
  const p = db.prepare("SELECT * FROM payments WHERE session_id = ?").get(event.data.sessionId) as Payment | undefined;
  if (!p) return res.status(404).json({ error: "unknown_session" });
  const fresh = db.prepare("INSERT OR IGNORE INTO webhook_events (event_id, received_at) VALUES (?, ?)").run(event.id, now()).changes > 0;
  if (!fresh) return res.json({ received: true, duplicate: true });
  res.json({ received: true, applied: applyResult(p, event.type === "payment.succeeded", event.data.reason ?? null) });
});

app.use(express.json());

// Свой мини-requireAuth: payments не хранит копию пользователей — ему хватает id и роли из токена
function who(req: express.Request, res: express.Response) {
  const v = verifyToken(readToken(req));
  if ("error" in v) { res.status(401).json({ error: v.error }); return null; }
  return v;
}

// Спросить clinic про запись. clinic лежит → понятная ошибка 503, а не «упало всё»
async function appointment(id: number, res: express.Response): Promise<Appt | null | undefined> {
  try {
    const { status, data } = await callService<Appt>("clinic", `/internal/appointments/${id}`);
    return status === 200 ? data : null;
  } catch (e) {
    if (e instanceof ServiceUnavailable) {
      log(`не могу проверить запись ${id}: ${e.message}`, "warn");
      res.status(503).json({ error: "Сервис записей временно недоступен. Попробуйте позже", service: "clinic" });
      return undefined;
    }
    throw e;
  }
}

app.post("/api/appointments/:id/pay", async (req, res) => {
  const me = who(req, res); if (!me) return;
  if (!flags.onlinePayments) return res.status(404).json({ error: "Онлайн-оплата выключена" });
  const a = await appointment(Number(req.params.id), res);
  if (a === undefined) return;
  if (!a || a.userId !== me.userId) return res.status(404).json({ error: "Запись не найдена" });
  if (a.status !== "booked") return res.status(409).json({ error: "Оплатить можно только предстоящую запись" });
  if (lastPayment(a.id)?.status === "paid") return res.status(409).json({ error: "Приём уже оплачен" });
  try {
    const s = await provider("/api/sessions", { method: "POST", body: JSON.stringify({
      amount: a.doctor.price, currency: "BYN", orderId: `appointment-${a.id}`,
      description: `Приём: ${a.doctor.name}, ${a.date} ${a.time}`, webhookUrl: `${urlOf("gateway")}/api/webhooks/paydemo`,
    }) });
    db.prepare("INSERT INTO payments (appointment_id, user_id, session_id, amount, doctor_name, date, time, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(a.id, a.userId, s.sessionId, a.doctor.price, a.doctor.name, a.date, a.time, now(), now());
    publish(TOPICS.payments, "payment.created", a.id, { appointmentId: a.id, userId: a.userId, sessionId: s.sessionId, amount: a.doctor.price, currency: "BYN" });
    res.status(201).json({ widgetUrl: s.widgetUrl, sessionId: s.sessionId, amount: a.doctor.price });
  } catch (e) {
    log(`оплата: ${(e as Error).message}`, "error");
    res.status(502).json({ error: "Платёжный сервис недоступен. Попробуйте позже" });
  }
});

app.get("/api/appointments/:id/payment", async (req, res) => {
  const me = who(req, res); if (!me) return;
  const a = await appointment(Number(req.params.id), res);
  if (a === undefined) return;
  if (!a || (a.userId !== me.userId && me.role !== "admin")) return res.status(404).json({ error: "Запись не найдена" });
  let p = lastPayment(a.id);
  if (p?.status === "pending" && req.query.refresh === "1") {
    try {
      const s = await provider(`/api/sessions/${p.session_id}`);
      if (s.status !== "open") applyResult(p, s.status === "succeeded", s.reason);
      p = lastPayment(a.id);
    } catch {
      return res.status(502).json({ error: "Не удалось спросить платёжный сервис", payment: paymentJson(p) });
    }
  }
  res.json({ payment: paymentJson(p) });
});

if (TEST_API) {
  app.post("/internal/test/reset", (_req, res) => {
    dropAllTables(db); createTables(); resetFlags(); resetSettings();
    res.status(204).end();
  });
}

await startBroker("payments", db);
start();
