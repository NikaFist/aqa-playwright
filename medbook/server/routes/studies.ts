// /api/studies — исследования ЭКГ. Самый большой модуль приложения.
//
// Путь исследования:
//   сестра-травница загружает ЭКГ → new
//   сердцевед берёт в работу → in_progress (ставит метки, разбирает находки ИИ, пишет заключение)
//   сердцевед отправляет на проверку → review
//   заведующая подписывает → signed (пациент получает уведомление и видит отчёт)
//                или возвращает с комментарием → in_progress
//   заведующая делает поправку подписанного → in_progress (старая версия сохраняется)
//   сестра-травница / заведующая / смотритель отменяют новое исследование → cancelled
import { Router } from "express";
import multer from "multer";
import { db, type Study, type User, type Patient, type Finding, type Marker, type Conclusion, type Priority, type Device } from "../db.js";
import { requireAuth, requireRole } from "../auth.js";
import {
  requireEcgAccess, isCardiologist, isEcgStaff, audit, notify, studyNumber, SLA_HOURS, paging, settings,
  RHYTHMS, CONCLUSION_FINDINGS, STUDY_STATUS_NAMES, PRIORITY_NAMES,
} from "../clinic.js";
import { analyze, parseSignal, FS } from "../ecg.js";
import { now, hoursFrom, stamp, isValidDate } from "../dates.js";
import { BUGS } from "../bugs.js";
import { sendEmail } from "../jobs.js";
import { publish, TOPICS } from "../integrations/events.js";
import { APP_URL } from "../integrations/config.js";

export const studiesRouter = Router();
studiesRouter.use(requireAuth, requireEcgAccess);

const PRIORITIES: Priority[] = ["cito", "urgent", "routine"];
const MARKER_TYPES = ["P", "QRS", "T", "PVC", "AF", "artifact"];

export function dueFor(priority: Priority, created: string) {
  const hours = BUGS && priority === "urgent" ? SLA_HOURS.routine : SLA_HOURS[priority];
  return hoursFrom(created, hours);
}

const isOpen = (s: Study) => s.status !== "signed" && s.status !== "cancelled";
const isOverdue = (s: Study) => isOpen(s) && s.due_at < now();

const userName = (id: number | null) =>
  id ? (db.prepare("SELECT id, name FROM users WHERE id = ?").get(id) as { id: number; name: string } | undefined) ?? null : null;

// Пока «ИИ думает», статус pending. Как только время вышло — считаем находки и сохраняем
export function refreshAi(s: Study): Study {
  if (s.ai_status !== "pending" || !s.ai_ready_at || s.ai_ready_at > now()) return s;
  const result = analyze(JSON.parse(s.signal), s.fs);
  if (result.ok) {
    const add = db.prepare("INSERT INTO ai_findings (study_id, code, label, confidence, start_ms, end_ms) VALUES (?, ?, ?, ?, ?, ?)");
    for (const f of result.findings) add.run(s.id, f.code, f.label, f.confidence, f.startMs, f.endMs);
  }
  db.prepare("UPDATE studies SET ai_status = ?, ai_hr = ? WHERE id = ?").run(result.ok ? "ready" : "failed", result.hr, s.id);
  return db.prepare("SELECT * FROM studies WHERE id = ?").get(s.id) as Study;
}

function load(id: number) {
  const s = db.prepare("SELECT * FROM studies WHERE id = ?").get(id) as Study | undefined;
  return s ? refreshAi(s) : undefined;
}

// Может ли пользователь видеть исследование
function canSee(u: User, s: Study) {
  if (isEcgStaff(u)) return true;
  const own = db.prepare("SELECT id FROM patients WHERE id = ? AND user_id = ?").get(s.patient_id, u.id);
  if (!own) return false;
  return BUGS ? true : s.status === "signed";
}

function permissions(u: User, s: Study) {
  const assignee = s.assigned_to === u.id;
  const cardio = isCardiologist(u);
  return {
    take: cardio && s.status === "new",
    edit: assignee && s.status === "in_progress",
    submit: assignee && s.status === "in_progress",
    sign: u.role === "head" && s.status === "review",
    return: u.role === "head" && s.status === "review",
    amend: u.role === "head" && s.status === "signed",
    assign: u.role === "head" && isOpen(s),
    cancel: ["nurse", "head", "admin"].includes(u.role) && s.status === "new",
    report: s.status === "signed",
  };
}

