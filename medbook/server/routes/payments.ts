// Оплата приёма со стороны MedBook. Провайдер — PayDemo (server/integrations/paydemo.ts).
//
//   POST /api/appointments/:id/pay      — начать оплату: MedBook создаёт сессию у провайдера → { widgetUrl }
//   GET  /api/appointments/:id/payment  — статус оплаты; ?refresh=1 — спросить провайдера напрямую
//                                         (если вебхук потерялся — так делают «сверку»)
//   POST /api/webhooks/paydemo          — сюда провайдер присылает результат (вебхук)
//
// Правила вебхука (всё это стоит проверить тестами):
// - подпись X-PayDemo-Signature не сошлась → 401, ничего не меняем (иначе любой «оплатит» запрос curl'ом);
// - то же событие (id) пришло второй раз → 200, но повторно не обрабатываем (идемпотентность);
// - другое событие по уже оплаченной сессии → 200, повторного письма и уведомления нет.
import express, { Router } from "express";
import crypto from "node:crypto";
import { db, type Appointment, type Doctor, type User } from "../db.js";
import { requireAuth } from "../auth.js";
import { notify } from "../clinic.js";
import { now } from "../dates.js";
import { sendEmail } from "../jobs.js";
import { push } from "../realtime.js";
import { publish, TOPICS } from "../integrations/events.js";
import { flags, PAY_URL, PAY_API_KEY, APP_URL, integrationSettings } from "../integrations/config.js";
import { sign } from "../integrations/paydemo.js";

type Payment = { id: number; appointment_id: number; session_id: string; amount: number; status: "pending" | "paid" | "failed"; error: string | null; created_at: string; updated_at: string };

export const paymentJson = (p: Payment | undefined) => p ? { status: p.status, amount: p.amount, error: p.error, updatedAt: p.updated_at } : null;
export const lastPayment = (appointmentId: number) =>
  db.prepare("SELECT * FROM payments WHERE appointment_id = ? ORDER BY id DESC LIMIT 1").get(appointmentId) as Payment | undefined;

