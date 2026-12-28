// Режим «общий стенд» (SHARED_STAND=1): как тестовый стенд на проекте, где работает вся команда.
// - /api/test/reset выключен: базу не сбросить, чужие данные не удалить;
// - каждые несколько секунд «коллеги» что-то делают: регистрируют пользователей, записывают
//   Бориса к целителям, заводят медкарты. Списки меняются прямо во время твоих тестов.
// Тест, который рассчитывает на «ровно 4 записи» или «первая строка — моя», здесь упадёт.
// Устойчивый тест создаёт СВОИ данные с уникальными именами и ищет именно их.
import bcrypt from "bcryptjs";
import { db } from "../db.js";
import { ALL_TIMES, isWeekend, ymd } from "../dates.js";
import { mrn } from "../clinic.js";
import { now } from "../dates.js";
import { publish, TOPICS } from "./events.js";

const NAMES = ["Тестовый Коллега", "Ольга Ручная", "Пётр Регресс", "Мария Смоук", "Иван Баг-Репорт", "Анна Чек-Лист"];
let n = 0;

function futureWeekday() {
  const d = new Date();
  d.setDate(d.getDate() + 1 + Math.floor(Math.random() * 20));
  while (isWeekend(ymd(d))) d.setDate(d.getDate() + 1);
  return ymd(d);
}

function act() {
  n++;
  const stamp = `${Date.now().toString(36)}${n}`;
  const kind = n % 3;
  if (kind === 0) {
    const name = NAMES[n % NAMES.length];
    db.prepare("INSERT INTO users (email, password_hash, name) VALUES (?, ?, ?)").run(`colleague-${stamp}@medbook.test`, bcrypt.hashSync("Colleague12345!", 4), name);
  } else if (kind === 1) {
    const boris = db.prepare("SELECT id FROM users WHERE email = 'boris@medbook.test'").get() as { id: number } | undefined;
    const doctor = db.prepare("SELECT id FROM doctors ORDER BY RANDOM() LIMIT 1").get() as { id: number } | undefined;
    if (!boris || !doctor) return;
    const date = futureWeekday(), time = ALL_TIMES[Math.floor(Math.random() * ALL_TIMES.length)];
    if (db.prepare("SELECT id FROM appointments WHERE doctor_id = ? AND date = ? AND time = ? AND status = 'booked'").get(doctor.id, date, time)) return;
    const r = db.prepare("INSERT INTO appointments (user_id, doctor_id, date, time, reason) VALUES (?, ?, ?, ?, ?)")
      .run(boris.id, doctor.id, date, time, `Запись от коллеги ${stamp}`);
    publish(TOPICS.appointments, "appointment.created", Number(r.lastInsertRowid), { appointmentId: Number(r.lastInsertRowid), userId: boris.id, doctorId: doctor.id, date, time });
  } else {
    const p = db.prepare("INSERT INTO patients (mrn, full_name, created_at) VALUES ('tmp', ?, ?)").run(`${NAMES[n % NAMES.length]} ${stamp}`, now());
    db.prepare("UPDATE patients SET mrn = ? WHERE id = ?").run(mrn(Number(p.lastInsertRowid)), Number(p.lastInsertRowid));
  }
}

export function startColleagues(everyMs = Number(process.env.COLLEAGUES_EVERY_MS ?? 5000)) {
  setInterval(() => { try { act(); } catch (e) { console.error("Коллеги:", (e as Error).message); } }, everyMs).unref();
}
