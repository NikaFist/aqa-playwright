// /api/appointments — записи к целителю. Только для вошедших.
// Пациент видит свои записи, целитель — записи к себе, смотритель — все.
import { Router } from "express";
import { db, type Appointment, type Doctor } from "../db.js";
import { requireAuth, requireRole } from "../auth.js";
import { ALL_TIMES, isValidDate, isWeekend, today } from "../dates.js";
import { BUGS } from "../bugs.js";
import { enqueue, sendEmail } from "../jobs.js";
import { publish, TOPICS } from "../integrations/events.js";
import { flags, APP_URL } from "../integrations/config.js";
import { lastPayment, paymentJson } from "./payments.js";

export const appointmentsRouter = Router();
appointmentsRouter.use(requireAuth);

type Row = Appointment & { doctor_name: string; specialty: string; price: number; patient_name: string };

const toJson = (a: Row) => ({
  id: a.id, date: a.date, time: a.time, reason: a.reason, sms: !!a.sms, status: a.status,
  smsStatus: a.sms_status, price: a.price, payment: paymentJson(lastPayment(a.id)),
  doctor: { id: a.doctor_id, name: a.doctor_name, specialty: a.specialty },
  patient: { id: a.user_id, name: a.patient_name },
});

function visibleRows(user: Express.Request["user"] & {}) {
  const base = `SELECT a.*, d.name AS doctor_name, d.specialty, d.price, u.name AS patient_name
    FROM appointments a JOIN doctors d ON d.id = a.doctor_id JOIN users u ON u.id = a.user_id`;
  const order = " ORDER BY a.date, a.time";
  if (user.role === "admin") return db.prepare(base + order).all() as Row[];
  if (user.role === "doctor") return db.prepare(base + " WHERE d.user_id = ?" + order).all(user.id) as Row[];
  return db.prepare(base + " WHERE a.user_id = ?" + order).all(user.id) as Row[];
}

// GET /api/appointments?status=upcoming|past|cancelled
appointmentsRouter.get("/", (req, res) => {
  const status = String(req.query.status ?? "");
  const now = today();
  let rows = visibleRows(req.user!);
  if (status === "upcoming") rows = rows.filter(a => a.status === "booked" && a.date >= now);
  else if (status === "past") rows = rows.filter(a => a.status === "done" || (a.status === "booked" && a.date < now));
  else if (status === "cancelled") rows = rows.filter(a => a.status === "cancelled");
  else if (status) return res.status(400).json({ error: "status: upcoming, past или cancelled" });
  res.json(rows.map(toJson));
});

// Сводка для главной страницы
appointmentsRouter.get("/summary", (req, res) => {
  const now = today();
  const rows = visibleRows(req.user!);
  const upcoming = BUGS
    ? rows.filter(a => a.date >= now).length
    : rows.filter(a => a.status === "booked" && a.date >= now).length;
  res.json({ upcoming, total: rows.length });
});

