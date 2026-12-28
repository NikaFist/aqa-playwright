// /api/doctors — каталог целителей: поиск, фильтр, сортировка, страницы. Смотреть можно без входа.
import { Router } from "express";
import { db, type Doctor, type Appointment } from "../db.js";
import { ALL_TIMES, isValidDate, isWeekend } from "../dates.js";
import { BUGS } from "../bugs.js";

export const doctorsRouter = Router();

const SORTS: Record<string, (a: Doctor, b: Doctor) => number> = {
  name: (a, b) => a.name.localeCompare(b.name, "ru"),
  "-rating": (a, b) => b.rating - a.rating || a.name.localeCompare(b.name, "ru"),
  price: (a, b) => a.price - b.price || a.name.localeCompare(b.name, "ru"),
  "-price": (a, b) => b.price - a.price || a.name.localeCompare(b.name, "ru"),
  "-experience": (a, b) => b.experience - a.experience || a.name.localeCompare(b.name, "ru"),
};

// GET /api/doctors?search=ива&specialty=Лекарь&sort=-rating&page=1&limit=6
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
  if (search) {
    list = BUGS
      ? list.filter(d => d.name.includes(search))
      : list.filter(d => d.name.toLowerCase().includes(search.toLowerCase()));
  }
  if (specialty) list = list.filter(d => d.specialty === specialty);
  list.sort(SORTS[sort]);

  const total = list.length;
  const offset = BUGS && page > 1 ? (page - 1) * limit + 1 : (page - 1) * limit;
  res.json({ items: list.slice(offset, offset + limit), total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) });
});

doctorsRouter.get("/specialties", (_req, res) => {
  const rows = db.prepare("SELECT DISTINCT specialty FROM doctors ORDER BY specialty").all() as { specialty: string }[];
  res.json(rows.map(r => r.specialty));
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
  const busy = new Set((db.prepare("SELECT time FROM appointments WHERE doctor_id = ? AND date = ? AND status = 'booked'")
    .all(id, date) as Pick<Appointment, "time">[]).map(a => a.time));
  res.json({ date, slots: ALL_TIMES.map(time => ({ time, free: !busy.has(time) })) });
});
