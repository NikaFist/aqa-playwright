// База данных: SQLite — вся база лежит в одном файле data/medbook.db.
// В реальных проектах чаще PostgreSQL, но SQL-запросы те же самые.
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

export const DATA_DIR = process.env.DATA_DIR || path.resolve("data");
export const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, "medbook.db"));
db.exec("PRAGMA foreign_keys = ON");

// Версия схемы. Поменялась структура таблиц → при запуске база пересоздаётся (см. server/index.ts)
export const SCHEMA_VERSION = 4;

// Роли:
//   patient — пациент; nurse — сестра-травница (снимает и загружает ЭКГ);
//   doctor  — целитель (сердцевед размечает ЭКГ и пишет заключение);
//   head    — заведующая отделением (проверяет и подписывает заключения);
//   admin   — смотритель системы.
export const ROLES = ["patient", "nurse", "doctor", "head", "admin"] as const;
export type Role = typeof ROLES[number];

// Таблицы. Их можно открыть любой программой для SQLite (например, DB Browser for SQLite)
export function createTables() {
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
      totp_secret   TEXT,                   -- секрет для входа в два шага (2FA); NULL — 2FA выключена
      created_at    TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS doctors (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT NOT NULL,
      specialty  TEXT NOT NULL,
      experience INTEGER NOT NULL,          -- стаж, лет
      rating     REAL NOT NULL,
      price      INTEGER NOT NULL,          -- цена приёма, BYN
      room       TEXT NOT NULL,
      about      TEXT NOT NULL,
      user_id    INTEGER REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS appointments (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL REFERENCES users(id),
      doctor_id  INTEGER NOT NULL REFERENCES doctors(id),
      date       TEXT NOT NULL,             -- 2026-12-31
      time       TEXT NOT NULL,             -- 09:30
      reason     TEXT NOT NULL,
      sms        INTEGER NOT NULL DEFAULT 0,
      sms_status TEXT,                      -- queued, sent, failed — как дела у SMS-подтверждения
      status     TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'cancelled', 'done')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- ===== Интеграции (тема 24) =====
    -- Очередь фоновых задач: письма и SMS уходят не сразу, а через воркер (server/jobs.ts)
    CREATE TABLE IF NOT EXISTS jobs (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      type        TEXT NOT NULL,             -- email, sms
      payload     TEXT NOT NULL,             -- JSON: кому, что
      ref         TEXT,                      -- к чему относится: appointment:12
      status      TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
      attempts    INTEGER NOT NULL DEFAULT 0,
      last_error  TEXT,
      run_at      TEXT NOT NULL,             -- не раньше этого времени (ISO)
      created_at  TEXT NOT NULL,
      done_at     TEXT
    );
    -- Оплата приёма через внешнего провайдера PayDemo (server/integrations/paydemo.ts)
    CREATE TABLE IF NOT EXISTS payments (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      appointment_id INTEGER NOT NULL REFERENCES appointments(id),
      session_id     TEXT NOT NULL UNIQUE,   -- номер сессии у провайдера
      amount         INTEGER NOT NULL,       -- BYN
      status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed')),
      error          TEXT,
      created_at     TEXT NOT NULL,
      updated_at     TEXT NOT NULL
    );
    -- Обработанные события вебхуков: повтор того же события не должен оплатить дважды
    CREATE TABLE IF NOT EXISTS webhook_events (
      event_id    TEXT PRIMARY KEY,
      received_at TEXT NOT NULL
    );
    -- Ссылки «Забыли пароль?»: одноразовые, живут 30 минут
    CREATE TABLE IF NOT EXISTS password_resets (
      token      TEXT PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id),
      expires_at TEXT NOT NULL,
      used       INTEGER NOT NULL DEFAULT 0
    );
    -- Результаты анализов, пришедшие из алхимической алхимической алхимической лаборатории через Kafka (топик lab.results)
    CREATE TABLE IF NOT EXISTS lab_results (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      patient_id  INTEGER NOT NULL REFERENCES patients(id),
      external_id TEXT NOT NULL UNIQUE,      -- id результата в алхимической алхимической алхимической лаборатории (повтор сообщения не задвоит)
      test        TEXT NOT NULL,             -- название анализа
      value       REAL NOT NULL,
      unit        TEXT NOT NULL,
      flag        TEXT CHECK (flag IN ('low', 'normal', 'high')),
      taken_at    TEXT NOT NULL,
      received_at TEXT NOT NULL
    );

    -- ===== Крыло сердечных недугов =====

    -- Медкарта пациента. Не то же самое, что учётная запись: у многих пациентов
    -- нет входа в MedBook, их карту заводит сестра-травница. user_id — если вход есть.
    CREATE TABLE IF NOT EXISTS patients (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      mrn        TEXT NOT NULL UNIQUE,      -- номер медкарты: MK-000123
      full_name  TEXT NOT NULL,
      birth_date TEXT,                      -- 1985-04-17
      sex        TEXT CHECK (sex IN ('M', 'F')),
      phone      TEXT,
      allergies  TEXT,
      user_id    INTEGER UNIQUE REFERENCES users(id),
      created_at TEXT NOT NULL
    );
    -- Аппараты ЭКГ
    CREATE TABLE IF NOT EXISTS devices (
      id       INTEGER PRIMARY KEY AUTOINCREMENT,
      name     TEXT NOT NULL,
      serial   TEXT NOT NULL UNIQUE,
      room     TEXT NOT NULL,
      active   INTEGER NOT NULL DEFAULT 1
    );
    -- Исследование ЭКГ и его путь: new → in_progress → review → signed (или cancelled)
    CREATE TABLE IF NOT EXISTS studies (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      number       TEXT UNIQUE,             -- ECG-2026-00042
      patient_id   INTEGER NOT NULL REFERENCES patients(id),
      device_id    INTEGER NOT NULL REFERENCES devices(id),
      uploaded_by  INTEGER NOT NULL REFERENCES users(id),
      assigned_to  INTEGER REFERENCES users(id),   -- целитель, который взял в работу
      priority     TEXT NOT NULL CHECK (priority IN ('routine', 'urgent', 'cito')),
      status       TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_progress', 'review', 'signed', 'cancelled')),
      comment      TEXT,
      cancel_reason TEXT,
      fs           INTEGER NOT NULL,        -- точек в секунду
      signal       TEXT NOT NULL,           -- JSON-массив значений, мВ
      ai_status    TEXT NOT NULL DEFAULT 'pending' CHECK (ai_status IN ('pending', 'ready', 'failed')),
      ai_ready_at  TEXT,                    -- когда «ИИ» закончит анализ
      ai_hr        INTEGER,                 -- пульс по мнению ИИ
      created_at   TEXT NOT NULL,           -- 2026-12-22T10:15:00 (местное время)
      due_at       TEXT NOT NULL,           -- срок: cito 1 ч, urgent 4 ч, routine 48 ч
      signed_by    INTEGER REFERENCES users(id),
      signed_at    TEXT
    );
    -- Находки ИИ. Целитель каждую принимает или отклоняет
    CREATE TABLE IF NOT EXISTS ai_findings (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      study_id   INTEGER NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
      code       TEXT NOT NULL,
      label      TEXT NOT NULL,
      confidence REAL NOT NULL,             -- 0..1
      start_ms   INTEGER,
      end_ms     INTEGER,
      decision   TEXT CHECK (decision IN ('accepted', 'rejected'))
    );
    -- Метки, которые целитель ставит на кардиограмме
    CREATE TABLE IF NOT EXISTS markers (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      study_id   INTEGER NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
      type       TEXT NOT NULL CHECK (type IN ('P', 'QRS', 'T', 'PVC', 'AF', 'artifact')),
      time_ms    INTEGER NOT NULL,
      author_id  INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL
    );
    -- Заключение целителя (одно на исследование). version растёт при каждом сохранении
    CREATE TABLE IF NOT EXISTS conclusions (
      study_id   INTEGER PRIMARY KEY REFERENCES studies(id) ON DELETE CASCADE,
      version    INTEGER NOT NULL DEFAULT 1,
      rhythm     TEXT,
      hr         INTEGER,
      pr         INTEGER,
      qrs        INTEGER,
      qt         INTEGER,
      findings   TEXT NOT NULL DEFAULT '[]', -- JSON-массив кодов
      text       TEXT NOT NULL DEFAULT '',
      author_id  INTEGER REFERENCES users(id),
      updated_at TEXT NOT NULL,
      review_comment TEXT                   -- почему заведующая вернула на доработку
    );
    -- Подписанные версии заключения: после поправки старая версия не теряется
    CREATE TABLE IF NOT EXISTS conclusion_versions (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      study_id   INTEGER NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
      data       TEXT NOT NULL,             -- JSON заключения на момент подписи
      signed_by  INTEGER NOT NULL REFERENCES users(id),
      signed_at  TEXT NOT NULL,
      amend_reason TEXT                     -- причина поправки (заполняется при поправке)
    );
    CREATE TABLE IF NOT EXISTS notifications (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL REFERENCES users(id),
      text       TEXT NOT NULL,
      link       TEXT,
      read       INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    -- Журнал действий: кто, что и когда сделал. В медицинских системах обязателен
    CREATE TABLE IF NOT EXISTS audit (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER REFERENCES users(id),
      action     TEXT NOT NULL,             -- study.sign, patient.create…
      entity     TEXT NOT NULL,             -- study, patient, user, device
      entity_id  INTEGER,
      details    TEXT,
      created_at TEXT NOT NULL
    );
  `);
}

export function dropTables() {
  db.exec(`
    DROP TABLE IF EXISTS jobs; DROP TABLE IF EXISTS webhook_events; DROP TABLE IF EXISTS lab_results;
    DROP TABLE IF EXISTS password_resets; DROP TABLE IF EXISTS payments;
    DROP TABLE IF EXISTS audit; DROP TABLE IF EXISTS notifications;
    DROP TABLE IF EXISTS conclusion_versions; DROP TABLE IF EXISTS conclusions;
    DROP TABLE IF EXISTS markers; DROP TABLE IF EXISTS ai_findings; DROP TABLE IF EXISTS studies;
    DROP TABLE IF EXISTS devices; DROP TABLE IF EXISTS patients;
    DROP TABLE IF EXISTS appointments; DROP TABLE IF EXISTS doctors; DROP TABLE IF EXISTS users;`);
}

export const schemaVersion = () => (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;

// Типы строк из базы
export type User = {
  id: number; email: string; password_hash: string; name: string; phone: string | null;
  role: Role; blocked: number; avatar: string | null; totp_secret: string | null; created_at: string;
};
export type Doctor = {
  id: number; name: string; specialty: string; experience: number; rating: number;
  price: number; room: string; about: string; user_id: number | null;
};
export type Appointment = {
  id: number; user_id: number; doctor_id: number; date: string; time: string;
  reason: string; sms: number; sms_status: string | null; status: "booked" | "cancelled" | "done"; created_at: string;
};
export type Patient = {
  id: number; mrn: string; full_name: string; birth_date: string | null; sex: "M" | "F" | null;
  phone: string | null; allergies: string | null; user_id: number | null; created_at: string;
};
export type Device = { id: number; name: string; serial: string; room: string; active: number };
export type StudyStatus = "new" | "in_progress" | "review" | "signed" | "cancelled";
export type Priority = "routine" | "urgent" | "cito";
export type Study = {
  id: number; number: string; patient_id: number; device_id: number; uploaded_by: number;
  assigned_to: number | null; priority: Priority; status: StudyStatus; comment: string | null;
  cancel_reason: string | null; fs: number; signal: string; ai_status: "pending" | "ready" | "failed";
  ai_ready_at: string | null; ai_hr: number | null; created_at: string; due_at: string;
  signed_by: number | null; signed_at: string | null;
};
export type Finding = {
  id: number; study_id: number; code: string; label: string; confidence: number;
  start_ms: number | null; end_ms: number | null; decision: "accepted" | "rejected" | null;
};
export type Marker = { id: number; study_id: number; type: string; time_ms: number; author_id: number; created_at: string };
export type Conclusion = {
  study_id: number; version: number; rhythm: string | null; hr: number | null; pr: number | null;
  qrs: number | null; qt: number | null; findings: string; text: string; author_id: number | null;
  updated_at: string; review_comment: string | null;
};

// Что про пользователя можно отдавать наружу (без хэша пароля!)
// ecgStaff — сотрудник Крыла сердечных недугов (сестра-травница, сердцевед, заведующая, смотритель): ему доступен модуль ЭКГ
export function publicUser(u: User) {
  const cardiologist = u.role === "doctor" &&
    !!db.prepare("SELECT id FROM doctors WHERE user_id = ? AND specialty = 'Сердцевед'").get(u.id);
  return { id: u.id, email: u.email, name: u.name, phone: u.phone, role: u.role,
           blocked: !!u.blocked, avatar: u.avatar, createdAt: u.created_at, twoFactor: !!u.totp_secret,
           ecgStaff: cardiologist || ["nurse", "head", "admin"].includes(u.role) };
}