type ListRow = Study & { p_name: string; p_mrn: string; p_birth: string | null };

function listItem(s: ListRow) {
  return {
    id: s.id, number: s.number, priority: s.priority, status: s.status,
    patient: { id: s.patient_id, name: s.p_name, mrn: s.p_mrn },
    assignee: userName(s.assigned_to), createdAt: s.created_at, dueAt: s.due_at,
    overdue: isOverdue(s), aiStatus: s.ai_status,
  };
}

function conclusionJson(c: Conclusion | undefined) {
  if (!c) return null;
  return {
    version: c.version, rhythm: c.rhythm, hr: c.hr, pr: c.pr, qrs: c.qrs, qt: c.qt,
    findings: JSON.parse(c.findings) as string[], text: c.text, author: userName(c.author_id),
    updatedAt: c.updated_at, reviewComment: c.review_comment,
  };
}

function fullJson(u: User, s: Study) {
  const p = db.prepare("SELECT * FROM patients WHERE id = ?").get(s.patient_id) as Patient;
  const d = db.prepare("SELECT * FROM devices WHERE id = ?").get(s.device_id) as Device;
  const findings = db.prepare("SELECT * FROM ai_findings WHERE study_id = ? ORDER BY id").all(s.id) as Finding[];
  const markers = db.prepare("SELECT * FROM markers WHERE study_id = ? ORDER BY time_ms").all(s.id) as Marker[];
  const c = db.prepare("SELECT * FROM conclusions WHERE study_id = ?").get(s.id) as Conclusion | undefined;
  const versions = (db.prepare("SELECT COUNT(*) AS n FROM conclusion_versions WHERE study_id = ?").get(s.id) as { n: number }).n;
  return {
    id: s.id, number: s.number, priority: s.priority, status: s.status, comment: s.comment, cancelReason: s.cancel_reason,
    patient: { id: p.id, name: p.full_name, mrn: p.mrn, birthDate: p.birth_date, sex: p.sex },
    device: { id: d.id, name: d.name, room: d.room },
    uploadedBy: userName(s.uploaded_by), assignee: userName(s.assigned_to), signedBy: userName(s.signed_by),
    createdAt: s.created_at, dueAt: s.due_at, signedAt: s.signed_at, overdue: isOverdue(s),
    ai: { status: s.ai_status, hr: s.ai_hr },
    findings: findings.map(f => ({ id: f.id, code: f.code, label: f.label, confidence: f.confidence, startMs: f.start_ms, endMs: f.end_ms, decision: f.decision })),
    markers: markers.map(m => ({ id: m.id, type: m.type, timeMs: m.time_ms, author: userName(m.author_id) })),
    conclusion: conclusionJson(c),
    signedVersions: versions,
    can: permissions(u, s),
  };
}

