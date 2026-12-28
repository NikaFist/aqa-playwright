// Выдача токенов. Только auth умеет ВЫДАВАТЬ токен, а проверить его может любой сервис (shared/auth.ts)
import type { Response } from "express";
import jwt from "jsonwebtoken";
import { JWT_SECRET } from "../../shared/auth.ts";
import type { AuthUser } from "./db.ts";

export const TOKEN_TTL_SECONDS = Number(process.env.TOKEN_TTL_SECONDS || 3600); // 1 час

export const makeToken = (u: AuthUser) => jwt.sign({ sub: String(u.id), role: u.role }, JWT_SECRET, { expiresIn: TOKEN_TTL_SECONDS });

// Токен — в httpOnly cookie (для браузера) и в ответе (для API-тестов)
export function issueToken(res: Response, u: AuthUser) {
  const token = makeToken(u);
  res.cookie("token", token, { httpOnly: true, sameSite: "lax", maxAge: TOKEN_TTL_SECONDS * 1000 });
  return token;
}

// Вход в два шага: после верного пароля — «билет» на 5 минут, с ним можно только отправить код
export const makeTicket = (u: AuthUser) => jwt.sign({ sub: String(u.id), purpose: "2fa" }, JWT_SECRET, { expiresIn: 300 });
export function readTicket(ticket: unknown): number | null {
  if (typeof ticket !== "string") return null;
  try {
    const p = jwt.verify(ticket, JWT_SECRET) as { sub: string; purpose?: string };
    return p.purpose === "2fa" ? Number(p.sub) : null;
  } catch { return null; }
}

// Защита от подбора пароля: 5 неудачных попыток → вход закрыт на 60 секунд
const attempts = new Map<string, { count: number; until: number }>();
export const clearLoginAttempts = () => attempts.clear();
export function isLocked(key: string) {
  const a = attempts.get(key);
  return !!a && a.until > Date.now();
}
export function loginFailed(key: string) {
  const a = attempts.get(key) || { count: 0, until: 0 };
  a.count++;
  if (a.count >= 5) { a.until = Date.now() + 60_000; a.count = 0; }
  attempts.set(key, a);
}
export const loginOk = (key: string) => attempts.delete(key);
