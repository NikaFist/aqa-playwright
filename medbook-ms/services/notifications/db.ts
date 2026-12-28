// База сервиса notifications: data/notifications.db — колокольчик, очередь задач (письма, SMS) и КОПИЯ пользователей
import { openDb, createPlatformTables, dropAllTables, inTransaction } from "../../shared/db.ts";
import { createUsersReplica, syncUsersFromAuth } from "../../shared/users.ts";
import { stamp } from "../../shared/dates.ts";

export const db = openDb("notifications");

export function createTables() {
  createPlatformTables(db);
  createUsersReplica(db);
  db.exec(`
    -- Колокольчик в шапке сайта
    CREATE TABLE IF NOT EXISTS notifications (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL,
      text       TEXT NOT NULL,
      link       TEXT,
      read       INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    -- Очередь фоновых задач: письма и SMS уходят не сразу, а через воркер (jobs.ts)
    CREATE TABLE IF NOT EXISTS jobs (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      type           TEXT NOT NULL,             -- email, sms
      payload        TEXT NOT NULL,             -- JSON: кому, что
      ref            TEXT,                      -- к чему относится: appointment:12
      status         TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
      attempts       INTEGER NOT NULL DEFAULT 0,
      last_error     TEXT,
      run_at         TEXT NOT NULL,
      created_at     TEXT NOT NULL,
      done_at        TEXT,
      correlation_id TEXT                       -- X-Request-Id запроса, из-за которого появилась задача
    );
  `);
}

const hoursAgo = (h: number) => stamp(new Date(Date.now() - h * 3600_000));

export async function seed() {
  dropAllTables(db);
  createTables();
  await syncUsersFromAuth(db);
  const id = (email: string) => (db.prepare("SELECT id FROM users WHERE email = ?").get(email) as { id: number }).id;
  const anna = id("anna@medbook.test"), kovalev = id("cardio@medbook.test"), grishin = id("viktor@medbook.test"), head = id("head@medbook.test");
  const study1 = `ECG-${hoursAgo(240).slice(0, 4)}-00001`;
  inTransaction(db, () => {
    const add = db.prepare("INSERT INTO notifications (user_id, text, link, read, created_at) VALUES (?, ?, ?, ?, ?)");
    add.run(anna, "Готово заключение ЭКГ " + study1, "/studies/1", 1, hoursAgo(220));
    add.run(kovalev, "Новое исследование: Cito (1 ч)", "/studies/3", 0, hoursAgo(2));
    add.run(grishin, "Новое исследование: Cito (1 ч)", "/studies/3", 0, hoursAgo(2));
    add.run(kovalev, "Новое исследование: Срочно (4 ч)", "/studies/5", 0, hoursAgo(5));
    add.run(grishin, "Новое исследование: Срочно (4 ч)", "/studies/5", 0, hoursAgo(5));
    add.run(head, "На проверку: исследование 4", "/studies/4", 0, hoursAgo(1));
    add.run(head, "На проверку: исследование 9", "/studies/9", 0, hoursAgo(20));
    add.run(head, "Еженедельный отчёт отделения готов", "/dashboard", 1, hoursAgo(72));
  });
}