// ---------- Список ----------
// GET /api/studies?status=new,in_progress&priority=cito&assigned=me|none&search=…&from=2026-12-01&to=2026-12-22
//                 &overdue=1&sort=-created|created|due|priority&page=1&size=20
studiesRouter.get("/", (req, res) => {
  const u = req.user!;
  const pg = paging(req.query);
  if ("error" in pg) return res.status(400).json({ error: pg.error });
  const q = req.query as Record<string, string | undefined>;

  const sorts: Record<string, (a: ListRow, b: ListRow) => number> = {
    "-created": (a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id,
    created: (a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id,
    due: (a, b) => a.due_at.localeCompare(b.due_at) || a.id - b.id,
    priority: (a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) || a.due_at.localeCompare(b.due_at),
  };
  const sort = q.sort ?? "-created";
  if (!sorts[sort]) return res.status(400).json({ error: `sort: ${Object.keys(sorts).join(", ")}` });
  const statuses = q.status ? q.status.split(",") : [];
  if (statuses.some(s => !(s in STUDY_STATUS_NAMES))) return res.status(400).json({ error: `status: ${Object.keys(STUDY_STATUS_NAMES).join(", ")}` });
  if (q.priority && !PRIORITIES.includes(q.priority as Priority)) return res.status(400).json({ error: "priority: cito, urgent или routine" });
  if (q.from && !isValidDate(q.from)) return res.status(400).json({ error: "from — дата ГГГГ-ММ-ДД" });
  if (q.to && !isValidDate(q.to)) return res.status(400).json({ error: "to — дата ГГГГ-ММ-ДД" });

  let rows = db.prepare(`SELECT s.*, p.full_name AS p_name, p.mrn AS p_mrn, p.birth_date AS p_birth, p.user_id AS p_user
    FROM studies s JOIN patients p ON p.id = s.patient_id`).all() as (ListRow & { p_user: number | null })[];

  if (!isEcgStaff(u)) rows = rows.filter(s => s.p_user === u.id && s.status === "signed");
  rows = rows.map(s => ({ ...refreshAi(s), p_name: s.p_name, p_mrn: s.p_mrn, p_birth: s.p_birth, p_user: s.p_user }));

  if (statuses.length) rows = rows.filter(s => statuses.includes(s.status));
  if (q.priority) rows = rows.filter(s => s.priority === q.priority);
  if (q.assigned === "me") rows = rows.filter(s => s.assigned_to === u.id);
  else if (q.assigned === "none") rows = rows.filter(s => s.assigned_to === null);
  else if (q.assigned) rows = rows.filter(s => s.assigned_to === Number(q.assigned));
  if (q.search?.trim()) {
    const needle = q.search.trim().toLowerCase();
    rows = rows.filter(s => [s.number, s.p_name, s.p_mrn].some(v => v.toLowerCase().includes(needle)));
  }
  if (q.from) rows = rows.filter(s => s.created_at.slice(0, 10) >= q.from!);
  if (q.to) rows = rows.filter(s => BUGS ? s.created_at.slice(0, 10) < q.to! : s.created_at.slice(0, 10) <= q.to!);
  if (q.overdue === "1") rows = rows.filter(isOverdue);

  rows.sort(sorts[sort]);
  const total = rows.length;
  res.json({
    items: rows.slice(pg.offset, pg.offset + pg.size).map(listItem),
    total, page: pg.page, size: pg.size, pages: Math.max(1, Math.ceil(total / pg.size)),
  });
});

// Счётчики для вкладок списка
studiesRouter.get("/counters", (req, res) => {
  const u = req.user!;
  if (!isEcgStaff(u)) return res.status(403).json({ error: "Недостаточно прав" });
  const rows = (db.prepare("SELECT * FROM studies").all() as Study[]);
  res.json({
    queue: rows.filter(s => s.status === "new").length,
    mine: rows.filter(s => s.assigned_to === u.id && s.status === "in_progress").length,
    review: rows.filter(s => s.status === "review").length,
    overdue: rows.filter(isOverdue).length,
  });
});

// ---------- Загрузка ----------
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });

