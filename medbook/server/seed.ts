// Тестовые данные: пользователи, врачи, записи.
// Вызывается при первом запуске и через POST /api/test/reset (сброс базы перед тестами).
import bcrypt from "bcryptjs";
import { db, createTables, dropTables } from "./db.js";
import { clearLoginAttempts } from "./auth.js";
import { ymd } from "./dates.js";

export const USERS = [
  { email: "anna@medbook.test",    password: "Anna12345!",    name: "Анна Петрова",    phone: "+375291112233", role: "patient", blocked: 0 },
  { email: "boris@medbook.test",   password: "Boris12345!",   name: "Борис Иванов",    phone: "+375297778899", role: "patient", blocked: 0 },
  { email: "doctor@medbook.test",  password: "Doctor12345!",  name: "Ирина Соколова",  phone: null,            role: "doctor",  blocked: 0 },
  { email: "admin@medbook.test",   password: "Admin12345!",   name: "Админ Системы",   phone: null,            role: "admin",   blocked: 0 },
  { email: "blocked@medbook.test", password: "Blocked12345!", name: "Пётр Заблокирован", phone: null,          role: "patient", blocked: 1 },
] as const;

const DOCTORS: [string, string, number, number, number][] = [
  // имя, специальность, стаж, рейтинг, цена
  ["Ирина Соколова", "Терапевт", 12, 4.8, 45],
  ["Алексей Ковалёв", "Кардиолог", 20, 4.9, 80],
  ["Мария Новик", "Невролог", 8, 4.5, 60],
  ["Дмитрий Шевчук", "Офтальмолог", 15, 4.7, 55],
  ["Елена Козлова", "Дерматолог", 6, 4.2, 50],
  ["Сергей Лукашевич", "Хирург", 25, 4.6, 70],
  ["Ольга Мельник", "Педиатр", 10, 4.9, 40],
  ["Андрей Жук", "ЛОР", 9, 4.3, 50],
  ["Наталья Бондарь", "Терапевт", 4, 4.0, 35],
  ["Виктор Гришин", "Кардиолог", 14, 4.4, 75],
  ["Татьяна Климович", "Невролог", 18, 4.8, 65],
  ["Павел Савицкий", "Офтальмолог", 3, 3.9, 45],
  ["Юлия Романова", "Дерматолог", 11, 4.6, 55],
  ["Игорь Демченко", "Хирург", 7, 4.1, 60],
  ["Светлана Ткачук", "Педиатр", 22, 5.0, 50],
  ["Николай Литвин", "ЛОР", 16, 4.7, 55],
  ["Анастасия Вербицкая", "Терапевт", 2, 4.4, 30],
  ["Максим Карпович", "Кардиолог", 5, 4.0, 70],
  ["Людмила Захарова", "Невролог", 30, 4.9, 90],
  ["Роман Пашкевич", "Офтальмолог", 13, 4.5, 50],
  ["Ксения Лис", "Дерматолог", 1, 3.8, 40],
  ["Григорий Сидоренко", "Хирург", 19, 4.8, 85],
  ["Вера Орлова", "Педиатр", 6, 4.6, 45],
];

// Дата через n дней от сегодня в формате 2026-12-31, только будни
function workday(n: number) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + (n >= 0 ? 1 : -1));
  return ymd(d);
}

export function seed() {
  dropTables();
  createTables();
  clearLoginAttempts();

  const addUser = db.prepare(
    "INSERT INTO users (email, password_hash, name, phone, role, blocked) VALUES (?, ?, ?, ?, ?, ?)");
  const ids: Record<string, number> = {};
  for (const u of USERS) {
    const r = addUser.run(u.email, bcrypt.hashSync(u.password, 8), u.name, u.phone, u.role, u.blocked);
    ids[u.email] = Number(r.lastInsertRowid);
  }

  const addDoctor = db.prepare(
    "INSERT INTO doctors (name, specialty, experience, rating, price, room, about, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  DOCTORS.forEach(([name, specialty, exp, rating, price], i) => {
    addDoctor.run(name, specialty, exp, rating, price, `${100 + i * 3}`,
      `${specialty}, стаж ${exp} лет. Принимает взрослых${specialty === "Педиатр" ? " и детей" : ""}.`,
      i === 0 ? ids["doctor@medbook.test"] : null);
  });

  const addAppt = db.prepare(
    "INSERT INTO appointments (user_id, doctor_id, date, time, reason, sms, status) VALUES (?, ?, ?, ?, ?, ?, ?)");
  const anna = ids["anna@medbook.test"], boris = ids["boris@medbook.test"];
  addAppt.run(anna, 1, workday(3), "10:00", "Плановый осмотр", 1, "booked");
  addAppt.run(anna, 2, workday(-10), "14:30", "Боли в груди после нагрузки", 0, "done");
  addAppt.run(anna, 4, workday(6), "09:00", "Проверка зрения", 0, "cancelled");
  addAppt.run(boris, 1, workday(5), "11:30", "Температура и кашель", 1, "booked");
}