// Выгрузка в CSV — файл скачивается
appointmentsRouter.get("/export.csv", (req, res) => {
  const rows = visibleRows(req.user!);
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const lines = ["id;date;time;doctor;specialty;status;reason",
    ...rows.map(a => [a.id, a.date, a.time, esc(a.doctor_name), a.specialty, a.status, esc(a.reason)].join(";"))];
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="medbook-zapisi-${today()}.csv"`);
  res.send("﻿" + lines.join("\n")); // ﻿ — чтобы Excel понял кириллицу
});

// POST /api/appointments  { doctorId, date, time, reason, sms }
appointmentsRouter.post("/", requireRole("patient"), (req, res) => {
  const { doctorId, date, time, reason, sms } = req.body ?? {};
  const fields: Record<string, string> = {};
  const doctor = db.prepare("SELECT * FROM doctors WHERE id = ?").get(Number(doctorId)) as Doctor | undefined;
  if (!doctor) fields.doctorId = "Целитель не найден";
  if (!isValidDate(date)) fields.date = "Дата в формате ГГГГ-ММ-ДД";
  else if (!BUGS && date < today()) fields.date = "Нельзя записаться на прошедшую дату";
  else if (isWeekend(date)) fields.date = "В выходные целители не принимают";
  if (!ALL_TIMES.includes(time)) fields.time = "Выберите время из расписания";
  if (typeof reason !== "string" || reason.trim().length < 3) fields.reason = "Опишите причину (минимум 3 символа)";
  else if (reason.length > 200) fields.reason = "Причина — не длиннее 200 символов";
  if (Object.keys(fields).length) return res.status(400).json({ error: "Проверьте поля формы", fields });

  const busy = db.prepare("SELECT id FROM appointments WHERE doctor_id = ? AND date = ? AND time = ? AND status = 'booked'")
    .get(doctor!.id, date, time);
  if (busy) return res.status(409).json({ error: "Это время уже занято. Выберите другое" });

  const r = db.prepare("INSERT INTO appointments (user_id, doctor_id, date, time, reason, sms) VALUES (?, ?, ?, ?, ?, ?)")
    .run(req.user!.id, doctor!.id, date, time, reason.trim(), sms ? 1 : 0);
  const id = Number(r.lastInsertRowid);
  const u = req.user!;
  // Дальше — «потом», через очередь: письмо-подтверждение и SMS (если просили и фича включена)
  sendEmail(u.email, `Вы записаны: ${doctor!.name}, ${date} ${time}`,
    `<p>Здравствуйте, ${u.name}!</p><p>Вы записаны на приём: <b>${doctor!.name}</b> (${doctor!.specialty}), ${date} в ${time}.</p>
<p>Стоимость: ${doctor!.price} BYN.</p><p><a href="${APP_URL}/appointments">Мои записи</a></p>`, `appointment:${id}`);
  if (sms && flags.smsNotifications) {
    enqueue("sms", { to: u.phone, text: `MedBook: вы записаны к ${doctor!.name} ${date} в ${time}` }, `appointment:${id}`);
    db.prepare("UPDATE appointments SET sms_status = 'queued' WHERE id = ?").run(id);
  }
  publish(TOPICS.appointments, "appointment.created", id, { appointmentId: id, userId: u.id, doctorId: doctor!.id, date, time, price: doctor!.price });
  const row = visibleRows(u).find(a => a.id === id)!;
  res.status(201).json(toJson(row));
});

// POST /api/appointments/:id/cancel — отменить можно только свою будущую запись
appointmentsRouter.post("/:id/cancel", (req, res) => {
  const appt = db.prepare("SELECT * FROM appointments WHERE id = ?").get(Number(req.params.id)) as Appointment | undefined;
  if (!appt) return res.status(404).json({ error: "Запись не найдена" });
  const own = appt.user_id === req.user!.id || req.user!.role === "admin";
  if (!own && !BUGS) return res.status(403).json({ error: "Это не ваша запись" });
  if (appt.status !== "booked") return res.status(409).json({ error: "Запись уже отменена или завершена" });
  db.prepare("UPDATE appointments SET status = 'cancelled' WHERE id = ?").run(appt.id);
  publish(TOPICS.appointments, "appointment.cancelled", appt.id, { appointmentId: appt.id, userId: appt.user_id, cancelledBy: req.user!.id });
  res.json({ id: appt.id, status: "cancelled" });
});

// POST /api/appointments/:id/complete — целитель отмечает, что приём прошёл
appointmentsRouter.post("/:id/complete", requireRole("doctor"), (req, res) => {
  const appt = db.prepare(`SELECT a.* FROM appointments a JOIN doctors d ON d.id = a.doctor_id
    WHERE a.id = ? AND d.user_id = ?`).get(Number(req.params.id), req.user!.id) as Appointment | undefined;
  if (!appt) return res.status(404).json({ error: "Запись не найдена" });
  if (appt.status !== "booked") return res.status(409).json({ error: "Запись уже отменена или завершена" });
  db.prepare("UPDATE appointments SET status = 'done' WHERE id = ?").run(appt.id);
  res.json({ id: appt.id, status: "done" });
});
