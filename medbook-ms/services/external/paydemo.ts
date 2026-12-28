// PayDemo — имитация платёжного провайдера (как Stripe, bePaid, ЮKassa в тестовом режиме).
// Живёт на ОТДЕЛЬНОМ порту (4001) — это «чужой сайт». Форма карты открывается
// в iframe внутри MedBook: номер карты никогда не попадает в MedBook, только к провайдеру.
//
// Как проходит оплата:
// 1. MedBook (сервер) создаёт платёжную сессию: POST /api/sessions с API-ключом → { sessionId, widgetUrl }.
// 2. Браузер показывает widgetUrl в iframe. Пользователь вводит карту и жмёт «Оплатить».
// 3. Виджет сообщает странице MedBook результат через postMessage — но это только для красоты.
// 4. Через пару секунд провайдер САМ вызывает MedBook: POST {APP_URL}/api/webhooks/paydemo (вебхук)
//    с подписью X-PayDemo-Signature. Только по вебхуку MedBook считает приём оплаченным.
//
// Тестовые карты (срок — любой будущий, CVC — любые 3 цифры):
//   4242 4242 4242 4242 — успех
//   4000 0000 0000 0002 — отклонена банком
//   4000 0000 0000 9995 — недостаточно средств
//   4000 0000 0000 0077 — успех, но вебхук приходит ДВАЖДЫ (проверка идемпотентности)
//
// Управление для тестов (без ключа):
//   POST /api/_settings { webhookDelayMs: 0, webhooksEnabled: false } — задержка, «потерять» вебхуки
//   GET  /api/webhooks — журнал доставок вебхуков: куда, что, какой ответ
//   POST /api/sessions/:id/resend-webhook — отправить вебхук ещё раз
import express from "express";
import crypto from "node:crypto";
import { PAY_API_KEY, PAY_WEBHOOK_SECRET, PAYDEMO_PUBLIC_URL as PAY_URL, PAYDEMO_PORT as PAY_PORT } from "../../shared/config.ts";
import { log } from "../../shared/log.ts";

type Session = {
  id: string; amount: number; currency: string; orderId: string; description: string; webhookUrl: string;
  status: "open" | "succeeded" | "failed"; reason: string | null; last4: string | null; createdAt: string;
};
type Delivery = { eventId: string; sessionId: string; type: string; url: string; attempt: number; status: number | string; at: string };

const sessions = new Map<string, Session>();
const deliveries: Delivery[] = [];
const settings = { webhookDelayMs: 1500, webhooksEnabled: true };

const CARDS: Record<string, { ok: boolean; reason?: string; duplicate?: boolean }> = {
  "4242424242424242": { ok: true },
  "4000000000000002": { ok: false, reason: "Карта отклонена банком" },
  "4000000000009995": { ok: false, reason: "Недостаточно средств" },
  "4000000000000077": { ok: true, duplicate: true },
};

export const sign = (body: string) => "sha256=" + crypto.createHmac("sha256", PAY_WEBHOOK_SECRET).update(body).digest("hex");

async function deliver(s: Session, eventId: string, attempt = 1) {
  const body = JSON.stringify({
    id: eventId, type: s.status === "succeeded" ? "payment.succeeded" : "payment.failed", created: new Date().toISOString(),
    data: { sessionId: s.id, orderId: s.orderId, amount: s.amount, currency: s.currency, reason: s.reason, last4: s.last4 },
  });
  const rec: Delivery = { eventId, sessionId: s.id, type: s.status, url: s.webhookUrl, attempt, status: "…", at: new Date().toISOString() };
  deliveries.push(rec);
  if (deliveries.length > 500) deliveries.shift();
  try {
    const res = await fetch(s.webhookUrl, { method: "POST", headers: { "Content-Type": "application/json", "X-PayDemo-Signature": sign(body) }, body, signal: AbortSignal.timeout(5000) });
    rec.status = res.status;
    if (res.ok) return;
  } catch (e) {
    rec.status = `ошибка: ${(e as Error).message}`;
  }
  // Не доставили — провайдер повторит (как настоящие: Stripe повторяет до 3 суток)
  if (attempt < 3) setTimeout(() => deliver(s, eventId, attempt + 1), 2000 * attempt);
}

