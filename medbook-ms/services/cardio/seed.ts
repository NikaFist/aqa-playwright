// Тестовые данные Крыла сердечных недугов: 60 медкарт, 120 исследований — от «сейчас» (как в монолите).
// id пользователей (сестра-травница, сердцеведы, заведующая, Анна, Борис) берём из копии пользователей — её даёт auth.
import { db, createTables, type Priority, type StudyStatus } from "./db.ts";
import { dropAllTables, inTransaction } from "../../shared/db.ts";
import { syncUsersFromAuth } from "../../shared/users.ts";
import { ymd, stamp } from "../../shared/dates.ts";
import { synth, analyze, rng, rPeaks, FS, type Rhythm } from "./ecg.ts";
import { mrn, studyNumber } from "./common.ts";
import { dueFor } from "./studies.ts";

const DEVICES = [
  ["Кардиограф КА-12 (основной)", "KA12-0001", "101", 1],
  ["Кардиограф КА-12 (резерв)", "KA12-0002", "101", 1],
  ["Холтер-регистратор Х-3", "HX3-1180", "104", 1],
  ["Кардиограф КА-6 (списан)", "KA6-0420", "101", 0],
] as const;

const SURNAMES = ["Смирнов", "Кузнецов", "Попов", "Васильев", "Соколов", "Михайлов", "Новиков", "Фёдоров", "Морозов", "Волков",
  "Алексеев", "Лебедев", "Семёнов", "Егоров", "Павлов", "Козлов", "Степанов", "Николаев", "Орлов", "Андреев",
  "Макаров", "Никитин", "Захаров", "Зайцев", "Соловьёв", "Борисов", "Яковлев", "Григорьев", "Романов", "Воробьёв"];
const MALE = ["Александр", "Дмитрий", "Максим", "Сергей", "Андрей", "Алексей", "Артём", "Илья", "Кирилл", "Михаил", "Николай", "Игорь"];
const FEMALE = ["Анастасия", "Мария", "Дарья", "Анна", "Елизавета", "Полина", "Виктория", "Екатерина", "Наталья", "Ольга", "Татьяна", "Ирина"];

// Дата через n дней от сегодня в формате 2026-12-31, только будни
function workday(n: number) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + (n >= 0 ? 1 : -1));
  return ymd(d);
}
const hoursAgo = (h: number) => stamp(new Date(Date.now() - h * 3600_000));
const plusHours = (t: string, h: number) => stamp(new Date(new Date(t).getTime() + h * 3600_000));

const AI_TO_RHYTHM: Record<string, string> = { SINUS: "sinus", AF: "af", TACHY: "tachy", BRADY: "brady" };
const RHYTHM_TEXT: Record<string, string> = {
  sinus: "Ритм синусовый, правильный. Электрическая ось не отклонена.",
  af: "Фибрилляция предсердий, нормосистолическая форма. Рекомендована консультация сердцеведа.",
  tachy: "Синусовая тахикардия. Рекомендован контроль ЧСС в покое.",
  brady: "Синусовая брадикардия. Клинически не значима при отсутствии жалоб.",
};

type StudySpec = {
  patient: number; priority: Priority; status: StudyStatus; createdAgoH: number; rhythm: Rhythm; hr: number;
  doctor?: number; signedAfterH?: number; decide?: "all" | "none" | "half"; conclusion?: "full" | "draft"; cancelReason?: string;
};

export async function seed() {
  dropAllTables(db);
  createTables();
  await syncUsersFromAuth(db);
  inTransaction(db, fill);
}

