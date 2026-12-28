// /api/patients — медкарты. Сотрудники отделения видят все, пациент — только свою (/api/patients/me)
import { Router } from "express";
import { db, type Patient, type Study } from "./db.ts";
import { requireAuth, requireRole } from "../../shared/auth.ts";
import { requireStaff, isEcgStaff, audit, mrn, paging } from "./common.ts";
import { isValidDate, today, now } from "../../shared/dates.ts";
import { callService } from "../../shared/http.ts";

export const patientsRouter = Router();
patientsRouter.use(requireAuth(db, { readThrough: true }));

const PHONE_RE = /^\+?\d{7,15}$/;

function age(birth: string | null) {
  if (!birth) return null;
  const b = new Date(birth + "T12:00:00"), t = new Date();
  let a = t.getFullYear() - b.getFullYear();
  if (t.getMonth() < b.getMonth() || (t.getMonth() === b.getMonth() && t.getDate() < b.getDate())) a--;
  return a;
}

const short = (p: Patient) => ({
  id: p.id, mrn: p.mrn, fullName: p.full_name, birthDate: p.birth_date, age: age(p.birth_date),
  sex: p.sex, phone: p.phone, hasAccount: !!p.user_id,
});

// Записи к целителю живут в другом сервисе (clinic). Медкарта собирает их «на лету» по API —
// это называется API composition. clinic лежит → медкарта всё равно открывается, только без записей
async function appointmentsOf(userId: number | null) {
  if (!userId) return { appointments: [] as { id: number; date: string; time: string; status: string; doctor: string }[] };
  try {
    const { data } = await callService<{ id: number; date: string; time: string; status: string; doctor: { name: string } }[]>(
      "clinic", `/internal/appointments?userId=${userId}`, { timeoutMs: 1500 });
    return { appointments: data.map(a => ({ id: a.id, date: a.date, time: a.time, status: a.status, doctor: a.doctor.name })) };
  } catch {
    return { appointments: [], appointmentsError: "Записи к целителю сейчас недоступны (сервис clinic не отвечает)" };
  }
}

async function full(p: Patient, staff: boolean) {
  const studies = db.prepare(`SELECT * FROM studies WHERE patient_id = ? ${staff ? "" : "AND status = 'signed'"} ORDER BY created_at DESC`).all(p.id) as Study[];
  return {
    ...short(p), allergies: p.allergies, createdAt: p.created_at,
    studies: studies.map(s => ({ id: s.id, number: s.number, status: s.status, priority: s.priority, createdAt: s.created_at })),
    ...(await appointmentsOf(p.user_id)),
    // Анализы из алхимической алхимической лаборатории — приходят через Kafka (топик lab.results)
    labResults: (db.prepare("SELECT * FROM lab_results WHERE patient_id = ? ORDER BY taken_at DESC").all(p.id) as
      { id: number; external_id: string; test: string; value: number; unit: string; flag: string | null; taken_at: string }[])
      .map(r => ({ id: r.id, resultId: r.external_id, test: r.test, value: r.value, unit: r.unit, flag: r.flag, takenAt: r.taken_at })),
  };
}

// Проверка полей медкарты. partial — для PATCH, когда прислали не все поля
function validate(b: Record<string, unknown>, partial: boolean) {
  const fields: Record<string, string> = {};
  const has = (k: string) => !partial || k in b;
  if (has("fullName") && (typeof b.fullName !== "string" || b.fullName.trim().length < 2 || b.fullName.trim().length > 80)) fields.fullName = "ФИО — от 2 до 80 символов";
  if (has("birthDate")) {
    if (!isValidDate(b.birthDate)) fields.birthDate = "Дата рождения — ГГГГ-ММ-ДД";
    else if (b.birthDate > today()) fields.birthDate = "Дата рождения не может быть в будущем";
    else if (age(b.birthDate)! > 120) fields.birthDate = "Проверьте год рождения";
  }
  if (has("sex") && !["M", "F"].includes(b.sex as string)) fields.sex = "Укажите пол";
  if (b.phone && !PHONE_RE.test(String(b.phone))) fields.phone = "Телефон — только цифры, можно с + в начале";
  if (b.allergies && String(b.allergies).length > 200) fields.allergies = "Аллергии — не длиннее 200 символов";
  return fields;
}

