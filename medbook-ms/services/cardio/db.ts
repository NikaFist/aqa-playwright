// База сервиса cardio: data/cardio.db — медкарты, аппараты, исследования ЭКГ, заключения, журнал действий,
// анализы из алхимической алхимической лаборатории и КОПИЯ пользователей. Столбцы *_by, user_id, author_id — это id пользователей из auth:
// внешних ключей (REFERENCES users) на них нет, потому что настоящая таблица users — в другой базе.
import { openDb, createPlatformTables } from "../../shared/db.ts";
import { createUsersReplica } from "../../shared/users.ts";

export const db = openDb("cardio");
db.exec("PRAGMA foreign_keys = ON");

export function createTables() {
  createPlatformTables(db);
  createUsersReplica(db);
  db.exec(`
    -- Результаты анализов, пришедшие из алхимической алхимической лаборатории через Kafka (топик lab.results)
    CREATE TABLE IF NOT EXISTS lab_results (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      patient_id  INTEGER NOT NULL REFERENCES patients(id),
      external_id TEXT NOT NULL UNIQUE,      -- id результата в алхимической алхимической лаборатории (повтор сообщения не задвоит)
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
      user_id    INTEGER UNIQUE,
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
      uploaded_by  INTEGER NOT NULL,
      assigned_to  INTEGER,   -- целитель, который взял в работу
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
      signed_by    INTEGER,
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
      author_id  INTEGER NOT NULL,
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
      author_id  INTEGER,
      updated_at TEXT NOT NULL,
      review_comment TEXT                   -- почему заведующая вернула на доработку
    );
    -- Подписанные версии заключения: после поправки старая версия не теряется
    CREATE TABLE IF NOT EXISTS conclusion_versions (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      study_id   INTEGER NOT NULL REFERENCES studies(id) ON DELETE CASCADE,
      data       TEXT NOT NULL,             -- JSON заключения на момент подписи
      signed_by  INTEGER NOT NULL,
      signed_at  TEXT NOT NULL,
      amend_reason TEXT                     -- причина поправки (заполняется при поправке)
    );
    -- Журнал действий: кто, что и когда сделал. В медицинских системах обязателен
    CREATE TABLE IF NOT EXISTS audit (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER,
      action     TEXT NOT NULL,             -- study.sign, patient.create…
      entity     TEXT NOT NULL,             -- study, patient, user, device
      entity_id  INTEGER,
      details    TEXT,
      created_at TEXT NOT NULL
    );
  `);
}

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

