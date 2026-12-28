// Сервис notifications (порт 4040): колокольчик, письма (MedMail), SMS, очередь задач, WebSocket.
//
// Это главный «слушатель» системы. Сам он почти ничего не решает — он РЕАГИРУЕТ на события:
//   appointment.created → письмо «Вы записаны» + SMS (если просили)
//   study.signed        → уведомления целителю и пациенту + письмо пациенту
//   payment.succeeded   → уведомление + чек на почту; payment.* → статус оплаты в браузер
//   user.created        → письмо «Добро пожаловать» (после регистрации)
//   email.send, bell.send — прямые команды от других сервисов: «отправь письмо», «покажи уведомление»
// Если notifications лежит, события копятся в брокере. Поднялся — дочитал и всё отправил.
import express from "express";
import { createService } from "../../shared/service.ts";
import { dbFile } from "../../shared/db.ts";
import { startBroker, subscribe, brokerMode, type Message } from "../../shared/broker.ts";
import { TOPICS } from "../../shared/topics.ts";
import { BUGS, TEST_API, PUBLIC_URL } from "../../shared/config.ts";
import { requireAuth, requireRole } from "../../shared/auth.ts";
import { flags, FLAG_INFO, resetFlags, resetSettings, ENV_NAME, SHARED_STAND } from "../../shared/settings.ts";
import { ensureUsersReplica, upsertUser, fetchUserFromAuth, type User, type UserData } from "../../shared/users.ts";
import { log } from "../../shared/log.ts";
import { now } from "../../shared/dates.ts";
import { db, createTables, seed } from "./db.ts";
import { attachRealtime, push } from "./realtime.ts";
import { enqueue, sendEmail, startWorker, runQueuedNow, retryJob, jobJson, type Job } from "./jobs.ts";

createTables();

const { app, start } = createService("notifications", { dbFile: dbFile("notifications") });
app.use(express.json());
const auth = requireAuth(db, { readThrough: true });

// Колокольчик: сохранить и сразу прислать в браузер
function notify(userId: number | null | undefined, text: string, link: string) {
  if (!userId) return;
  db.prepare("INSERT INTO notifications (user_id, text, link, created_at) VALUES (?, ?, ?, ?)").run(userId, text, link, now());
  push(userId, { type: "notification", text, link });
}

// ----- /api/notifications -----
type Note = { id: number; text: string; link: string | null; read: number; created_at: string };
const noteJson = (n: Note) => ({ id: n.id, text: n.text, link: n.link, read: !!n.read, createdAt: n.created_at });