patientsRouter.get("/me", async (req, res) => {
  const p = db.prepare("SELECT * FROM patients WHERE user_id = ?").get(req.user!.id) as Patient | undefined;
  if (!p) return res.status(404).json({ error: "Медкарта не найдена" });
  res.json(await full(p, false));
});

// GET /api/patients?search=петр&page=1&size=20 — поиск по ФИО, номеру карты, телефону
patientsRouter.get("/", requireStaff, (req, res) => {
  const pg = paging(req.query);
  if ("error" in pg) return res.status(400).json({ error: pg.error });
  const search = String(req.query.search ?? "").trim().toLowerCase();
  let rows = db.prepare("SELECT * FROM patients ORDER BY full_name").all() as Patient[];
  rows.sort((a, b) => a.full_name.localeCompare(b.full_name, "ru"));
  if (search) rows = rows.filter(p => [p.full_name, p.mrn, p.phone ?? ""].some(v => v.toLowerCase().includes(search)));
  res.json({ items: rows.slice(pg.offset, pg.offset + pg.size).map(short), total: rows.length, page: pg.page, size: pg.size, pages: Math.max(1, Math.ceil(rows.length / pg.size)) });
});

patientsRouter.get("/:id", async (req, res) => {
  const p = db.prepare("SELECT * FROM patients WHERE id = ?").get(Number(req.params.id)) as Patient | undefined;
  const staff = isEcgStaff(req.user!);
  if (!p || (!staff && p.user_id !== req.user!.id)) return res.status(404).json({ error: "Медкарта не найдена" });
  if (staff) audit(req.user!.id, "patient.view", "patient", p.id, p.mrn);
  res.json(await full(p, staff));
});

patientsRouter.post("/", requireRole("nurse", "admin"), async (req, res) => {
  const b = req.body ?? {};
  const fields = validate(b, false);
  if (Object.keys(fields).length) return res.status(400).json({ error: "Проверьте поля формы", fields });
  // Сравниваем в JavaScript: lower() в SQLite понимает только латиницу
  const dup = (db.prepare("SELECT * FROM patients WHERE birth_date = ?").all(b.birthDate) as Patient[])
    .find(p => p.full_name.toLowerCase() === b.fullName.trim().toLowerCase());
  if (dup) return res.status(409).json({ error: `Такой пациент уже есть: ${dup.mrn}` });
  const r = db.prepare("INSERT INTO patients (mrn, full_name, birth_date, sex, phone, allergies, created_at) VALUES ('tmp', ?, ?, ?, ?, ?, ?)")
    .run(b.fullName.trim(), b.birthDate, b.sex, b.phone || null, b.allergies?.trim() || null, now());
  const id = Number(r.lastInsertRowid);
  db.prepare("UPDATE patients SET mrn = ? WHERE id = ?").run(mrn(id), id);
  audit(req.user!.id, "patient.create", "patient", id, mrn(id));
  res.status(201).json(await full(db.prepare("SELECT * FROM patients WHERE id = ?").get(id) as Patient, true));
});

patientsRouter.patch("/:id", requireRole("nurse", "admin"), async (req, res) => {
  const p = db.prepare("SELECT * FROM patients WHERE id = ?").get(Number(req.params.id)) as Patient | undefined;
  if (!p) return res.status(404).json({ error: "Медкарта не найдена" });
  const b = req.body ?? {};
  const fields = validate(b, true);
  if (Object.keys(fields).length) return res.status(400).json({ error: "Проверьте поля формы", fields });
  const next = {
    full_name: "fullName" in b ? b.fullName.trim() : p.full_name,
    birth_date: "birthDate" in b ? b.birthDate : p.birth_date,
    sex: "sex" in b ? b.sex : p.sex,
    phone: "phone" in b ? b.phone || null : p.phone,
    allergies: "allergies" in b ? b.allergies?.trim() || null : p.allergies,
  };
  db.prepare("UPDATE patients SET full_name = ?, birth_date = ?, sex = ?, phone = ?, allergies = ? WHERE id = ?")
    .run(next.full_name, next.birth_date, next.sex, next.phone, next.allergies, p.id);
  audit(req.user!.id, "patient.update", "patient", p.id, Object.keys(b).join(", "));
  res.json(await full(db.prepare("SELECT * FROM patients WHERE id = ?").get(p.id) as Patient, true));
});
