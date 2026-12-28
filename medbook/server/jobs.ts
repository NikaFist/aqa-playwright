// Очередь фоновых задач (job queue) и воркер.
//
// Зачем: письмо или SMS не отправляют прямо во время запроса пользователя. Внешний сервис может
// тормозить или лежать — пользователь не должен ждать. Поэтому запрос кладёт ЗАДАЧУ в очередь
// (таблица jobs) и сразу отвечает. Отдельный «воркер» раз в полсекунды берёт готовые задачи и выполняет.
// На проектах для этого берут RabbitMQ, Kafka, Redis + BullMQ, Sidekiq, Celery — идея та же.
//
// Что это значит для тестов: после «Записаться» SMS ещё НЕ отправлена. Её надо дождаться
// (expect.poll / toPass), а не проверять сразу и не ставить sleep.
//
// Правила:
// - новая задача ждёт QUEUE_DELAY_MS (по умолчанию 2 с) — как в жизни, очередь не мгновенная;
// - ошибка сети, таймаут, ответ 5xx → повтор через 2 с, потом через 4 с; всего 3 попытки → failed;
// - ответ 4xx (например, неверный телефон) → сразу failed: повторять бесполезно.
//
// Тестовое API: GET /api/test/jobs?ref=appointment:12, POST /api/test/jobs/run-now (выполнить ожидающие сейчас)
import { db } from "./db.js";
import { integrationSettings, MAIL_URL, SMS_URL, SMS_API_KEY } from "./integrations/config.js";
import { push } from "./realtime.js";

export type Job = {
  id: number; type: "email" | "sms"; payload: string; ref: string | null; status: "queued" | "running" | "done" | "failed";
  attempts: number; last_error: string | null; run_at: string; created_at: string; done_at: string | null;
};
const MAX_ATTEMPTS = 3;
const iso = (ms = Date.now()) => new Date(ms).toISOString();

export function enqueue(type: Job["type"], payload: Record<string, unknown>, ref: string | null = null) {
  const r = db.prepare("INSERT INTO jobs (type, payload, ref, run_at, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(type, JSON.stringify(payload), ref, iso(Date.now() + integrationSettings.queueDelayMs), iso());
  return Number(r.lastInsertRowid);
}

// Письмо: в очередь. html — тело письма, ссылки — абсолютные (письмо читают вне сайта)
export const sendEmail = (to: string, subject: string, html: string, ref: string | null = null) =>
  enqueue("email", { to, subject, html, text: html.replace(/<[^>]+>/g, "") }, ref);

class PermanentError extends Error {}

async function call(url: string, body: unknown, headers: Record<string, string> = {}) {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(integrationSettings.httpTimeoutMs),
    });
  } catch (e) {
    throw new Error((e as Error).name === "TimeoutError" ? `таймаут ${integrationSettings.httpTimeoutMs} мс` : `нет связи: ${(e as Error).message}`);
  }
  const text = await res.text();
  if (res.status >= 400 && res.status < 500) throw new PermanentError(`${res.status} ${text}`);
  if (!res.ok) throw new Error(`${res.status} ${text}`);
}

function smsStatus(ref: string | null, status: "queued" | "sent" | "failed") {
  const id = Number(ref?.match(/^appointment:(\d+)$/)?.[1]);
  if (!id) return;
  db.prepare("UPDATE appointments SET sms_status = ? WHERE id = ?").run(status, id);
  const a = db.prepare("SELECT user_id FROM appointments WHERE id = ?").get(id) as { user_id: number } | undefined;
  push(a?.user_id, { type: "sms", appointmentId: id, status });
}

async function execute(job: Job) {
  const p = JSON.parse(job.payload);
  if (job.type === "email") await call(`${MAIL_URL}/api/send`, p);
  else if (job.type === "sms") await call(`${SMS_URL}/api/send`, { to: p.to, text: p.text }, { "X-Api-Key": SMS_API_KEY });
}

async function runJob(job: Job) {
  db.prepare("UPDATE jobs SET status = 'running', attempts = attempts + 1 WHERE id = ?").run(job.id);
  const attempt = job.attempts + 1;
  try {
    await execute(job);
    db.prepare("UPDATE jobs SET status = 'done', last_error = NULL, done_at = ? WHERE id = ?").run(iso(), job.id);
    if (job.type === "sms") smsStatus(job.ref, "sent");
  } catch (e) {
    const permanent = e instanceof PermanentError;
    const msg = `попытка ${attempt}: ${(e as Error).message}`.slice(0, 300);
    if (!permanent && attempt < MAX_ATTEMPTS) {
      db.prepare("UPDATE jobs SET status = 'queued', last_error = ?, run_at = ? WHERE id = ?").run(msg, iso(Date.now() + 2000 * 2 ** (attempt - 1)), job.id);
    } else {
      db.prepare("UPDATE jobs SET status = 'failed', last_error = ?, done_at = ? WHERE id = ?").run(msg, iso(), job.id);
      if (job.type === "sms") smsStatus(job.ref, "failed");
      console.warn(`Задача ${job.id} (${job.type}) не выполнена: ${msg}`);
    }
  }
}

let busy = false;
async function tick() {
  if (busy) return;
  busy = true;
  try {
    const due = db.prepare("SELECT * FROM jobs WHERE status = 'queued' AND run_at <= ? ORDER BY id LIMIT 10").all(iso()) as Job[];
    await Promise.all(due.map(runJob));
  } catch (e) {
    console.error("Воркер очереди:", e);
  } finally {
    busy = false;
  }
}

export function startWorker() {
  // После перезапуска сервера «зависшие» задачи возвращаем в очередь
  db.prepare("UPDATE jobs SET status = 'queued' WHERE status = 'running'").run();
  setInterval(tick, 500).unref();
}

export const runQueuedNow = () => db.prepare("UPDATE jobs SET run_at = ? WHERE status = 'queued'").run(iso()).changes;

// Повторить упавшую задачу вручную (смотритель, страница «Интеграции»)
export function retryJob(id: number) {
  const r = db.prepare("UPDATE jobs SET status = 'queued', attempts = 0, run_at = ? WHERE id = ? AND status = 'failed'").run(iso(), id);
  if (r.changes) {
    const j = db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as Job;
    if (j.type === "sms") smsStatus(j.ref, "queued");
  }
  return r.changes > 0;
}

export const jobJson = (j: Job) => ({
  id: j.id, type: j.type, ref: j.ref, status: j.status, attempts: j.attempts, lastError: j.last_error,
  runAt: j.run_at, createdAt: j.created_at, doneAt: j.done_at, payload: JSON.parse(j.payload),
});
