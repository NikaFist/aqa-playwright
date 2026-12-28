// Адреса сервиса clinic: /api/doctors (каталог целителей) и /api/appointments (записи на приём).
// Логика та же, что в монолите (medbook/server/routes/doctors.ts, appointments.ts).
// Отличия микросервисной версии:
//   - имя пациента берётся из КОПИИ пользователей (таблица users в clinic.db);
//   - письмо и SMS отправляет не clinic, а notifications — получив событие appointment.created;
//   - статус оплаты — копия: его присылает сервис payments событиями.
import { Router } from "express";
import { db, type Appointment, type Doctor } from "./db.ts";
import { requireAuth, requireRole } from "../../shared/auth.ts";
import { ALL_TIMES, isValidDate, isWeekend, today } from "../../shared/dates.ts";
import { publish } from "../../shared/broker.ts";
import { TOPICS } from "../../shared/topics.ts";
import { flags } from "../../shared/settings.ts";
import type { User } from "../../shared/users.ts";

// ======================= /api/doctors =======================
export const doctorsRouter = Router();

const SORTS: Record<string, (a: Doctor, b: Doctor) => number> = {
  name: (a, b) => a.name.localeCompare(b.name, "ru"),
  "-rating": (a, b) => b.rating - a.rating || a.name.localeCompare(b.name, "ru"),
  price: (a, b) => a.price - b.price || a.name.localeCompare(b.name, "ru"),
  "-price": (a, b) => b.price - a.price || a.name.localeCompare(b.name, "ru"),
  "-experience": (a, b) => b.experience - a.experience || a.name.localeCompare(b.name, "ru"),
};

doctorsRouter.get("/", (req, res) => {
  const search = String(req.query.search ?? "").trim();
  const specialty = String(req.query.specialty ?? "");
  const sort = String(req.query.sort ?? "name");
  const page = Number(req.query.page ?? 1);
  const limit = Number(req.query.limit ?? 6);
  if (!SORTS[sort]) return res.status(400).json({ error: `Неизвестная сортировка. Можно: ${Object.keys(SORTS).join(", ")}` });
  if (!Number.isInteger(page) || page < 1) return res.status(400).json({ error: "page — целое число от 1" });
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) return res.status(400).json({ error: "limit — целое число от 1 до 50" });
  let list = db.prepare("SELECT * FROM doctors").all() as Doctor[];
  if (search) list = list.filter(d => d.name.toLowerCase().includes(search.toLowerCase()));
  if (specialty) list = list.filter(d => d.specialty === specialty);
  list.sort(SORTS[sort]);
  const total = list.length, offset = (page - 1) * limit;
  res.json({ items: list.slice(offset, offset + limit), total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) });
});

doctorsRouter.get("/specialties", (_req, res) => {
  res.json((db.prepare("SELECT DISTINCT specialty FROM doctors ORDER BY specialty").all() as { specialty: string }[]).map(r => r.specialty));
});

doctorsRouter.get("/:id", (req, res) => {
  const doctor = db.prepare("SELECT * FROM doctors WHERE id = ?").get(Number(req.params.id));
  if (!doctor) return res.status(404).json({ error: "Целитель не найден" });
  res.json(doctor);
});

// Свободное время целителя на дату. Специально медленный (0,3–1,5 с) — чтобы учиться ждать правильно
doctorsRouter.get("/:id/slots", async (req, res) => {
  const id = Number(req.params.id);
  const date = req.query.date;
  if (!db.prepare("SELECT id FROM doctors WHERE id = ?").get(id)) return res.status(404).json({ error: "Целитель не найден" });
  if (!isValidDate(date)) return res.status(400).json({ error: "date — дата в формате ГГГГ-ММ-ДД" });
  await new Promise(r => setTimeout(r, 300 + Math.random() * 1200));
  if (isWeekend(date)) return res.json({ date, slots: [] });
  const busy = new Set((db.prepare("SELECT time FROM appointments WHERE doctor_id = ? AND date = ? AND status = 'booked'").all(id, date) as { time: string }[]).map(a => a.time));
  res.json({ date, slots: ALL_TIMES.map(time => ({ time, free: !busy.has(time) })) });
});

// ======================= /api/appointments =======================
export const appointmentsRouter = Router();
appointmentsRouter.use(requireAuth(db, { readThrough: true }));

type Row = Appointment & { doctor_name: string; specialty: string; price: number; patient_name: string };

export const toJson = (a: Row) => ({
  id: a.id, date: a.date, time: a.time, reason: a.reason, sms: !!a.sms, status: a.status,
  smsStatus: a.sms_status, price: a.price,
  payment: a.payment_status ? { status: a.payment_status, amount: a.payment_amount, error: a.payment_error, updatedAt: a.payment_updated_at } : null,
  doctor: { id: a.doctor_id, name: a.doctor_name, specialty: a.specialty },
  patient: { id: a.user_id, name: a.patient_name },
});

// JOIN users — это JOIN с КОПИЕЙ пользователей в своей базе. LEFT JOIN: копия могла ещё не обновиться
export const BASE_SQL = `SELECT a.*, d.name AS doctor_name, d.specialty, d.price, COALESCE(u.name, '—') AS patient_name
  FROM appointments a JOIN doctors d ON d.id = a.doctor_id LEFT JOIN users u ON u.id = a.user_id`;

