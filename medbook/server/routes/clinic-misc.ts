// Небольшие части кардио-модуля: уведомления, аппараты, журнал действий, дашборд заведующей
import { Router } from "express";
import { db, type Device, type Study, type User } from "../db.js";
import { requireAuth, requireRole } from "../auth.js";
import { requireStaff, audit, paging, isCardiologist } from "../clinic.js";
import { isValidDate, now, today } from "../dates.js";
import { BUGS } from "../bugs.js";

// ---------- /api/notifications ----------
export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);

type Note = { id: number; text: string; link: string | null; read: number; created_at: string };
const noteJson = (n: Note) => ({ id: n.id, text: n.text, link: n.link, read: !!n.read, createdAt: n.created_at });

notificationsRouter.get("/", (req, res) => {
  const items = db.prepare("SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 30").all(req.user!.id) as Note[];
  const unread = (db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read = 0").get(req.user!.id) as { n: number }).n;
  res.json({ items: items.map(noteJson), unread });
});

notificationsRouter.post("/read-all", (req, res) => {
  if (BUGS) db.prepare("UPDATE notifications SET read = 1 WHERE id = (SELECT MAX(id) FROM notifications WHERE user_id = ? AND read = 0)").run(req.user!.id);
  else db.prepare("UPDATE notifications SET read = 1 WHERE user_id = ?").run(req.user!.id);
  res.status(204).end();
});

notificationsRouter.post("/:id/read", (req, res) => {
  const r = db.prepare("UPDATE notifications SET read = 1 WHERE id = ? AND user_id = ?").run(Number(req.params.id), req.user!.id);
  if (!r.changes) return res.status(404).json({ error: "Уведомление не найдено" });
  res.status(204).end();
});

// ---------- /api/devices ----------
export const devicesRouter = Router();
devicesRouter.use(requireAuth);

const deviceJson = (d: Device) => ({ id: d.id, name: d.name, serial: d.serial, room: d.room, active: !!d.active });

devicesRouter.get("/", requireStaff, (_req, res) => {
  res.json((db.prepare("SELECT * FROM devices ORDER BY name").all() as Device[]).map(deviceJson));
});

function deviceFields(b: Record<string, unknown>, partial: boolean) {
  const f: Record<string, string> = {};
  const has = (k: string) => !partial || k in b;
  if (has("name") && (typeof b.name !== "string" || b.name.trim().length < 3 || b.name.trim().length > 60)) f.name = "Название — от 3 до 60 символов";
  if (has("serial") && (typeof b.serial !== "string" || !/^[A-Z0-9-]{4,20}$/.test(b.serial))) f.serial = "Серийный номер — 4–20 символов: заглавные латинские буквы, цифры, дефис";
  if (has("room") && (typeof b.room !== "string" || !b.room.trim())) f.room = "Укажите кабинет";
  if ("active" in b && typeof b.active !== "boolean") f.active = "active: true или false";
  return f;
}

devicesRouter.post("/", requireRole("admin"), (req, res) => {
  const b = req.body ?? {};
  const fields = deviceFields(b, false);
  if (Object.keys(fields).length) return res.status(400).json({ error: "Проверьте поля формы", fields });
  if (db.prepare("SELECT id FROM devices WHERE serial = ?").get(b.serial)) return res.status(409).json({ error: "Аппарат с таким серийным номером уже есть", fields: { serial: "Уже занят" } });
  const r = db.prepare("INSERT INTO devices (name, serial, room, active) VALUES (?, ?, ?, 1)").run(b.name.trim(), b.serial, b.room.trim());
  audit(req.user!.id, "device.create", "device", Number(r.lastInsertRowid), b.serial);
  res.status(201).json(deviceJson(db.prepare("SELECT * FROM devices WHERE id = ?").get(Number(r.lastInsertRowid)) as Device));
});

devicesRouter.patch("/:id", requireRole("admin"), (req, res) => {
  const d = db.prepare("SELECT * FROM devices WHERE id = ?").get(Number(req.params.id)) as Device | undefined;
  if (!d) return res.status(404).json({ error: "Аппарат не найден" });
  const b = req.body ?? {};
  const fields = deviceFields(b, true);
  if (Object.keys(fields).length) return res.status(400).json({ error: "Проверьте поля формы", fields });
  if ("serial" in b && db.prepare("SELECT id FROM devices WHERE serial = ? AND id <> ?").get(b.serial, d.id)) return res.status(409).json({ error: "Аппарат с таким серийным номером уже есть" });
  db.prepare("UPDATE devices SET name = ?, serial = ?, room = ?, active = ? WHERE id = ?").run(
    "name" in b ? b.name.trim() : d.name, "serial" in b ? b.serial : d.serial,
    "room" in b ? b.room.trim() : d.room, "active" in b ? (b.active ? 1 : 0) : d.active, d.id);
  audit(req.user!.id, "device.update", "device", d.id, Object.keys(b).join(", "));
  res.json(deviceJson(db.prepare("SELECT * FROM devices WHERE id = ?").get(d.id) as Device));
});

// ---------- /api/audit ----------
// GET /api/audit?action=study.sign&entity=study&user=7&from=…&to=…&page=1&size=50
export const auditRouter = Router();
auditRouter.use(requireAuth, requireRole("admin", "head"));

auditRouter.get("/", (req, res) => {
  const pg = paging(req.query, 50);
  if ("error" in pg) return res.status(400).json({ error: pg.error });
  const q = req.query as Record<string, string | undefined>;
  if (q.from && !isValidDate(q.from)) return res.status(400).json({ error: "from — дата ГГГГ-ММ-ДД" });
  if (q.to && !isValidDate(q.to)) return res.status(400).json({ error: "to — дата ГГГГ-ММ-ДД" });
  const where: string[] = [], args: (string | number)[] = [];
  if (q.action) { where.push("a.action = ?"); args.push(q.action); }
  if (q.entity) { where.push("a.entity = ?"); args.push(q.entity); }
  if (q.user) { where.push("a.user_id = ?"); args.push(Number(q.user)); }
  if (q.from) { where.push("substr(a.created_at, 1, 10) >= ?"); args.push(q.from); }
  if (q.to) { where.push("substr(a.created_at, 1, 10) <= ?"); args.push(q.to); }
  const sql = `FROM audit a LEFT JOIN users u ON u.id = a.user_id ${where.length ? "WHERE " + where.join(" AND ") : ""}`;
  const total = (db.prepare(`SELECT COUNT(*) AS n ${sql}`).get(...args) as { n: number }).n;
  const rows = db.prepare(`SELECT a.*, u.name AS user_name ${sql} ORDER BY a.id DESC LIMIT ? OFFSET ?`).all(...args, pg.size, pg.offset) as
    { id: number; action: string; entity: string; entity_id: number | null; details: string; created_at: string; user_name: string | null }[];
  const actions = (db.prepare("SELECT DISTINCT action FROM audit ORDER BY action").all() as { action: string }[]).map(r => r.action);
  res.json({
    items: rows.map(r => ({ id: r.id, action: r.action, entity: r.entity, entityId: r.entity_id, details: r.details, at: r.created_at, user: r.user_name })),
    total, page: pg.page, size: pg.size, pages: Math.max(1, Math.ceil(total / pg.size)), actions,
  });
});

// ---------- /api/dashboard ----------
export const dashboardRouter = Router();
dashboardRouter.use(requireAuth, requireRole("head", "admin"));

dashboardRouter.get("/", (_req, res) => {
  const all = db.prepare("SELECT * FROM studies").all() as Study[];
  const t = now(), day = today();
  const open = all.filter(s => s.status !== "signed" && s.status !== "cancelled");
  const byStatus: Record<string, number> = { new: 0, in_progress: 0, review: 0, signed: 0, cancelled: 0 };
  for (const s of all) byStatus[s.status]++;
  const cardios = (db.prepare("SELECT * FROM users WHERE role = 'doctor'").all() as User[]).filter(isCardiologist);
  const signed30 = all.filter(s => s.signed_at && s.signed_at.slice(0, 10) >= daysAgo(30));
  const hours = signed30.map(s => (new Date(s.signed_at!).getTime() - new Date(s.created_at).getTime()) / 3600_000);
  res.json({
    byStatus,
    overdue: open.filter(s => s.due_at < t).length,
    citoOpen: open.filter(s => s.priority === "cito").length,
    signedToday: all.filter(s => s.signed_at?.slice(0, 10) === day).length,
    avgTurnaroundHours: hours.length ? Math.round((hours.reduce((a, b) => a + b, 0) / hours.length) * 10) / 10 : null,
    doctors: cardios.map(d => ({
      id: d.id, name: d.name,
      inProgress: open.filter(s => s.assigned_to === d.id && s.status === "in_progress").length,
      review: open.filter(s => s.assigned_to === d.id && s.status === "review").length,
      overdue: open.filter(s => s.assigned_to === d.id && s.due_at < t).length,
      signed30: signed30.filter(s => s.assigned_to === d.id).length,
    })),
    // Сколько исследований поступило за последние 14 дней — для графика
    perDay: Array.from({ length: 14 }, (_, i) => {
      const d = daysAgo(13 - i);
      return { date: d, count: all.filter(s => s.created_at.slice(0, 10) === d).length };
    }),
  });
});

function daysAgo(n: number) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  const p = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