// POST /api/studies (multipart/form-data): file, patientId, deviceId, priority, comment
studiesRouter.post("/", requireRole("nurse", "admin"), (req, res, next) => {
  upload.single("file")(req, res, err => {
    if (err) return res.status(400).json({ error: err.code === "LIMIT_FILE_SIZE" ? "Файл больше 2 МБ" : "Не удалось принять файл" });
    next();
  });
}, (req, res) => {
  const { patientId, deviceId, priority, comment } = req.body ?? {};
  const fields: Record<string, string> = {};
  const patient = db.prepare("SELECT * FROM patients WHERE id = ?").get(Number(patientId)) as Patient | undefined;
  if (!patient) fields.patientId = "Выберите пациента";
  const device = db.prepare("SELECT * FROM devices WHERE id = ?").get(Number(deviceId)) as Device | undefined;
  if (!device) fields.deviceId = "Выберите аппарат";
  else if (!device.active) fields.deviceId = "Аппарат выведен из работы";
  if (!PRIORITIES.includes(priority)) fields.priority = "Выберите срочность";
  if (comment && String(comment).length > 500) fields.comment = "Комментарий — не длиннее 500 символов";
  let samples: number[] | undefined;
  if (!req.file) fields.file = "Прикрепите файл ЭКГ";
  else if (!/\.(csv|json|txt)$/i.test(req.file.originalname)) fields.file = "Нужен файл .csv, .json или .txt";
  else {
    const parsed = parseSignal(req.file.buffer.toString("utf-8"));
    if (parsed.error) fields.file = parsed.error;
    samples = parsed.samples;
  }
  if (Object.keys(fields).length) return res.status(400).json({ error: "Проверьте поля формы", fields });

  const created = now();
  const readyAt = stamp(new Date(Date.now() + settings.aiDelayMs));
  const r = db.prepare(`INSERT INTO studies (patient_id, device_id, uploaded_by, priority, comment, fs, signal, ai_ready_at, created_at, due_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(patient!.id, device!.id, req.user!.id, priority, comment || null, FS, JSON.stringify(samples), readyAt, created, dueFor(priority, created));
  const id = Number(r.lastInsertRowid);
  const number = studyNumber(id, created);
  db.prepare("UPDATE studies SET number = ? WHERE id = ?").run(number, id);
  audit(req.user!.id, "study.create", "study", id, `${number}, ${PRIORITY_NAMES[priority as Priority]}`);
  if (priority !== "routine") {
    const cardios = db.prepare(`SELECT u.id FROM users u JOIN doctors d ON d.user_id = u.id
      WHERE u.role = 'doctor' AND d.specialty = 'Сердцевед' AND u.blocked = 0`).all() as { id: number }[];
    for (const c of cardios) notify(c.id, `Новое исследование ${number}: ${PRIORITY_NAMES[priority as Priority]}`, `/studies/${id}`);
  }
  res.status(201).json(fullJson(req.user!, load(id)!));
});

// ---------- Одно исследование ----------
function withStudy(handler: (req: import("express").Request, res: import("express").Response, s: Study) => unknown) {
  return (req: import("express").Request, res: import("express").Response) => {
    const s = load(Number(req.params.id));
    if (!s || !canSee(req.user!, s)) return res.status(404).json({ error: "Исследование не найдено" });
    return handler(req, res, s);
  };
}
const deny = (res: import("express").Response, text = "Недостаточно прав") => res.status(403).json({ error: text });
const conflict = (res: import("express").Response, text: string) => res.status(409).json({ error: text });

studiesRouter.get("/:id", withStudy((req, res, s) => res.json(fullJson(req.user!, s))));

// Сам сигнал отдельно: он большой, а для списка и шапки не нужен
studiesRouter.get("/:id/signal", withStudy((_req, res, s) => res.json({ fs: s.fs, samples: JSON.parse(s.signal) })));

studiesRouter.get("/:id/history", withStudy((req, res, s) => {
  if (!isEcgStaff(req.user!)) return deny(res);
  const events = db.prepare(`SELECT a.*, u.name AS user_name FROM audit a LEFT JOIN users u ON u.id = a.user_id
    WHERE a.entity = 'study' AND a.entity_id = ? ORDER BY a.id`).all(s.id) as { id: number; action: string; details: string; created_at: string; user_name: string | null }[];
  const versions = db.prepare(`SELECT v.*, u.name AS signer FROM conclusion_versions v JOIN users u ON u.id = v.signed_by
    WHERE v.study_id = ? ORDER BY v.id`).all(s.id) as { id: number; data: string; signer: string; signed_at: string; amend_reason: string | null }[];
  res.json({
    events: events.map(e => ({ id: e.id, action: e.action, details: e.details, at: e.created_at, user: e.user_name })),
    versions: versions.map((v, i) => ({ number: i + 1, signedBy: v.signer, signedAt: v.signed_at, amendReason: v.amend_reason, conclusion: JSON.parse(v.data) })),
  });
}));

// Взять в работу
studiesRouter.post("/:id/take", withStudy((req, res, s) => {
  const u = req.user!;
  if (!isCardiologist(u)) return deny(res, "Брать исследования в работу может только сердцевед");
  const takenByOther = s.status === "in_progress" && s.assigned_to !== u.id;
  if (s.status !== "new" && !(BUGS && takenByOther)) {
    return conflict(res, s.assigned_to && s.assigned_to !== u.id
      ? `Исследование уже взял в работу ${userName(s.assigned_to)?.name}` : "Исследование нельзя взять в работу в этом статусе");
  }
  db.prepare("UPDATE studies SET status = 'in_progress', assigned_to = ? WHERE id = ?").run(u.id, s.id);
  audit(u.id, "study.take", "study", s.id, s.number);
  res.json(fullJson(u, load(s.id)!));
}));

// Назначить другого целителя (заведующая)
studiesRouter.post("/:id/assign", requireRole("head"), withStudy((req, res, s) => {
  if (!isOpen(s)) return conflict(res, "Закрытое исследование переназначить нельзя");
  const doctor = db.prepare("SELECT * FROM users WHERE id = ?").get(Number(req.body?.doctorId)) as User | undefined;
  if (!doctor || !isCardiologist(doctor) || doctor.blocked) return res.status(400).json({ error: "Выберите сердцеведа", fields: { doctorId: "Выберите сердцеведа" } });
  const status = s.status === "new" ? "in_progress" : s.status;
  db.prepare("UPDATE studies SET assigned_to = ?, status = ? WHERE id = ?").run(doctor.id, status, s.id);
  audit(req.user!.id, "study.assign", "study", s.id, `→ ${doctor.name}`);
  notify(doctor.id, `Вам назначено исследование ${s.number}`, `/studies/${s.id}`);
  res.json(fullJson(req.user!, load(s.id)!));
}));

studiesRouter.post("/:id/cancel", requireRole("nurse", "head", "admin"), withStudy((req, res, s) => {
  if (s.status !== "new") return conflict(res, "Отменить можно только новое исследование");
  const reason = String(req.body?.reason ?? "").trim();
  if (reason.length < 5) return res.status(400).json({ error: "Укажите причину (минимум 5 символов)", fields: { reason: "Минимум 5 символов" } });
  db.prepare("UPDATE studies SET status = 'cancelled', cancel_reason = ? WHERE id = ?").run(reason, s.id);
  audit(req.user!.id, "study.cancel", "study", s.id, reason);
  res.json(fullJson(req.user!, load(s.id)!));
}));

// ---------- Работа целителя ----------
function mustEdit(req: import("express").Request, res: import("express").Response, s: Study) {
  if (s.assigned_to !== req.user!.id) { deny(res, "Исследование назначено другому целителю"); return false; }
  if (s.status !== "in_progress") { conflict(res, "Редактировать можно только исследование в работе"); return false; }
  return true;
}

studiesRouter.post("/:id/markers", withStudy((req, res, s) => {
  if (!mustEdit(req, res, s)) return;
  const { type, timeMs } = req.body ?? {};
  const max = Math.round((JSON.parse(s.signal).length / s.fs) * 1000);
  const fields: Record<string, string> = {};
  if (!MARKER_TYPES.includes(type)) fields.type = `Тип метки: ${MARKER_TYPES.join(", ")}`;
  if (!Number.isInteger(timeMs) || timeMs < 0 || timeMs > max) fields.timeMs = `Время — целое число мс от 0 до ${max}`;
  if (Object.keys(fields).length) return res.status(400).json({ error: "Проверьте метку", fields });
  const r = db.prepare("INSERT INTO markers (study_id, type, time_ms, author_id, created_at) VALUES (?, ?, ?, ?, ?)").run(s.id, type, timeMs, req.user!.id, now());
  res.status(201).json({ id: Number(r.lastInsertRowid), type, timeMs, author: userName(req.user!.id) });
}));

studiesRouter.delete("/:id/markers/:markerId", withStudy((req, res, s) => {
  if (!mustEdit(req, res, s)) return;
  const r = db.prepare("DELETE FROM markers WHERE id = ? AND study_id = ?").run(Number(req.params.markerId), s.id);
  if (!r.changes) return res.status(404).json({ error: "Метка не найдена" });
  res.status(204).end();
}));

// Решение по находке ИИ: { decision: "accepted" | "rejected" }
studiesRouter.post("/:id/findings/:fid", withStudy((req, res, s) => {
  if (!mustEdit(req, res, s)) return;
  const decision = req.body?.decision;
  if (!["accepted", "rejected"].includes(decision)) return res.status(400).json({ error: "decision: accepted или rejected" });
  const r = db.prepare("UPDATE ai_findings SET decision = ? WHERE id = ? AND study_id = ?").run(decision, Number(req.params.fid), s.id);
  if (!r.changes) return res.status(404).json({ error: "Находка не найдена" });
  res.json({ id: Number(req.params.fid), decision });
}));

// Сохранение черновика заключения. version — какую версию целитель видел.
// Если кто-то сохранил раньше (версия выросла) → 409, чтобы не затереть чужую правку
studiesRouter.put("/:id/conclusion", withStudy((req, res, s) => {
  if (!mustEdit(req, res, s)) return;
  const b = req.body ?? {};
  const fields: Record<string, string> = {};
  const intIn = (v: unknown, min: number, max: number) => v === null || v === undefined || v === "" || (Number.isInteger(v) && (v as number) >= min && (v as number) <= max);
  if (b.rhythm != null && !(b.rhythm in RHYTHMS)) fields.rhythm = "Выберите ритм из списка";
  if (!intIn(b.hr, 20, 300)) fields.hr = "ЧСС — от 20 до 300 уд/мин";
  if (!intIn(b.pr, 60, 400)) fields.pr = "PR — от 60 до 400 мс";
  if (!intIn(b.qrs, 40, 200)) fields.qrs = "QRS — от 40 до 200 мс";
  if (!intIn(b.qt, 200, 700)) fields.qt = "QT — от 200 до 700 мс";
  const findings: string[] = Array.isArray(b.findings) ? b.findings : [];
  if (b.findings !== undefined && !Array.isArray(b.findings)) fields.findings = "findings — массив кодов";
  else if (findings.some(f => !(f in CONCLUSION_FINDINGS))) fields.findings = "Неизвестный код находки";
  else if (findings.includes("NONE") && findings.length > 1) fields.findings = "«Дополнительных находок нет» нельзя сочетать с другими находками";
  if (typeof b.text === "string" && b.text.length > 2000) fields.text = "Текст — не длиннее 2000 символов";
  if (!Number.isInteger(b.version)) fields.version = "Нужна версия заключения (version)";
  if (Object.keys(fields).length) return res.status(400).json({ error: "Проверьте поля заключения", fields });

  const current = db.prepare("SELECT * FROM conclusions WHERE study_id = ?").get(s.id) as Conclusion | undefined;
  const currentVersion = current?.version ?? 0;
  if (b.version !== currentVersion && !BUGS) {
    return res.status(409).json({ error: "Заключение уже изменили. Обновите страницу, чтобы не затереть чужую правку", current: conclusionJson(current) });
  }
  const val = (v: unknown) => (v === "" || v === undefined ? null : v) as number | string | null;
  const text = typeof b.text === "string" ? b.text.trim() : "";
  if (current) {
    db.prepare(`UPDATE conclusions SET version = version + 1, rhythm = ?, hr = ?, pr = ?, qrs = ?, qt = ?, findings = ?, text = ?, author_id = ?, updated_at = ? WHERE study_id = ?`)
      .run(val(b.rhythm), val(b.hr), val(b.pr), val(b.qrs), val(b.qt), JSON.stringify(findings), text, req.user!.id, now(), s.id);
  } else {
    db.prepare(`INSERT INTO conclusions (study_id, version, rhythm, hr, pr, qrs, qt, findings, text, author_id, updated_at) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(s.id, val(b.rhythm), val(b.hr), val(b.pr), val(b.qrs), val(b.qt), JSON.stringify(findings), text, req.user!.id, now());
  }
  res.json(conclusionJson(db.prepare("SELECT * FROM conclusions WHERE study_id = ?").get(s.id) as Conclusion));
}));

