// Сервис clinic (порт 4020): целители и записи на приём.
//
// Слушает события (это пример подписчика — subscribe):
//   medbook.users    — обновить копию пользователей (имя пациента в записях, роль, блокировка);
//   medbook.payments — обновить статус оплаты записи;
//   medbook.sms      — обновить статус SMS-подтверждения.
// Отдаёт другим сервисам (внутреннее API):
//   GET /internal/appointments/:id       — payments проверяет запись перед оплатой;
//   GET /internal/appointments?userId=7  — cardio показывает записи пациента в медкарте.
import express from "express";
import { createService } from "../../shared/service.ts";
import { dbFile } from "../../shared/db.ts";
import { startBroker, subscribe } from "../../shared/broker.ts";
import { TOPICS } from "../../shared/topics.ts";
import { BUGS, TEST_API } from "../../shared/config.ts";
import { resetFlags, resetSettings } from "../../shared/settings.ts";
import { ensureUsersReplica, upsertUser, type UserData } from "../../shared/users.ts";
import { log } from "../../shared/log.ts";
import { db, createTables, seed, type Appointment } from "./db.ts";
import { doctorsRouter, appointmentsRouter, BASE_SQL } from "./routes.ts";
import { now } from "../../shared/dates.ts";

createTables();

const { app, start } = createService("clinic", { dbFile: dbFile("clinic") });
app.use(express.json());
app.use("/api/doctors", doctorsRouter);
app.use("/api/appointments", appointmentsRouter);

// ----- Внутреннее API -----
type Row = Appointment & { doctor_name: string; specialty: string; price: number; patient_name: string };
const internal = (a: Row) => ({
  id: a.id, userId: a.user_id, status: a.status, date: a.date, time: a.time,
  doctor: { id: a.doctor_id, name: a.doctor_name, specialty: a.specialty, price: a.price },
});
app.get("/internal/appointments/:id", (req, res) => {
  const a = db.prepare(BASE_SQL + " WHERE a.id = ?").get(Number(req.params.id)) as Row | undefined;
  if (!a) return res.status(404).json({ error: "Запись не найдена" });
  res.json(internal(a));
});
app.get("/internal/appointments", (req, res) => {
  const rows = db.prepare(BASE_SQL + " WHERE a.user_id = ? ORDER BY a.date DESC").all(Number(req.query.userId)) as Row[];
  res.json(rows.map(internal));
});

if (TEST_API) {
  app.post("/internal/test/reset", async (_req, res) => {
    await seed(); resetFlags(); resetSettings();
    res.status(204).end();
  });
}

await startBroker("clinic", db);
start();

// Пустая база (первый запуск) → тестовые данные. Для них нужен auth — ждём, пока поднимется
if (!(db.prepare("SELECT COUNT(*) AS n FROM doctors").get() as { n: number }).n) {
  for (;;) { try { await seed(); break; } catch { await new Promise(r => setTimeout(r, 1000)); } }
}
await ensureUsersReplica(db);

// ----- Подписки на события -----
subscribe({
  group: "clinic", topics: [TOPICS.users], db,
  handler: m => {
    const { user, changes } = m.envelope!.data as { user: UserData; changes?: (keyof UserData)[] };
    const fields = BUGS && m.envelope!.type === "user.updated"
      ? (Object.keys(user) as (keyof UserData)[]).filter(k => k !== "name") : undefined;
    upsertUser(db, user, fields);
    log(`копия пользователя ${user.id} обновлена (${m.envelope!.type}${changes ? `: ${changes.join(", ")}` : ""})`);
  },
});

subscribe({
  group: "clinic", topics: [TOPICS.payments, TOPICS.sms], db,
  handler: m => {
    const e = m.envelope!;
    const d = e.data as { appointmentId: number; amount?: number; reason?: string | null; status?: string };
    if (e.type === "payment.created") {
      db.prepare("UPDATE appointments SET payment_status = 'pending', payment_amount = ?, payment_error = NULL, payment_updated_at = ? WHERE id = ?").run(d.amount ?? null, now(), d.appointmentId);
    } else if (e.type === "payment.succeeded" || e.type === "payment.failed") {
      const ok = e.type === "payment.succeeded";
      db.prepare("UPDATE appointments SET payment_status = ?, payment_amount = ?, payment_error = ?, payment_updated_at = ? WHERE id = ?")
        .run(ok ? "paid" : "failed", d.amount ?? null, ok ? null : d.reason ?? null, now(), d.appointmentId);
    } else if (e.type === "sms.status") {
      db.prepare("UPDATE appointments SET sms_status = ? WHERE id = ?").run(d.status ?? null, d.appointmentId);
    }
    log(`запись ${d.appointmentId}: ${e.type}`);
  },
});
