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

// Выдать токен: в httpOnly cookie (для браузера) и в ответе (для API-тестов)
export function issueToken(res: Response, u: User) {
  const token = makeToken(u);
  // httpOnly — JavaScript на странице не может прочитать cookie (защита от кражи токена)
  res.cookie("token", token, { httpOnly: true, sameSite: "lax", maxAge: TOKEN_TTL_SECONDS * 1000 });
  return token;
}

// Вход в два шага: после верного пароля — «билет» на 5 минут. Это НЕ пропуск в систему:
// с ним можно только отправить код в POST /api/auth/2fa
export const makeTicket = (u: User) => jwt.sign({ sub: String(u.id), purpose: "2fa" }, SECRET, { expiresIn: 300 });
export function readTicket(ticket: unknown): number | null {
  if (typeof ticket !== "string") return null;
  try {
    const p = jwt.verify(ticket, SECRET) as { sub: string; purpose?: string };
    return p.purpose === "2fa" ? Number(p.sub) : null;
  } catch { return null; }
}

// ===== Закрытый стенд (HTTP Basic Auth) =====
// Так часто закрывают тестовые стенды от посторонних: браузер показывает своё окно «логин/пароль»
// (это не HTML-форма!) и потом сам шлёт заголовок Authorization: Basic base64(логин:пароль).
// Включается переменной: STAND_AUTH=stand:Stand12345 npm start
// Упрощения учебного стенда:
//   - /api/health открыт (по нему Playwright ждёт запуска сервера);
//   - запрос с заголовком Bearer пропускается: заголовок Authorization один, в нём не уместить и Basic, и токен.
//     На настоящих стендах из-за этого Basic часто ставят только на страницы, а API защищают токеном.
export const STAND_AUTH = process.env.STAND_AUTH || "";
export function standAuth(req: Request, res: Response, next: NextFunction) {
  // Открыто: health и адреса, куда ходят СЕРВЕРЫ (вебхуки, почта, SMS) — у них нет пароля стенда.
  // На проектах это частая проблема: закрыли стенд — и перестали доходить вебхуки
  if (!STAND_AUTH || req.path === "/api/health" || /^\/(api\/webhooks|mail\/api|ext\/sms\/api)\//.test(req.path)) return next();
  const header = req.headers.authorization ?? "";
  if (header.startsWith("Bearer ")) return next();
  if (header.startsWith("Basic ") && Buffer.from(header.slice(6), "base64").toString() === STAND_AUTH) return next();
  res.set("WWW-Authenticate", 'Basic realm="MedBook test stand", charset="UTF-8"');
  res.status(401).send("Тестовый стенд закрыт. Нужны логин и пароль стенда.");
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

// Кто владелец токена (для WebSocket: там нет req/res, только cookie при подключении)
export function userFromToken(token: string | undefined): User | null {
  if (!token) return null;
  try {
    const p = jwt.verify(token, SECRET) as { sub: string; purpose?: string };
    if (p.purpose) return null;
    const u = db.prepare("SELECT * FROM users WHERE id = ?").get(Number(p.sub)) as User | undefined;
    return u && !u.blocked ? u : null;
  } catch { return null; }
}

// Пропускает только вошедших. Нет токена или он плохой → 401 Unauthorized
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = readToken(req);
  if (!token) return res.status(401).json({ error: "Нужно войти в систему" });
  try {
    const payload = jwt.verify(token, SECRET) as { sub: string; purpose?: string };
    // «Билет» 2FA подписан тем же ключом, но пропуском не является
    if (payload.purpose) return res.status(401).json({ error: "Вход не завершён: нужен код подтверждения" });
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
