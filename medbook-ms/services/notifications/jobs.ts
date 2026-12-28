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
//
// В микросервисной версии очередь живёт в сервисе notifications. Статус SMS он сообщает clinic
// событием sms.status (топик medbook.sms) — сам в базу clinic он писать не может.
import { db } from "./db.ts";
import { settings as integrationSettings } from "../../shared/settings.ts";
import { SMS_API_KEY, urlOf } from "../../shared/config.ts";
import { context, currentRequestId, log } from "../../shared/log.ts";
import { publish } from "../../shared/broker.ts";
import { TOPICS } from "../../shared/topics.ts";
import { push } from "./realtime.ts";

const MAIL_URL = `${urlOf("external")}/mail`;    // MedMail
const SMS_URL = `${urlOf("external")}/ext/sms`;  // SMS-шлюз

export type Job = {
  id: number; type: "email" | "sms"; payload: string; ref: string | null; status: "queued" | "running" | "done" | "failed";
  attempts: number; last_error: string | null; run_at: string; created_at: string; done_at: string | null; correlation_id: string | null;
};
const MAX_ATTEMPTS = 3;
const iso = (ms = Date.now()) => new Date(ms).toISOString();

export function enqueue(type: Job["type"], payload: Record<string, unknown>, ref: string | null = null) {
  const r = db.prepare("INSERT INTO jobs (type, payload, ref, run_at, created_at, correlation_id) VALUES (?, ?, ?, ?, ?, ?)")
    .run(type, JSON.stringify(payload), ref, iso(Date.now() + integrationSettings.queueDelayMs), iso(), currentRequestId() ?? null);
  const id = Number(r.lastInsertRowid);
  log(`задача ${id} (${type}${ref ? `, ${ref}` : ""}) — в очереди`);
  return id;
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

// Статус SMS: событие для clinic (он хранит статус в записи) + сразу в браузер пациента по WebSocket
function smsStatus(job: Job, status: "queued" | "sent" | "failed") {
  const id = Number(job.ref?.match(/^appointment:(\d+)$/)?.[1]);
  if (!id) return;
  const userId = JSON.parse(job.payload).userId as number | undefined;
  publish(TOPICS.sms, "sms.status", id, { appointmentId: id, userId, status });
  push(userId, { type: "sms", appointmentId: id, status });
}

async function execute(job: Job) {
  const p = JSON.parse(job.payload);
  if (job.type === "email") await call(`${MAIL_URL}/api/send`, p);
  else if (job.type === "sms") await call(`${SMS_URL}/api/send`, { to: p.to, text: p.text }, { "X-Api-Key": SMS_API_KEY });
}

const runJob = (job: Job) => context.run({ requestId: job.correlation_id ?? `job-${job.id}` }, () => runJobInContext(job));

async function runJobInContext(job: Job) {
  db.prepare("UPDATE jobs SET status = 'running', attempts = attempts + 1 WHERE id = ?").run(job.id);
  const attempt = job.attempts + 1;
  try {
    await execute(job);
    db.prepare("UPDATE jobs SET status = 'done', last_error = NULL, done_at = ? WHERE id = ?").run(iso(), job.id);
    log(`задача ${job.id}: ${job.type === "email" ? "письмо" : "SMS"} отправлено (${JSON.parse(job.payload).to})`);
    if (job.type === "sms") smsStatus(job, "sent");
  } catch (e) {
    const permanent = e instanceof PermanentError;
    const msg = `попытка ${attempt}: ${(e as Error).message}`.slice(0, 300);
    if (!permanent && attempt < MAX_ATTEMPTS) {
      db.prepare("UPDATE jobs SET status = 'queued', last_error = ?, run_at = ? WHERE id = ?").run(msg, iso(Date.now() + 2000 * 2 ** (attempt - 1)), job.id);
    } else {
      db.prepare("UPDATE jobs SET status = 'failed', last_error = ?, done_at = ? WHERE id = ?").run(msg, iso(), job.id);
      if (job.type === "sms") smsStatus(job, "failed");
      log(`задача ${job.id} (${job.type}) не выполнена: ${msg}`, "warn");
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
    log(`воркер очереди: ${(e as Error).message}`, "error");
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
    if (j.type === "sms") smsStatus(j, "queued");
  }
  return r.changes > 0;
}

export const jobJson = (j: Job) => ({
  id: j.id, type: j.type, ref: j.ref, status: j.status, attempts: j.attempts, lastError: j.last_error,
  runAt: j.run_at, createdAt: j.created_at, doneAt: j.done_at, payload: JSON.parse(j.payload),
});
