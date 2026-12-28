// База сервиса clinic: data/clinic.db — целители, записи на приём и КОПИЯ пользователей.
import { openDb, createPlatformTables, dropAllTables, inTransaction } from "../../shared/db.ts";
import { createUsersReplica, syncUsersFromAuth } from "../../shared/users.ts";
import { ymd } from "../../shared/dates.ts";

export const db = openDb("clinic");

export type Doctor = {
  id: number; name: string; specialty: string; experience: number; rating: number;
  price: number; room: string; about: string; user_id: number | null;
};
export type Appointment = {
  id: number; user_id: number; doctor_id: number; date: string; time: string; reason: string; sms: number;
  sms_status: string | null; status: "booked" | "cancelled" | "done"; created_at: string;
  payment_status: "pending" | "paid" | "failed" | null; payment_amount: number | null; payment_error: string | null; payment_updated_at: string | null;
};

export function createTables() {
  createPlatformTables(db);
  createUsersReplica(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS doctors (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT NOT NULL,
      specialty  TEXT NOT NULL,
      experience INTEGER NOT NULL,          -- стаж, лет
      rating     REAL NOT NULL,
      price      INTEGER NOT NULL,          -- цена приёма, BYN
      room       TEXT NOT NULL,
      about      TEXT NOT NULL,
      user_id    INTEGER                    -- id учётной записи целителя в auth (не внешний ключ: users — в другой базе!)
    );
    CREATE TABLE IF NOT EXISTS appointments (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL,          -- пациент (id из auth)
      doctor_id  INTEGER NOT NULL REFERENCES doctors(id),
      date       TEXT NOT NULL,
      time       TEXT NOT NULL,
      reason     TEXT NOT NULL,
      sms        INTEGER NOT NULL DEFAULT 0,
      sms_status TEXT,                      -- queued, sent, failed — приходит событием sms.status от notifications
      status     TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'cancelled', 'done')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      -- Копия статуса оплаты: хозяин оплат — сервис payments, сюда статус приходит событиями medbook.payments
      payment_status     TEXT,
      payment_amount     INTEGER,
      payment_error      TEXT,
      payment_updated_at TEXT
    );
  `);
}

const DOCTORS: [string, string, number, number, number][] = [
  ["Ирина Соколова", "Лекарь", 12, 4.8, 45], ["Алексей Ковалёв", "Сердцевед", 20, 4.9, 80], ["Мария Новик", "Нервовед", 8, 4.5, 60],
  ["Дмитрий Шевчук", "Очевед", 15, 4.7, 55], ["Елена Козлова", "Кожевед", 6, 4.2, 50], ["Сергей Лукашевич", "Костоправ", 25, 4.6, 70],
  ["Ольга Мельник", "Детский лекарь", 10, 4.9, 40], ["Андрей Жук", "Горловед", 9, 4.3, 50], ["Наталья Бондарь", "Лекарь", 4, 4.0, 35],
  ["Виктор Гришин", "Сердцевед", 14, 4.4, 75], ["Татьяна Климович", "Нервовед", 18, 4.8, 65], ["Павел Савицкий", "Очевед", 3, 3.9, 45],
  ["Юлия Романова", "Кожевед", 11, 4.6, 55], ["Игорь Демченко", "Костоправ", 7, 4.1, 60], ["Светлана Ткачук", "Детский лекарь", 22, 5.0, 50],
  ["Николай Литвин", "Горловед", 16, 4.7, 55], ["Анастасия Вербицкая", "Лекарь", 2, 4.4, 30], ["Максим Карпович", "Сердцевед", 5, 4.0, 70],
  ["Людмила Захарова", "Нервовед", 30, 4.9, 90], ["Роман Пашкевич", "Очевед", 13, 4.5, 50], ["Ксения Лис", "Кожевед", 1, 3.8, 40],
  ["Григорий Сидоренко", "Костоправ", 19, 4.8, 85], ["Вера Орлова", "Детский лекарь", 6, 4.6, 45],
];
const DOCTOR_ACCOUNTS: Record<string, string> = {
  "Ирина Соколова": "doctor@medbook.test", "Алексей Ковалёв": "cardio@medbook.test", "Виктор Гришин": "viktor@medbook.test",
};

function workday(n: number) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + (n >= 0 ? 1 : -1));
  return ymd(d);
}

// Тестовые данные. Сначала берём свежую копию пользователей у auth (нужны их id), потом заполняем свои таблицы
export async function seed() {
  dropAllTables(db);
  createTables();
  await syncUsersFromAuth(db);
  const id = (email: string) => (db.prepare("SELECT id FROM users WHERE email = ?").get(email) as { id: number }).id;
  inTransaction(db, () => {
    const addDoctor = db.prepare("INSERT INTO doctors (name, specialty, experience, rating, price, room, about, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
    DOCTORS.forEach(([name, specialty, exp, rating, price], i) => {
      const account = DOCTOR_ACCOUNTS[name];
      addDoctor.run(name, specialty, exp, rating, price, `${100 + i * 3}`,
        `${specialty}, стаж ${exp} лет. Принимает взрослых${specialty === "Детский лекарь" ? " и детей" : ""}.`, account ? id(account) : null);
    });
    const addAppt = db.prepare("INSERT INTO appointments (user_id, doctor_id, date, time, reason, sms, status) VALUES (?, ?, ?, ?, ?, ?, ?)");
    const anna = id("anna@medbook.test"), boris = id("boris@medbook.test");
    addAppt.run(anna, 1, workday(3), "10:00", "Плановый осмотр", 1, "booked");
    addAppt.run(anna, 2, workday(-10), "14:30", "Боли в груди после нагрузки", 0, "done");
    addAppt.run(anna, 4, workday(6), "09:00", "Проверка зрения", 0, "cancelled");
    addAppt.run(boris, 1, workday(5), "11:30", "Температура и кашель", 1, "booked");
  });
}