function fill() {
  const created0 = hoursAgo(24 * 60);
  // ----- Крыло сердечных недугов -----
  const id = (email: string) => (db.prepare("SELECT id FROM users WHERE email = ?").get(email) as { id: number }).id;
  const anna = id("anna@medbook.test"), boris = id("boris@medbook.test");
  const nurse = id("nurse@medbook.test"), kovalev = id("cardio@medbook.test"), grishin = id("viktor@medbook.test"), head = id("head@medbook.test");

  for (const [name, serial, room, active] of DEVICES) {
    db.prepare("INSERT INTO devices (name, serial, room, active) VALUES (?, ?, ?, ?)").run(name, serial, room, active);
  }

  // Медкарты: Анна и Борис со входом в MedBook + 58 пациентов без входа
  const addPatient = db.prepare("INSERT INTO patients (mrn, full_name, birth_date, sex, phone, allergies, user_id, created_at) VALUES ('tmp', ?, ?, ?, ?, ?, ?, ?)");
  const setMrn = db.prepare("UPDATE patients SET mrn = ? WHERE id = ?");
  const patient = (name: string, birth: string, sex: "M" | "F", phone: string | null, allergies: string | null, userId: number | null, created: string) => {
    const id = Number(addPatient.run(name, birth, sex, phone, allergies, userId, created).lastInsertRowid);
    setMrn.run(mrn(id), id);
    return id;
  };
  const pAnna = patient("Анна Петрова", "1988-03-14", "F", "+375291112233", "Пенициллин", anna, created0);
  const pBoris = patient("Борис Иванов", "1961-11-02", "M", "+375297778899", null, boris, created0);
  const r = rng(42);
  const pick = <T,>(arr: readonly T[]) => arr[Math.floor(r() * arr.length)];
  const others: number[] = [];
  for (let i = 0; i < 58; i++) {
    const male = r() < 0.5;
    const surname = pick(SURNAMES) + (male ? "" : "а");
    const fullName = `${surname} ${pick(male ? MALE : FEMALE)}`;
    const birth = `${1940 + Math.floor(r() * 65)}-${String(1 + Math.floor(r() * 12)).padStart(2, "0")}-${String(1 + Math.floor(r() * 28)).padStart(2, "0")}`;
    others.push(patient(fullName, birth, male ? "M" : "F", r() < 0.6 ? `+37529${1000000 + Math.floor(r() * 8999999)}` : null,
      r() < 0.15 ? pick(["Йод", "Новокаин", "Латекс", "Аспирин"]) : null, null, created0));
  }

  // Исследования. Первые 8 — «опорные»: на них удобно писать тесты (номера id не меняются)
  const specs: StudySpec[] = [
    // 1. Анна: подписано, видно пациентке, есть отчёт
    { patient: pAnna, priority: "routine", status: "signed", createdAgoH: 240, rhythm: "pvc", hr: 72, doctor: kovalev, signedAfterH: 20, decide: "all", conclusion: "full" },
    // 2. Анна: в работе у Ковалёва, черновик. Пациентка его видеть НЕ должна
    { patient: pAnna, priority: "routine", status: "in_progress", createdAgoH: 26, rhythm: "sinus", hr: 66, doctor: kovalev, decide: "none", conclusion: "draft" },
    // 3. Борис: cito, новое, срок вышел
    { patient: pBoris, priority: "cito", status: "new", createdAgoH: 2, rhythm: "af", hr: 95 },
    // 4. Борис: на проверке у заведующей
    { patient: pBoris, priority: "urgent", status: "review", createdAgoH: 3, rhythm: "tachy", hr: 112, doctor: grishin, decide: "all", conclusion: "full" },
    // 5. Срочное новое, создано 5 часов назад — просрочено
    { patient: others[0], priority: "urgent", status: "new", createdAgoH: 5, rhythm: "sinus", hr: 80 },
    // 6. В работе у Ковалёва, находки ИИ не разобраны, заключения нет
    { patient: others[1], priority: "routine", status: "in_progress", createdAgoH: 6, rhythm: "pvc", hr: 70, doctor: kovalev, decide: "none" },
    // 7. Новое плановое, свежее
    { patient: others[2], priority: "routine", status: "new", createdAgoH: 0.5, rhythm: "brady", hr: 52 },
    // 8. Отменено
    { patient: others[3], priority: "routine", status: "cancelled", createdAgoH: 30, rhythm: "sinus", hr: 75, cancelReason: "Артефакты: пациент двигался во время записи" },
  ];
  const rhythms: [Rhythm, number, number][] = [["sinus", 60, 95], ["sinus", 60, 95], ["sinus", 60, 95], ["pvc", 62, 85], ["af", 80, 120], ["tachy", 102, 130], ["brady", 45, 58], ["block", 58, 80]];
  for (let i = 0; i < 112; i++) {
    const ageH = Math.round(r() * 30 * 24 * 10) / 10 + 0.3;
    const roll = r();
    const priority: Priority = roll < 0.1 ? "cito" : roll < 0.3 ? "urgent" : "routine";
    const [rhythm, lo, hi] = pick(rhythms);
    let status: StudyStatus;
    const s = r();
    if (ageH > 72) status = s < 0.94 ? "signed" : "cancelled";
    else if (ageH > 24) status = s < 0.5 ? "signed" : s < 0.75 ? "review" : "in_progress";
    else status = s < 0.45 ? "new" : s < 0.8 ? "in_progress" : s < 0.9 ? "review" : "signed";
    // Срочные почти всегда успевают описать
    if (priority !== "routine" && status !== "signed" && ageH > 3 && r() < 0.8) status = "signed";
    specs.push({
      patient: pick(others), priority, status, createdAgoH: ageH, rhythm, hr: lo + Math.floor(r() * (hi - lo)),
      doctor: status === "new" || status === "cancelled" ? undefined : r() < 0.55 ? kovalev : grishin,
      signedAfterH: Math.min(ageH * 0.9, priority === "cito" ? 0.5 + r() : priority === "urgent" ? 1 + r() * 4 : 4 + r() * 50),
      decide: status === "in_progress" ? (r() < 0.5 ? "half" : "none") : "all",
      conclusion: status === "in_progress" ? (r() < 0.5 ? "draft" : undefined) : status === "new" || status === "cancelled" ? undefined : "full",
      cancelReason: status === "cancelled" ? pick(["Дубликат исследования", "Плохое качество записи", "Пациент отказался"]) : undefined,
    });
  }

  const addStudy = db.prepare(`INSERT INTO studies (patient_id, device_id, uploaded_by, assigned_to, priority, status, cancel_reason,
    fs, signal, ai_status, ai_ready_at, ai_hr, created_at, due_at, signed_by, signed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?, ?, ?, ?, ?, ?)`);
  const addFinding = db.prepare("INSERT INTO ai_findings (study_id, code, label, confidence, start_ms, end_ms, decision) VALUES (?, ?, ?, ?, ?, ?, ?)");
  const addMarker = db.prepare("INSERT INTO markers (study_id, type, time_ms, author_id, created_at) VALUES (?, ?, ?, ?, ?)");
  const addConclusion = db.prepare(`INSERT INTO conclusions (study_id, version, rhythm, hr, pr, qrs, qt, findings, text, author_id, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const addVersion = db.prepare("INSERT INTO conclusion_versions (study_id, data, signed_by, signed_at) VALUES (?, ?, ?, ?)");
  const addAudit = db.prepare("INSERT INTO audit (user_id, action, entity, entity_id, details, created_at) VALUES (?, ?, 'study', ?, ?, ?)");
  const doctorName = (id: number) => id === kovalev ? "Алексей Ковалёв" : "Виктор Гришин";

  specs.forEach((sp, i) => {
    const created = hoursAgo(sp.createdAgoH);
    const samples = synth(sp.rhythm, sp.hr, 1000 + i);
    const ai = analyze(samples, FS);
    const signedAt = sp.status === "signed" ? plusHours(created, sp.signedAfterH ?? 10) : null;
    const res = addStudy.run(sp.patient, i % 7 === 6 ? 3 : 1 + (i % 2), nurse, sp.doctor ?? null, sp.priority, sp.status, sp.cancelReason ?? null,
      FS, JSON.stringify(samples), created, ai.hr, created, dueFor(sp.priority, created),
      signedAt ? head : null, signedAt);
    const id = Number(res.lastInsertRowid);
    const number = studyNumber(id, created);
    db.prepare("UPDATE studies SET number = ? WHERE id = ?").run(number, id);
    addAudit.run(nurse, "study.create", id, number, created);

    ai.findings.forEach((f, k) => {
      const decided = sp.decide === "all" || (sp.decide === "half" && k % 2 === 0);
      addFinding.run(id, f.code, f.label, f.confidence, f.startMs, f.endMs, decided ? "accepted" : null);
    });
    if (sp.doctor) addAudit.run(sp.doctor, "study.take", id, number, plusHours(created, 0.2));

    if (sp.conclusion && sp.doctor) {
      const rhythmCode = sp.rhythm === "block" ? "sinus" : AI_TO_RHYTHM[ai.findings[0]?.code] ?? "sinus";
      const findings = sp.rhythm === "pvc" ? ["PVC"] : sp.rhythm === "block" ? ["AVB1"] : ["NONE"];
      const hr = (ai.hr ?? sp.hr) + 3; // целитель считает по-своему и чуть отличается от ИИ
      const full = sp.conclusion === "full";
      const text = full ? RHYTHM_TEXT[rhythmCode] + (sp.rhythm === "pvc" ? " Единичные желудочковые экстрасистолы." : "") : "Черновик: ";
      addConclusion.run(id, full ? 3 : 1, rhythmCode, hr, full ? (sp.rhythm === "block" ? 240 : 150 + (i % 30)) : null,
        full ? 90 + (i % 15) : null, full ? 380 + (i % 40) : null, JSON.stringify(full ? findings : []), text, sp.doctor, plusHours(created, 0.5));
      if (full) for (const peak of rPeaks(samples, FS).slice(0, 3)) addMarker.run(id, "QRS", Math.round((peak / FS) * 1000), sp.doctor, plusHours(created, 0.4));
      if (sp.status === "review" || sp.status === "signed") addAudit.run(sp.doctor, "study.submit", id, number, plusHours(created, (sp.signedAfterH ?? 1) * 0.7));
      if (signedAt) {
        const snapshot = { version: 3, rhythm: rhythmCode, hr, findings, text, author: { id: sp.doctor, name: doctorName(sp.doctor) }, updatedAt: plusHours(created, 0.5), reviewComment: null };
        addVersion.run(id, JSON.stringify(snapshot), head, signedAt);
        addAudit.run(head, "study.sign", id, number, signedAt);
      }
    }
    if (sp.status === "cancelled") addAudit.run(nurse, "study.cancel", id, sp.cancelReason ?? "", plusHours(created, 0.3));
  });

}
