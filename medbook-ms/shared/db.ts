// База данных сервиса. Главное правило микросервисов: У КАЖДОГО СЕРВИСА СВОЯ БАЗА.
// clinic не может сделать SELECT из базы auth — только спросить auth по API или получить событие.
// Здесь это отдельные файлы SQLite: data/auth.db, data/clinic.db, data/cardio.db…
// (на проектах — отдельные базы PostgreSQL, часто даже на разных серверах).
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./config.ts";

export type Db = DatabaseSync;

export function openDb(service: string): Db {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = new DatabaseSync(path.join(DATA_DIR, `${service}.db`));
  db.exec("PRAGMA journal_mode = WAL");
  return db;
}

export const dbFile = (service: string) => path.join(DATA_DIR, `${service}.db`);

// Служебные таблицы, которые есть у каждого сервиса с событиями:
// - outbox — «исходящие»: событие сначала пишется в свою базу, потом отправляется в брокер.
//   Если брокер лежит, событие не теряется — уйдёт, когда брокер поднимется (паттерн Transactional Outbox);
// - processed_events — какие события уже обработаны. Брокер может доставить одно событие дважды,
//   и сервис по eventId понимает: «это я уже делал» (идемпотентность).
export function createPlatformTables(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS outbox (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      topic      TEXT NOT NULL,
      key        TEXT,
      value      TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS processed_events (
      event_id     TEXT PRIMARY KEY,
      processed_at TEXT NOT NULL
    );
  `);
}

// Удалить все таблицы сервиса (для сброса тестовых данных)
export function dropAllTables(db: Db) {
  db.exec("PRAGMA foreign_keys = OFF");
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
  for (const t of tables) db.exec(`DROP TABLE IF EXISTS "${t.name}"`);
  db.exec("PRAGMA foreign_keys = ON");
}

export function inTransaction(db: Db, fn: () => void) {
  db.exec("BEGIN");
  try { fn(); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; }
}