function scheduleWebhook(s: Session, twice = false) {
  if (!settings.webhooksEnabled) return;
  const eventId = "evt_" + crypto.randomBytes(8).toString("hex");
  setTimeout(() => deliver(s, eventId), settings.webhookDelayMs);
  if (twice) setTimeout(() => deliver(s, eventId), settings.webhookDelayMs + 300);
}

const esc = (v: unknown) => String(v).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function widget(s: Session) {
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>PayDemo</title><style>
body{font-family:system-ui,sans-serif;margin:0;padding:16px;background:#fff;color:#1b2b3a}
.brand{font-weight:700;color:#0a7d55;margin:0 0 8px} label{display:block;margin:10px 0 4px;font-size:14px}
input{width:100%;padding:8px;box-sizing:border-box;font-size:16px} .row{display:flex;gap:8px} .row>div{flex:1}
button{margin-top:14px;width:100%;padding:10px;background:#0a7d55;color:#fff;border:0;border-radius:6px;font-size:16px;cursor:pointer}
button:disabled{opacity:.6} .error{color:#b00020} .ok{color:#0a7d55;font-weight:600} small{color:#666}
</style></head><body>
<p class="brand">💳 PayDemo · тестовый режим</p>
<p>${esc(s.description)}: <b>${s.amount} ${esc(s.currency)}</b></p>
<div id="result" role="status"></div>
<form id="f" ${s.status !== "open" ? "hidden" : ""} novalidate>
  <label for="card">Номер карты</label><input id="card" inputmode="numeric" autocomplete="cc-number" placeholder="4242 4242 4242 4242">
  <div class="row"><div><label for="exp">Срок (ММ/ГГ)</label><input id="exp" autocomplete="cc-exp" placeholder="12/30"></div>
  <div><label for="cvc">CVC</label><input id="cvc" inputmode="numeric" autocomplete="cc-csc" maxlength="4"></div></div>
  <p id="err" class="error" role="alert"></p>
  <button id="pay">Оплатить ${s.amount} ${esc(s.currency)}</button>
  <small>Карта вводится на стороне PayDemo. MedBook её не видит.</small>
</form>
<script>
const f = document.getElementById("f"), err = document.getElementById("err"), result = document.getElementById("result");
const done = (status, text) => { f.hidden = true; result.innerHTML = '<p class="' + (status === "succeeded" ? "ok" : "error") + '">' + text + '</p>';
  parent.postMessage({ source: "paydemo", sessionId: ${JSON.stringify(s.id)}, status }, "*"); };
${s.status === "succeeded" ? 'result.innerHTML = "<p class=ok>Уже оплачено</p>";' : ""}
f.addEventListener("submit", async e => {
  e.preventDefault(); err.textContent = ""; const b = document.getElementById("pay"); b.disabled = true; b.textContent = "Обрабатываем…";
  const r = await fetch(location.pathname + "/pay", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ card: card.value, exp: exp.value, cvc: cvc.value }) });
  const d = await r.json(); b.disabled = false; b.textContent = "Оплатить ${s.amount} ${esc(s.currency)}";
  if (r.status === 400) { err.textContent = d.error; return; }
  d.status === "succeeded" ? done("succeeded", "Оплата прошла") : done("failed", "Оплата не прошла: " + d.reason);
});
</script></body></html>`;
}

function luhn(n: string) {
  let sum = 0;
  for (let i = 0; i < n.length; i++) {
    let d = Number(n[n.length - 1 - i]);
    if (i % 2) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

export function startPayDemo() {
  const app = express();
  app.use(express.json());

  app.post("/api/sessions", (req, res) => {
    if (req.get("X-Api-Key") !== PAY_API_KEY) return res.status(401).json({ error: "invalid_api_key" });
    const { amount, currency, orderId, description, webhookUrl } = req.body ?? {};
    if (!Number.isInteger(amount) || amount <= 0 || typeof orderId !== "string" || typeof webhookUrl !== "string") {
      return res.status(400).json({ error: "amount (целое > 0), orderId и webhookUrl обязательны" });
    }
    const s: Session = { id: "ps_" + crypto.randomBytes(8).toString("hex"), amount, currency: currency ?? "BYN", orderId,
      description: String(description ?? "Оплата"), webhookUrl, status: "open", reason: null, last4: null, createdAt: new Date().toISOString() };
    sessions.set(s.id, s);
    res.status(201).json({ sessionId: s.id, widgetUrl: `${PAY_URL}/widget/${s.id}`, status: s.status });
  });

  app.get("/api/sessions/:id", (req, res) => {
    if (req.get("X-Api-Key") !== PAY_API_KEY) return res.status(401).json({ error: "invalid_api_key" });
    const s = sessions.get(req.params.id);
    if (!s) return res.status(404).json({ error: "not_found" });
    res.json({ sessionId: s.id, status: s.status, amount: s.amount, reason: s.reason, orderId: s.orderId });
  });

  app.get("/widget/:id", (req, res) => {
    const s = sessions.get(req.params.id);
    if (!s) return res.status(404).send("PayDemo: платёжная сессия не найдена");
    res.send(widget(s));
  });

  app.post("/widget/:id/pay", (req, res) => {
    const s = sessions.get(req.params.id);
    if (!s) return res.status(404).json({ error: "Сессия не найдена" });
    if (s.status !== "open") return res.status(409).json({ error: "Сессия уже закрыта" });
    const card = String(req.body?.card ?? "").replace(/\s/g, "");
    const exp = String(req.body?.exp ?? "").match(/^(\d{2})\/(\d{2})$/);
    if (!/^\d{16}$/.test(card) || !luhn(card)) return res.status(400).json({ error: "Проверьте номер карты" });
    if (!exp || Number(exp[1]) < 1 || Number(exp[1]) > 12) return res.status(400).json({ error: "Срок — в формате ММ/ГГ" });
    const expEnd = new Date(2000 + Number(exp[2]), Number(exp[1]), 1);
    if (expEnd <= new Date()) return res.status(400).json({ error: "Срок действия карты истёк" });
    if (!/^\d{3}$/.test(String(req.body?.cvc ?? ""))) return res.status(400).json({ error: "CVC — 3 цифры" });
    const rule = CARDS[card] ?? { ok: false, reason: "Тестовый режим: используйте тестовую карту" };
    s.status = rule.ok ? "succeeded" : "failed";
    s.reason = rule.reason ?? null;
    s.last4 = card.slice(-4);
    scheduleWebhook(s, rule.duplicate);
    res.json({ status: s.status, reason: s.reason });
  });

  // ---- для тестов ----
  app.post("/api/_settings", (req, res) => {
    const { webhookDelayMs, webhooksEnabled } = req.body ?? {};
    if (webhookDelayMs !== undefined) {
      if (!Number.isInteger(webhookDelayMs) || webhookDelayMs < 0 || webhookDelayMs > 60_000) return res.status(400).json({ error: "webhookDelayMs 0–60000" });
      settings.webhookDelayMs = webhookDelayMs;
    }
    if (webhooksEnabled !== undefined) settings.webhooksEnabled = !!webhooksEnabled;
    res.json(settings);
  });
  app.get("/api/webhooks", (req, res) => {
    const sid = String(req.query.sessionId ?? "");
    res.json(deliveries.filter(d => !sid || d.sessionId === sid).slice().reverse());
  });
  app.post("/api/sessions/:id/resend-webhook", (req, res) => {
    const s = sessions.get(req.params.id);
    if (!s || s.status === "open") return res.status(404).json({ error: "Нет завершённой сессии" });
    void deliver(s, "evt_" + crypto.randomBytes(8).toString("hex"));
    res.status(202).json({ ok: true });
  });

  const server = app.listen(PAY_PORT, (err?: Error) => {
    if (err) return log(`PayDemo не запустился на порту ${PAY_PORT}: ${err.message}`);
    log(`PayDemo (платёжный провайдер): ${PAY_URL}`);
  });
  return server;
}

export const resetPayDemo = () => { settings.webhookDelayMs = 1500; settings.webhooksEnabled = true; };