app.get("/api/notifications", auth, (req, res) => {
  const items = db.prepare("SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 30").all(req.user!.id) as Note[];
  const unread = (db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read = 0").get(req.user!.id) as { n: number }).n;
  res.json({ items: items.map(noteJson), unread });
});
app.post("/api/notifications/read-all", auth, (req, res) => {
  db.prepare("UPDATE notifications SET read = 1 WHERE user_id = ?").run(req.user!.id);
  res.status(204).end();
});
app.post("/api/notifications/:id/read", auth, (req, res) => {
  const r = db.prepare("UPDATE notifications SET read = 1 WHERE id = ? AND user_id = ?").run(Number(req.params.id), req.user!.id);
  if (!r.changes) return res.status(404).json({ error: "Уведомление не найдено" });
  res.status(204).end();
});

// ----- /api/admin/integrations — страница смотрителя «Интеграции» -----
app.get("/api/admin/integrations", auth, requireRole("admin"), (req, res) => {
  const status = String(req.query.status ?? "");
  const jobs = (status
    ? db.prepare("SELECT * FROM jobs WHERE status = ? ORDER BY id DESC LIMIT 50").all(status)
    : db.prepare("SELECT * FROM jobs ORDER BY id DESC LIMIT 50").all()) as Job[];
  const counts = Object.fromEntries((db.prepare("SELECT status, COUNT(*) AS n FROM jobs GROUP BY status").all() as { status: string; n: number }[]).map(r => [r.status, r.n]));
  const brokers = (process.env.KAFKA_BROKERS ?? "").split(",").filter(Boolean);
  res.json({
    env: ENV_NAME, sharedStand: SHARED_STAND,
    flags: Object.entries(flags).map(([name, on]) => ({ name, on, description: FLAG_INFO[name as keyof typeof FLAG_INFO] })),
    kafka: { mode: brokerMode === "kafka" ? "kafka" : "memory", status: brokerMode === "kafka" ? "connected" : "memory", brokers, error: "" },
    counts, jobs: jobs.map(jobJson),
  });
});
app.post("/api/admin/integrations/jobs/:id/retry", auth, requireRole("admin"), (req, res) => {
  if (!retryJob(Number(req.params.id))) return res.status(409).json({ error: "Повторить можно только задачу со статусом failed" });
  res.json({ ok: true });
});

if (TEST_API) {
  app.get("/api/test/jobs", (req, res) => {
    const { ref, type, status } = req.query as Record<string, string | undefined>;
    const rows = db.prepare("SELECT * FROM jobs ORDER BY id DESC LIMIT 200").all() as Job[];
    res.json(rows.filter(j => (!ref || j.ref === ref) && (!type || j.type === type) && (!status || j.status === status)).map(jobJson));
  });
  app.post("/api/test/jobs/run-now", (_req, res) => res.json({ moved: runQueuedNow() }));
  app.post("/internal/test/reset", async (_req, res) => {
    await seed(); resetFlags(); resetSettings();
    res.status(204).end();
  });
}

await startBroker("notifications", db);
const server = start();
attachRealtime(server);   // WebSocket: /api/ws
startWorker();            // воркер очереди задач

if (!(db.prepare("SELECT COUNT(*) AS n FROM notifications").get() as { n: number }).n) {
  for (;;) { try { await seed(); break; } catch { await new Promise(r => setTimeout(r, 1000)); } }
}
await ensureUsersReplica(db);

// Пользователь из копии. Нет в копии (событие ещё не дошло) — спросить auth
const userOf = async (id: number) => (db.prepare("SELECT * FROM users WHERE id = ?").get(id) as User | undefined) ?? await fetchUserFromAuth(db, id);

const bugs = { startFromLatest: BUGS, dedup: !BUGS };

// ----- Пользователи: копия + письмо после регистрации -----
subscribe({
  group: "notifications", topics: [TOPICS.users], db, ...bugs,
  handler: m => {
    const { user, source } = m.envelope!.data as { user: UserData; source?: string };
    upsertUser(db, user);
    if (m.envelope!.type === "user.created" && source === "register") {
      sendEmail(user.email, "Добро пожаловать в MedBook",
        `<p>Здравствуйте, ${user.name}!</p><p>Аккаунт создан. Войти: <a href="${PUBLIC_URL}/login">${PUBLIC_URL}/login</a></p>`);
    }
  },
});

// ----- Доменные события и команды -----
async function onEvent(m: Message) {
  const e = m.envelope;
  if (!e) return;
  const d = e.data as Record<string, any>;
  switch (e.type) {
    // Запись к целителю → письмо и SMS. Они уйдут через очередь (~2 секунды), с повторами при ошибках
    case "appointment.created": {
      const u = await userOf(d.userId);
      if (!u) throw new Error(`нет пользователя ${d.userId}`);
      sendEmail(u.email, `Вы записаны: ${d.doctorName}, ${d.date} ${d.time}`,
        `<p>Здравствуйте, ${u.name}!</p><p>Вы записаны на приём: <b>${d.doctorName}</b> (${d.specialty}), ${d.date} в ${d.time}.</p>
<p>Стоимость: ${d.price} BYN.</p><p><a href="${PUBLIC_URL}/appointments">Мои записи</a></p>`, `appointment:${d.appointmentId}`);
      if (d.sms) enqueue("sms", { to: u.phone, text: `MedBook: вы записаны к ${d.doctorName} ${d.date} в ${d.time}`, userId: u.id }, `appointment:${d.appointmentId}`);
      break;
    }
    // Заключение ЭКГ подписано → целителю и пациенту в колокольчик, пациенту письмо
    case "study.signed": {
      notify(d.assignedTo, `Подписано: ${d.number}`, `/studies/${d.studyId}`);
      notify(d.patientUserId, `Готово заключение ЭКГ ${d.number}`, `/studies/${d.studyId}`);
      const pu = d.patientUserId ? await userOf(d.patientUserId) : undefined;
      if (pu) sendEmail(pu.email, `Готово заключение ЭКГ ${d.number}`,
        `<p>Здравствуйте, ${pu.name}!</p><p>Заключение по вашей ЭКГ ${d.number} готово.</p><p><a href="${PUBLIC_URL}/studies/${d.studyId}">Открыть заключение</a></p>`, `study:${d.studyId}`);
      break;
    }
    case "payment.succeeded":
    case "payment.failed": {
      const ok = e.type === "payment.succeeded";
      push(d.userId, { type: "payment", appointmentId: d.appointmentId, status: ok ? "paid" : "failed" });
      if (ok) {
        notify(d.userId, `Оплата ${d.amount} BYN получена: ${d.doctorName}, ${d.date} ${d.time}`, "/appointments");
        const u = await userOf(d.userId);
        if (u) sendEmail(u.email, `Чек: оплата приёма ${d.amount} BYN`,
          `<p>Здравствуйте, ${u.name}!</p><p>Оплата приёма получена: <b>${d.amount} BYN</b>.</p>
<p>${d.doctorName}, ${d.date} в ${d.time}.</p><p><a href="${PUBLIC_URL}/appointments">Мои записи</a></p>`, `appointment:${d.appointmentId}`);
      }
      break;
    }
    case "email.send": sendEmail(d.to, d.subject, d.html, d.ref ?? null); break;
    case "bell.send": notify(d.userId, d.text, d.link); break;
  }
}

subscribe({
  group: "notifications", topics: [TOPICS.appointments, TOPICS.studies, TOPICS.payments, TOPICS.notifications], db, ...bugs,
  handler: onEvent,
});
log("notifications слушает события: medbook.appointments, medbook.studies, medbook.payments, medbook.notifications, medbook.users");