async function provider(path: string, init: RequestInit = {}) {
  const res = await fetch(`${PAY_URL}${path}`, {
    ...init, headers: { "Content-Type": "application/json", "X-Api-Key": PAY_API_KEY },
    signal: AbortSignal.timeout(integrationSettings.httpTimeoutMs),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`PayDemo ответил ${res.status}: ${JSON.stringify(data)}`);
  return data;
}

function applyResult(p: Payment, ok: boolean, reason: string | null) {
  if (p.status !== "pending") return false; // уже обработали — ничего не делаем повторно
  db.prepare("UPDATE payments SET status = ?, error = ?, updated_at = ? WHERE id = ?").run(ok ? "paid" : "failed", ok ? null : reason, now(), p.id);
  const a = db.prepare(`SELECT a.*, d.name AS doctor_name FROM appointments a JOIN doctors d ON d.id = a.doctor_id WHERE a.id = ?`)
    .get(p.appointment_id) as Appointment & { doctor_name: string };
  const u = db.prepare("SELECT * FROM users WHERE id = ?").get(a.user_id) as User;
  push(u.id, { type: "payment", appointmentId: a.id, status: ok ? "paid" : "failed" });
  publish(TOPICS.payments, ok ? "payment.succeeded" : "payment.failed", a.id,
    { appointmentId: a.id, sessionId: p.session_id, amount: p.amount, currency: "BYN", reason: ok ? null : reason });
  if (ok) {
    notify(u.id, `Оплата ${p.amount} BYN получена: ${a.doctor_name}, ${a.date} ${a.time}`, "/appointments");
    sendEmail(u.email, `Чек: оплата приёма ${p.amount} BYN`,
      `<p>Здравствуйте, ${u.name}!</p><p>Оплата приёма получена: <b>${p.amount} BYN</b>.</p>
<p>${a.doctor_name}, ${a.date} в ${a.time}.</p><p><a href="${APP_URL}/appointments">Мои записи</a></p>`, `appointment:${a.id}`);
  }
  return true;
}

export const paymentsRouter = Router();
paymentsRouter.use(requireAuth);

paymentsRouter.post("/:id/pay", async (req, res) => {
  if (!flags.onlinePayments) return res.status(404).json({ error: "Онлайн-оплата выключена" });
  const a = db.prepare("SELECT * FROM appointments WHERE id = ?").get(Number(req.params.id)) as Appointment | undefined;
  if (!a || a.user_id !== req.user!.id) return res.status(404).json({ error: "Запись не найдена" });
  if (a.status !== "booked") return res.status(409).json({ error: "Оплатить можно только предстоящую запись" });
  const last = lastPayment(a.id);
  if (last?.status === "paid") return res.status(409).json({ error: "Приём уже оплачен" });
  const doctor = db.prepare("SELECT * FROM doctors WHERE id = ?").get(a.doctor_id) as Doctor;
  try {
    const s = await provider("/api/sessions", { method: "POST", body: JSON.stringify({
      amount: doctor.price, currency: "BYN", orderId: `appointment-${a.id}`,
      description: `Приём: ${doctor.name}, ${a.date} ${a.time}`, webhookUrl: `${APP_URL}/api/webhooks/paydemo`,
    }) });
    db.prepare("INSERT INTO payments (appointment_id, session_id, amount, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .run(a.id, s.sessionId, doctor.price, now(), now());
    res.status(201).json({ widgetUrl: s.widgetUrl, sessionId: s.sessionId, amount: doctor.price });
  } catch (e) {
    console.error("Оплата:", (e as Error).message);
    res.status(502).json({ error: "Платёжный сервис недоступен. Попробуйте позже" });
  }
});

paymentsRouter.get("/:id/payment", async (req, res) => {
  const a = db.prepare("SELECT * FROM appointments WHERE id = ?").get(Number(req.params.id)) as Appointment | undefined;
  if (!a || (a.user_id !== req.user!.id && req.user!.role !== "admin")) return res.status(404).json({ error: "Запись не найдена" });
  let p = lastPayment(a.id);
  if (p?.status === "pending" && req.query.refresh === "1") {
    try {
      const s = await provider(`/api/sessions/${p.session_id}`);
      if (s.status !== "open") applyResult(p, s.status === "succeeded", s.reason);
      p = lastPayment(a.id);
    } catch (e) {
      return res.status(502).json({ error: "Не удалось спросить платёжный сервис", payment: paymentJson(p) });
    }
  }
  res.json({ payment: paymentJson(p) });
});

export const webhooksRouter = Router();
// Подпись считают по «сырому» телу запроса — поэтому здесь express.raw, а не express.json
webhooksRouter.post("/paydemo", express.raw({ type: "*/*" }), (req, res) => {
  const body = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
  const got = req.get("X-PayDemo-Signature") ?? "";
  const expected = sign(body);
  if (got.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected))) {
    return res.status(401).json({ error: "invalid_signature" });
  }
  let event: { id?: string; type?: string; data?: { sessionId?: string; reason?: string } };
  try { event = JSON.parse(body); } catch { return res.status(400).json({ error: "invalid_json" }); }
  if (!event.id || !event.data?.sessionId || !["payment.succeeded", "payment.failed"].includes(event.type ?? "")) {
    return res.status(400).json({ error: "invalid_event" });
  }
  const p = db.prepare("SELECT * FROM payments WHERE session_id = ?").get(event.data.sessionId) as Payment | undefined;
  if (!p) return res.status(404).json({ error: "unknown_session" });
  const fresh = db.prepare("INSERT OR IGNORE INTO webhook_events (event_id, received_at) VALUES (?, ?)").run(event.id, now()).changes > 0;
  if (!fresh) return res.json({ received: true, duplicate: true });
  const changed = applyResult(p, event.type === "payment.succeeded", event.data.reason ?? null);
  res.json({ received: true, applied: changed });
});
