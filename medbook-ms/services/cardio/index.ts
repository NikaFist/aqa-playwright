// Сервис cardio (порт 4030): Крыло сердечных недугов — исследования ЭКГ, медкарты, аппараты, журнал, дашборд.
//
// Слушает события:
//   medbook.users — обновить копию пользователей; новому пациенту завести медкарту;
//                   смену роли/блокировку смотрителем записать в журнал действий;
//   lab.results   — анализы из алхимической алхимической лаборатории → в медкарту (плохие сообщения → lab.results.dlq).
// Отправляет:
//   medbook.studies       — study.signed (заключение подписано);
//   medbook.notifications — команды bell.send (колокольчик целителям и заведующей).
import express from "express";
import { createService } from "../../shared/service.ts";
import { dbFile } from "../../shared/db.ts";
import { startBroker, subscribe, publishRaw } from "../../shared/broker.ts";
import { TOPICS } from "../../shared/topics.ts";
import { TEST_API } from "../../shared/config.ts";
import { resetFlags, resetSettings } from "../../shared/settings.ts";
import { ensureUsersReplica, upsertUser, type UserData } from "../../shared/users.ts";
import { log } from "../../shared/log.ts";
import { now, stamp } from "../../shared/dates.ts";
import { db, createTables, type Patient } from "./db.ts";
import { seed } from "./seed.ts";
import { audit, mrn } from "./common.ts";
import { studiesRouter } from "./studies.ts";
import { patientsRouter } from "./patients.ts";
import { devicesRouter, auditRouter, dashboardRouter } from "./misc.ts";

createTables();

const { app, start } = createService("cardio", { dbFile: dbFile("cardio") });
app.use(express.json());
app.use("/api/studies", studiesRouter);
app.use("/api/patients", patientsRouter);
app.use("/api/devices", devicesRouter);
app.use("/api/audit", auditRouter);
app.use("/api/dashboard", dashboardRouter);

if (TEST_API) {
  app.post("/internal/test/reset", async (_req, res) => {
    await seed(); resetFlags(); resetSettings();
    res.status(204).end();
  });
  // «Состарить» исследование — проверить просрочку, не дожидаясь 4 часов (через gateway: /api/test/studies/:id/age)
  app.post("/api/test/studies/:id/age", (req, res) => {
    const hours = req.body?.hours;
    if (typeof hours !== "number" || hours <= 0 || hours > 24 * 365) return res.status(400).json({ error: "hours — число от 0 до 8760" });
    const s = db.prepare("SELECT created_at, due_at FROM studies WHERE id = ?").get(Number(req.params.id)) as { created_at: string; due_at: string } | undefined;
    if (!s) return res.status(404).json({ error: "Исследование не найдено" });
    const back = (t: string) => stamp(new Date(new Date(t).getTime() - hours * 3600_000));
    db.prepare("UPDATE studies SET created_at = ?, due_at = ? WHERE id = ?").run(back(s.created_at), back(s.due_at), Number(req.params.id));
    res.json({ createdAt: back(s.created_at), dueAt: back(s.due_at) });
  });
}

await startBroker("cardio", db);
start();

if (!(db.prepare("SELECT COUNT(*) AS n FROM studies").get() as { n: number }).n) {
  for (;;) { try { await seed(); break; } catch { await new Promise(r => setTimeout(r, 1000)); } }
}
await ensureUsersReplica(db);

// ----- Пользователи: копия, медкарта новому пациенту, журнал действий смотрителя -----
subscribe({
  group: "cardio", topics: [TOPICS.users], db,
  handler: m => {
    const { user, source, changes, actorId, previous } = m.envelope!.data as
      { user: UserData; source?: string; changes?: string[]; actorId?: number; previous?: { role: string } };
    upsertUser(db, user);
    // Новый пациент (регистрация или первый вход через MedID) → медкарта. В монолите это делала регистрация
    if (m.envelope!.type === "user.created" && user.role === "patient" && !db.prepare("SELECT 1 FROM patients WHERE user_id = ?").get(user.id)) {
      const r = db.prepare("INSERT INTO patients (mrn, full_name, phone, user_id, created_at) VALUES ('tmp', ?, ?, ?, ?)").run(user.name, user.phone, user.id, now());
      db.prepare("UPDATE patients SET mrn = ? WHERE id = ?").run(mrn(Number(r.lastInsertRowid)), Number(r.lastInsertRowid));
      log(`заведена медкарта ${mrn(Number(r.lastInsertRowid))} для нового пользователя ${user.id} (${source})`);
    }
    // Смотритель сменил роль или заблокировал → запись в журнал действий
    if (m.envelope!.type === "user.updated" && actorId && actorId !== user.id) {
      if (changes?.includes("role")) audit(actorId, "user.role", "user", user.id, `${previous?.role} → ${user.role}`);
      if (changes?.includes("blocked")) audit(actorId, user.blocked ? "user.block" : "user.unblock", "user", user.id, user.email);
    }
  },
});

// ----- Анализы из алхимической алхимической лаборатории (топик lab.results). Формат — contracts/events/lab-result.schema.json -----
type LabResult = { resultId: string; mrn: string; test: string; value: number; unit: string; flag?: "low" | "normal" | "high"; takenAt: string };

function labProblem(v: unknown): string | null {
  if (!v || typeof v !== "object") return "сообщение — не JSON-объект";
  const r = v as Record<string, unknown>;
  if (typeof r.resultId !== "string" || !r.resultId) return "нет resultId";
  if (typeof r.mrn !== "string" || !/^MK-\d{6}$/.test(r.mrn)) return "mrn в формате MK-000123";
  if (typeof r.test !== "string" || !r.test.trim()) return "нет названия анализа (test)";
  if (typeof r.value !== "number" || !isFinite(r.value)) return "value — число";
  if (typeof r.unit !== "string" || !r.unit) return "нет единиц (unit)";
  if (r.flag !== undefined && !["low", "normal", "high"].includes(r.flag as string)) return "flag: low, normal или high";
  if (typeof r.takenAt !== "string" || isNaN(Date.parse(r.takenAt))) return "takenAt — дата ISO";
  return null;
}

subscribe({
  group: "cardio", topics: [TOPICS.labResults], db,
  handler: m => {
    const value = typeof m.value === "string" ? undefined : m.value;
    const problem = labProblem(value);
    const r = value as LabResult;
    const patient = problem ? undefined : db.prepare("SELECT * FROM patients WHERE mrn = ?").get(r.mrn) as Patient | undefined;
    const reason = problem ?? (patient ? null : `пациент ${r.mrn} не найден`);
    if (reason) {
      log(`lab.results: сообщение отклонено (${reason}) → ${TOPICS.labDlq}`, "warn");
      publishRaw(TOPICS.labDlq, m.key, { reason, original: value ?? m.raw, failedAt: new Date().toISOString() });
      return;
    }
    // Повтор того же resultId не задваивает (INSERT OR IGNORE по уникальному external_id)
    const ins = db.prepare(`INSERT OR IGNORE INTO lab_results (patient_id, external_id, test, value, unit, flag, taken_at, received_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(patient!.id, r.resultId, r.test.trim(), r.value, r.unit, r.flag ?? null, r.takenAt, now());
    if (ins.changes) audit(null, "lab.result", "patient", patient!.id, `${r.test}: ${r.value} ${r.unit}`);
  },
});
