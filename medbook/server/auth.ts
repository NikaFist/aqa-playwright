// Аутентификация (кто ты?) и авторизация (что тебе можно?).
//
// Как это работает:
// 1. POST /api/auth/login — сервер сверяет пароль с хэшем в базе.
// 2. Если верно — выдаёт токен JWT (подписанная строка: id пользователя, роль, срок жизни).
// 3. Токен кладётся в cookie «token» (для браузера) и возвращается в ответе (для API-тестов).
// 4. Каждый следующий запрос несёт токен: браузер — в cookie сам, тесты — в заголовке
//    Authorization: Bearer <токен>. Сервер проверяет подпись и пускает дальше.
import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { db, type User } from "./db.js";

const SECRET = process.env.JWT_SECRET || "dev-secret-change-me";
export const TOKEN_TTL_SECONDS = Number(process.env.TOKEN_TTL_SECONDS || 3600); // 1 час

export function makeToken(u: User) {
  return jwt.sign({ sub: String(u.id), role: u.role }, SECRET, { expiresIn: TOKEN_TTL_SECONDS });
}

// Защита от подбора пароля: 5 неудачных попыток → вход для этого email закрыт на 60 секунд
const attempts = new Map<string, { count: number; until: number }>();
export const clearLoginAttempts = () => attempts.clear();
export function isLocked(email: string) {
  const a = attempts.get(email);
  return !!a && a.until > Date.now();
}
export function loginFailed(email: string) {
  const a = attempts.get(email) || { count: 0, until: 0 };
  a.count++;
  if (a.count >= 5) { a.until = Date.now() + 60_000; a.count = 0; }
  attempts.set(email, a);
}
export const loginOk = (email: string) => attempts.delete(email);

declare global {
  namespace Express { interface Request { user?: User } }
}

function readToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) return header.slice(7);
  return req.cookies?.token;
}

// Пропускает только вошедших. Нет токена или он плохой → 401 Unauthorized
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = readToken(req);
  if (!token) return res.status(401).json({ error: "Нужно войти в систему" });
  try {
    const payload = jwt.verify(token, SECRET) as { sub: string };
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(Number(payload.sub)) as User | undefined;
    if (!user) return res.status(401).json({ error: "Пользователь не найден" });
    if (user.blocked) return res.status(403).json({ error: "Пользователь заблокирован" });
    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: "Сессия истекла, войдите снова" });
  }
}

// Пропускает только нужные роли. Вошла, но роль не та → 403 Forbidden
export function requireRole(...roles: User["role"][]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: "Недостаточно прав" });
    }
    next();
  };
}
