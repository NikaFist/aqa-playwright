// База сервиса auth: data/auth.db. Здесь живут НАСТОЯЩИЕ пользователи (с паролями).
// У других сервисов — только копия без паролей (см. shared/users.ts).
import bcrypt from "bcryptjs";
import fs from "node:fs";
import path from "node:path";
import { openDb, createPlatformTables, dropAllTables, inTransaction } from "../../shared/db.ts";
import { DATA_DIR } from "../../shared/config.ts";
import type { User, UserData } from "../../shared/users.ts";

export const db = openDb("auth");
export const UPLOADS_DIR = path.join(DATA_DIR, "auth-uploads");
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// Пользователь в auth = пользователь из копии + пароль и секрет 2FA
export type AuthUser = User & { password_hash: string; totp_secret: string | null };

export function createTables() {
  createPlatformTables(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      email         TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,          -- пароль хранится не как есть, а как «хэш»
      name          TEXT NOT NULL,
      phone         TEXT,
      role          TEXT NOT NULL DEFAULT 'patient' CHECK (role IN ('patient', 'nurse', 'doctor', 'head', 'admin')),
      blocked       INTEGER NOT NULL DEFAULT 0,
      avatar        TEXT,
      ecg_doctor    INTEGER NOT NULL DEFAULT 0, -- целитель Крыла сердечных недугов: ему открыт модуль ЭКГ
      two_factor    INTEGER NOT NULL DEFAULT 0,
      totp_secret   TEXT,                   -- секрет для входа в два шага (2FA); NULL — 2FA выключена
      created_at    TEXT NOT NULL DEFAULT (datetime('now'))
    );
    -- Ссылки «Забыли пароль?»: одноразовые, живут 30 минут
    CREATE TABLE IF NOT EXISTS password_resets (
      token      TEXT PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id),
      expires_at TEXT NOT NULL,
      used       INTEGER NOT NULL DEFAULT 0
    );
  `);
}

export const userById = (id: number) => db.prepare("SELECT * FROM users WHERE id = ?").get(id) as AuthUser | undefined;
export const userByEmail = (email: string) => db.prepare("SELECT * FROM users WHERE email = ?").get(email) as AuthUser | undefined;

// Формат для событий medbook.users и для GET /internal/users
export const userData = (u: AuthUser): UserData => ({
  id: u.id, email: u.email, name: u.name, phone: u.phone, role: u.role, blocked: !!u.blocked, avatar: u.avatar,
  ecgDoctor: !!u.ecg_doctor, twoFactor: !!u.totp_secret, createdAt: u.created_at,
});

// Тестовые пользователи — те же, что в монолите (таблица в medbook/README.md)
export const USERS = [
  { email: "anna@medbook.test",    password: "Anna12345!",    name: "Анна Петрова",    phone: "+375291112233", role: "patient", blocked: 0, ecg: 0 },
  { email: "boris@medbook.test",   password: "Boris12345!",   name: "Борис Иванов",    phone: "+375297778899", role: "patient", blocked: 0, ecg: 0 },
  { email: "doctor@medbook.test",  password: "Doctor12345!",  name: "Ирина Соколова",  phone: null,            role: "doctor",  blocked: 0, ecg: 0 },
  { email: "admin@medbook.test",   password: "Admin12345!",   name: "Смотритель Системы",   phone: null,            role: "admin",   blocked: 0, ecg: 0 },
  { email: "blocked@medbook.test", password: "Blocked12345!", name: "Пётр Заблокирован", phone: null,          role: "patient", blocked: 1, ecg: 0 },
  { email: "nurse@medbook.test",   password: "Nurse12345!",   name: "Ольга Ветрова",   phone: null,            role: "nurse",   blocked: 0, ecg: 0 },
  { email: "cardio@medbook.test",  password: "Cardio12345!",  name: "Алексей Ковалёв", phone: null,            role: "doctor",  blocked: 0, ecg: 1 },
  { email: "viktor@medbook.test",  password: "Viktor12345!",  name: "Виктор Гришин",   phone: null,            role: "doctor",  blocked: 0, ecg: 1 },
  { email: "head@medbook.test",    password: "Head12345!",    name: "Елена Гордеева",  phone: null,            role: "head",    blocked: 0, ecg: 0 },
  { email: "secure@medbook.test",  password: "Secure12345!",  name: "Марина Лебедева", phone: null,            role: "doctor",  blocked: 0, ecg: 0 },
] as const;
export const TOTP_SECRET = "JBSWY3DPEHPK3PXP";

export function seed() {
  dropAllTables(db);
  createTables();
  inTransaction(db, () => {
    const add = db.prepare("INSERT INTO users (email, password_hash, name, phone, role, blocked, ecg_doctor) VALUES (?, ?, ?, ?, ?, ?, ?)");
    for (const u of USERS) add.run(u.email, bcrypt.hashSync(u.password, 8), u.name, u.phone, u.role, u.blocked, u.ecg);
    db.prepare("UPDATE users SET totp_secret = ?, two_factor = 1 WHERE email = ?").run(TOTP_SECRET, "secure@medbook.test");
  });
}