function visibleRows(user: User) {
  const order = " ORDER BY a.date, a.time";
  if (user.role === "admin") return db.prepare(BASE_SQL + order).all() as Row[];
  if (user.role === "doctor") return db.prepare(BASE_SQL + " WHERE d.user_id = ?" + order).all(user.id) as Row[];
  return db.prepare(BASE_SQL + " WHERE a.user_id = ?" + order).all(user.id) as Row[];
}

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

appointmentsRouter.get("/summary", (req, res) => {
  const now = today();
  const rows = visibleRows(req.user!);
  res.json({ upcoming: rows.filter(a => a.status === "booked" && a.date >= now).length, total: rows.length });
});

appointmentsRouter.get("/export.csv", (req, res) => {
  const rows = visibleRows(req.user!);
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const lines = ["id;date;time;doctor;specialty;status;reason",
    ...rows.map(a => [a.id, a.date, a.time, esc(a.doctor_name), a.specialty, a.status, esc(a.reason)].join(";"))];
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="medbook-zapisi-${today()}.csv"`);
  res.send("﻿" + lines.join("\n"));
});

// POST /api/appointments  { doctorId, date, time, reason, sms }
appointmentsRouter.post("/", requireRole("patient"), (req, res) => {
  const { doctorId, date, time, reason, sms } = req.body ?? {};
  const fields: Record<string, string> = {};
  const doctor = db.prepare("SELECT * FROM doctors WHERE id = ?").get(Number(doctorId)) as Doctor | undefined;
  if (!doctor) fields.doctorId = "Целитель не найден";
  if (!isValidDate(date)) fields.date = "Дата в формате ГГГГ-ММ-ДД";
  else if (date < today()) fields.date = "Нельзя записаться на прошедшую дату";
  else if (isWeekend(date)) fields.date = "В выходные целители не принимают";
  if (!ALL_TIMES.includes(time)) fields.time = "Выберите время из расписания";
  if (typeof reason !== "string" || reason.trim().length < 3) fields.reason = "Опишите причину (минимум 3 символа)";
  else if (reason.length > 200) fields.reason = "Причина — не длиннее 200 символов";
  if (Object.keys(fields).length) return res.status(400).json({ error: "Проверьте поля формы", fields });

  const busy = db.prepare("SELECT id FROM appointments WHERE doctor_id = ? AND date = ? AND time = ? AND status = 'booked'").get(doctor!.id, date, time);
  if (busy) return res.status(409).json({ error: "Это время уже занято. Выберите другое" });

  const wantSms = !!sms && flags.smsNotifications;
  const r = db.prepare("INSERT INTO appointments (user_id, doctor_id, date, time, reason, sms, sms_status) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(req.user!.id, doctor!.id, date, time, reason.trim(), sms ? 1 : 0, wantSms ? "queued" : null);
  const id = Number(r.lastInsertRowid);
  // Главное отличие от монолита: clinic НЕ отправляет письмо и SMS сам. Он сообщает «запись создана»,
  // а notifications, получив событие, поставит письмо и SMS в свою очередь. Запись работает,
  // даже если notifications сейчас лежит, — письмо придёт, когда он поднимется
  publish(TOPICS.appointments, "appointment.created", id, {
    appointmentId: id, userId: req.user!.id, doctorId: doctor!.id, doctorName: doctor!.name, specialty: doctor!.specialty,
    date, time, price: doctor!.price, sms: wantSms,
  });
  const row = db.prepare(BASE_SQL + " WHERE a.id = ?").get(id) as Row;
  res.status(201).json(toJson(row));
});

appointmentsRouter.post("/:id/cancel", (req, res) => {
  const appt = db.prepare("SELECT * FROM appointments WHERE id = ?").get(Number(req.params.id)) as Appointment | undefined;
  if (!appt) return res.status(404).json({ error: "Запись не найдена" });
  if (appt.user_id !== req.user!.id && req.user!.role !== "admin") return res.status(403).json({ error: "Это не ваша запись" });
  if (appt.status !== "booked") return res.status(409).json({ error: "Запись уже отменена или завершена" });
  db.prepare("UPDATE appointments SET status = 'cancelled' WHERE id = ?").run(appt.id);
  publish(TOPICS.appointments, "appointment.cancelled", appt.id, { appointmentId: appt.id, userId: appt.user_id, cancelledBy: req.user!.id });
  res.json({ id: appt.id, status: "cancelled" });
});

appointmentsRouter.post("/:id/complete", requireRole("doctor"), (req, res) => {
  const appt = db.prepare(`SELECT a.* FROM appointments a JOIN doctors d ON d.id = a.doctor_id WHERE a.id = ? AND d.user_id = ?`)
    .get(Number(req.params.id), req.user!.id) as Appointment | undefined;
  if (!appt) return res.status(404).json({ error: "Запись не найдена" });
  if (appt.status !== "booked") return res.status(409).json({ error: "Запись уже отменена или завершена" });
  db.prepare("UPDATE appointments SET status = 'done' WHERE id = ?").run(appt.id);
  res.json({ id: appt.id, status: "done" });
});