// Отправить на проверку заведующей
studiesRouter.post("/:id/submit", withStudy((req, res, s) => {
  if (!mustEdit(req, res, s)) return;
  const c = db.prepare("SELECT * FROM conclusions WHERE study_id = ?").get(s.id) as Conclusion | undefined;
  const problems: string[] = [];
  if (s.ai_status === "pending") problems.push("ИИ ещё анализирует запись");
  if (!c) problems.push("Заключение не заполнено");
  else {
    if (!c.rhythm) problems.push("Не указан ритм");
    if (c.hr == null) problems.push("Не указана ЧСС");
    if (c.qrs == null) problems.push("Не указан QRS");
    if (c.qt == null) problems.push("Не указан QT");
    if (!JSON.parse(c.findings).length) problems.push("Не выбрано ни одной находки");
    if (c.text.length < 10) problems.push("Текст заключения — минимум 10 символов");
  }
  const undecided = (db.prepare("SELECT COUNT(*) AS n FROM ai_findings WHERE study_id = ? AND decision IS NULL").get(s.id) as { n: number }).n;
  if (undecided && !BUGS) problems.push(`Не разобраны находки ИИ: ${undecided}`);
  if (problems.length) return res.status(400).json({ error: "Нельзя отправить на проверку", problems });
  db.prepare("UPDATE studies SET status = 'review' WHERE id = ?").run(s.id);
  db.prepare("UPDATE conclusions SET review_comment = NULL WHERE study_id = ?").run(s.id);
  audit(req.user!.id, "study.submit", "study", s.id, s.number);
  const heads = db.prepare("SELECT id FROM users WHERE role = 'head' AND blocked = 0").all() as { id: number }[];
  for (const h of heads) notify(h.id, `На проверку: ${s.number}`, `/studies/${s.id}`);
  res.json(fullJson(req.user!, load(s.id)!));
}));

