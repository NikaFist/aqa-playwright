// КОПИЯ пользователей в сервисах clinic, cardio, notifications.
//
// Хозяин пользователей — сервис auth. Другим сервисам тоже нужны имена и роли (кто записался к целителю,
// кто подписал ЭКГ). Ходить в auth на каждый запрос — медленно, и если auth упадёт, упадут все.
// Поэтому каждый сервис держит у себя КОПИЮ (таблица users без паролей) и обновляет её по событиям
// user.created / user.updated из топика medbook.users.
//
// Цена: копия обновляется не мгновенно (eventual consistency — «согласованность в итоге»).
// Сменили имя в профиле → в clinic новое имя появится через долю секунды, а не сразу.
import type { Db } from "./db.ts";
import { callService } from "./http.ts";
import { log } from "./log.ts";

export type Role = "patient" | "nurse" | "doctor" | "head" | "admin";
export const ROLES: Role[] = ["patient", "nurse", "doctor", "head", "admin"];

export type User = {
  id: number; email: string; name: string; phone: string | null; role: Role; blocked: number;
  avatar: string | null; ecg_doctor: number; two_factor: number; created_at: string;
};

// Формат пользователя в событиях medbook.users (contracts/events/user-event.schema.json)
export type UserData = {
  id: number; email: string; name: string; phone: string | null; role: Role; blocked: boolean;
  avatar: string | null; ecgDoctor: boolean; twoFactor: boolean; createdAt: string;
};

export function createUsersReplica(db: Db) {
  db.exec(`
    -- КОПИЯ пользователей из сервиса auth (только чтение!). Обновляется по событиям medbook.users
    CREATE TABLE IF NOT EXISTS users (
      id          INTEGER PRIMARY KEY,     -- тот же id, что в auth
      email       TEXT NOT NULL,
      name        TEXT NOT NULL,
      phone       TEXT,
      role        TEXT NOT NULL,
      blocked     INTEGER NOT NULL DEFAULT 0,
      avatar      TEXT,
      ecg_doctor  INTEGER NOT NULL DEFAULT 0, -- целитель Крыла сердечных недугов (сердцевед)
      two_factor  INTEGER NOT NULL DEFAULT 0,
      created_at  TEXT NOT NULL,
      synced_at   TEXT NOT NULL            -- когда копия последний раз обновилась
    );
  `);
}

export function upsertUser(db: Db, u: UserData, fields?: (keyof UserData)[]) {
  const existing = db.prepare("SELECT * FROM users WHERE id = ?").get(u.id) as User | undefined;
  // fields — обновить только эти поля (остальные оставить как были в копии)
  const pick = <K extends keyof UserData>(k: K, cur: unknown) => (!existing || !fields || fields.includes(k) ? u[k] : cur);
  db.prepare(`INSERT INTO users (id, email, name, phone, role, blocked, avatar, ecg_doctor, two_factor, created_at, synced_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET email = excluded.email, name = excluded.name, phone = excluded.phone, role = excluded.role,
      blocked = excluded.blocked, avatar = excluded.avatar, ecg_doctor = excluded.ecg_doctor, two_factor = excluded.two_factor,
      synced_at = excluded.synced_at`)
    .run(u.id, pick("email", existing?.email) as string, pick("name", existing?.name) as string, pick("phone", existing?.phone) as string | null,
      pick("role", existing?.role) as string, (pick("blocked", !!existing?.blocked) ? 1 : 0), pick("avatar", existing?.avatar) as string | null,
      u.ecgDoctor ? 1 : 0, u.twoFactor ? 1 : 0, u.createdAt, new Date().toISOString());
}

// Полная копия «с нуля»: спросить у auth всех пользователей (GET /internal/users).
// Так делают при первом запуске сервиса и после сброса тестовых данных
export async function syncUsersFromAuth(db: Db) {
  const { status, data } = await callService<UserData[]>("auth", "/internal/users", { timeoutMs: 5000 });
  if (status !== 200) throw new Error(`auth ответил ${status}`);
  db.exec("DELETE FROM users");
  for (const u of data) upsertUser(db, u);
  log(`копия пользователей загружена из auth: ${data.length}`);
}

// Пользователя ещё нет в копии (только что зарегистрировался, событие не дошло) — спросить auth напрямую
export async function fetchUserFromAuth(db: Db, id: number): Promise<User | undefined> {
  try {
    const { status, data } = await callService<UserData>("auth", `/internal/users/${id}`);
    if (status !== 200) return undefined;
    upsertUser(db, data);
    return db.prepare("SELECT * FROM users WHERE id = ?").get(id) as User;
  } catch { return undefined; }
}

// Запускать при старте сервиса: если копия пустая — загрузить, auth ещё не поднялся — ждать
export async function ensureUsersReplica(db: Db) {
  if ((db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n) return;
  for (;;) {
    try { await syncUsersFromAuth(db); return; } catch { await new Promise(r => setTimeout(r, 1000)); }
  }
}

export const toUserData = (u: User): UserData => ({
  id: u.id, email: u.email, name: u.name, phone: u.phone, role: u.role, blocked: !!u.blocked, avatar: u.avatar,
  ecgDoctor: !!u.ecg_doctor, twoFactor: !!u.two_factor, createdAt: u.created_at,
});

// Как отдавать пользователя фронтенду (тот же формат, что в монолите)
export function publicUser(u: User) {
  return {
    id: u.id, email: u.email, name: u.name, phone: u.phone, role: u.role, blocked: !!u.blocked, avatar: u.avatar,
    createdAt: u.created_at, twoFactor: !!u.two_factor,
    ecgStaff: (u.role === "doctor" && !!u.ecg_doctor) || ["nurse", "head", "admin"].includes(u.role),
  };
}