// ---------- Работа заведующей ----------
studiesRouter.post("/:id/return", requireRole("head"), withStudy((req, res, s) => {
  if (s.status !== "review") return conflict(res, "Вернуть можно только исследование на проверке");
  const comment = String(req.body?.comment ?? "").trim();
  if (comment.length < 5) return res.status(400).json({ error: "Напишите, что исправить (минимум 5 символов)", fields: { comment: "Минимум 5 символов" } });
  db.prepare("UPDATE studies SET status = 'in_progress' WHERE id = ?").run(s.id);
  db.prepare("UPDATE conclusions SET review_comment = ? WHERE study_id = ?").run(comment, s.id);
  audit(req.user!.id, "study.return", "study", s.id, comment);
  notify(s.assigned_to, `Возвращено на доработку: ${s.number}`, `/studies/${s.id}`);
  res.json(fullJson(req.user!, load(s.id)!));
}));

studiesRouter.post("/:id/sign", requireRole("head"), withStudy((req, res, s) => {
  if (s.status !== "review") return conflict(res, "Подписать можно только исследование на проверке");
  const c = db.prepare("SELECT * FROM conclusions WHERE study_id = ?").get(s.id) as Conclusion;
  const at = now();
  db.prepare("UPDATE studies SET status = 'signed', signed_by = ?, signed_at = ? WHERE id = ?").run(req.user!.id, at, s.id);
  db.prepare("INSERT INTO conclusion_versions (study_id, data, signed_by, signed_at) VALUES (?, ?, ?, ?)")
    .run(s.id, JSON.stringify(conclusionJson(c)), req.user!.id, at);
  audit(req.user!.id, "study.sign", "study", s.id, s.number);
  notify(s.assigned_to, `Подписано: ${s.number}`, `/studies/${s.id}`);
  const p = db.prepare("SELECT * FROM patients WHERE id = ?").get(s.patient_id) as Patient;
  notify(p.user_id, `Готово заключение ЭКГ ${s.number}`, `/studies/${s.id}`);
  const pu = p.user_id ? db.prepare("SELECT email, name FROM users WHERE id = ?").get(p.user_id) as { email: string; name: string } : undefined;
  if (pu) sendEmail(pu.email, `Готово заключение ЭКГ ${s.number}`,
    `<p>Здравствуйте, ${pu.name}!</p><p>Заключение по вашей ЭКГ ${s.number} готово.</p><p><a href="${APP_URL}/studies/${s.id}">Открыть заключение</a></p>`, `study:${s.id}`);
  publish(TOPICS.studies, "study.signed", s.id, { studyId: s.id, number: s.number, mrn: p.mrn, signedBy: req.user!.id, signedAt: at });
  res.json(fullJson(req.user!, load(s.id)!));
}));

// Поправка подписанного заключения: снова в работу у того же целителя, старая версия остаётся в истории
studiesRouter.post("/:id/amend", requireRole("head"), withStudy((req, res, s) => {
  if (s.status !== "signed") return conflict(res, "Поправка возможна только для подписанного исследования");
  const reason = String(req.body?.reason ?? "").trim();
  if (reason.length < 5) return res.status(400).json({ error: "Укажите причину поправки (минимум 5 символов)", fields: { reason: "Минимум 5 символов" } });
  db.prepare("UPDATE studies SET status = 'in_progress', signed_by = NULL, signed_at = NULL WHERE id = ?").run(s.id);
  db.prepare("UPDATE conclusion_versions SET amend_reason = ? WHERE id = (SELECT MAX(id) FROM conclusion_versions WHERE study_id = ?)").run(reason, s.id);
  db.prepare("UPDATE conclusions SET review_comment = ? WHERE study_id = ?").run(`Поправка: ${reason}`, s.id);
  audit(req.user!.id, "study.amend", "study", s.id, reason);
  notify(s.assigned_to, `Нужна поправка: ${s.number}`, `/studies/${s.id}`);
  res.json(fullJson(req.user!, load(s.id)!));
}));

// ---------- Отчёт ----------
// GET /api/studies/:id/report.html — файл для печати / отправки пациенту
studiesRouter.get("/:id/report.html", withStudy((req, res, s) => {
  if (s.status !== "signed") return conflict(res, "Отчёт появится после подписи");
  const j = fullJson(req.user!, s);
  const c = j.conclusion!;
  const esc = (v: unknown) => String(v ?? "—").replace(/[&<>"]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]!));
  const hr = BUGS ? j.ai.hr : c.hr;
  const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Заключение ${esc(j.number)}</title>
<style>body{font-family:system-ui,sans-serif;max-width:720px;margin:24px auto;color:#1d2433}dt{color:#5b6475}dl{display:grid;grid-template-columns:max-content 1fr;gap:6px 16px}h1{font-size:22px}</style></head>
<body><h1>Заключение ЭКГ ${esc(j.number)}</h1>
${j.signedVersions > 1 ? `<p data-testid="amended"><b>Исправленная версия № ${j.signedVersions}</b></p>` : ""}
<dl>
<dt>Пациент</dt><dd data-testid="patient">${esc(j.patient.name)}</dd>
<dt>Медкарта</dt><dd>${esc(j.patient.mrn)}</dd>
<dt>Дата рождения</dt><dd>${esc(j.patient.birthDate)}</dd>
<dt>Дата записи</dt><dd>${esc(j.createdAt.replace("T", " "))}</dd>
<dt>Аппарат</dt><dd>${esc(j.device.name)}</dd>
<dt>Ритм</dt><dd data-testid="rhythm">${esc(RHYTHMS[c.rhythm ?? ""] ?? c.rhythm)}</dd>
<dt>ЧСС</dt><dd data-testid="hr">${esc(hr)} уд/мин</dd>
<dt>PR / QRS / QT</dt><dd>${esc(c.pr)} / ${esc(c.qrs)} / ${esc(c.qt)} мс</dd>
<dt>Находки</dt><dd data-testid="findings">${c.findings.map(f => esc(CONCLUSION_FINDINGS[f] ?? f)).join(", ")}</dd>
<dt>Заключение</dt><dd data-testid="text">${esc(c.text)}</dd>
<dt>Описал</dt><dd>${esc(j.assignee?.name)}</dd>
<dt>Подписала</dt><dd>${esc(j.signedBy?.name)}, ${esc(j.signedAt?.replace("T", " "))}</dd>
</dl></body></html>`;
  audit(req.user!.id, "study.report", "study", s.id, "скачан отчёт");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${s.number}.html"`);
  res.send(html);
}));
