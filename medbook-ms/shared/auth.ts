// Проверка входа в сервисах. Токен (JWT) выдаёт сервис auth, а проверить его может любой сервис сам:
// подпись сверяется общим секретом JWT_SECRET, в базу auth ходить не нужно.
// Gateway проверяет токен первым, но сервисы проверяют ещё раз — на случай, если к ним обратились напрямую.
import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import type { Db } from "./db.ts";
import { fetchUserFromAuth, type User } from "./users.ts";
import { context } from "./log.ts";

export const JWT_SECRET = process.env.JWT_SECRET || "dev-secret-change-me";

declare global {
  namespace Express { interface Request { user?: User } }
}

export function readToken(req: { headers: Request["headers"] }): string | undefined {
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) return header.slice(7);
  const m = (req.headers.cookie ?? "").match(/(?:^|;\s*)token=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : undefined;
}

// Проверить токен: подпись, срок, назначение. Ответ — id пользователя или текст ошибки (как в монолите)
export function verifyToken(token: string | undefined): { userId: number; role: string } | { error: string } {
  if (!token) return { error: "Нужно войти в систему" };
  try {
    const p = jwt.verify(token, JWT_SECRET) as { sub: string; role: string; purpose?: string };
    // «Билет» 2FA подписан тем же ключом, но пропуском не является
    if (p.purpose) return { error: "Вход не завершён: нужен код подтверждения" };
    return { userId: Number(p.sub), role: p.role };
  } catch {
    return { error: "Сессия истекла, войдите снова" };
  }
}

// Пропускает только вошедших. Пользователя берёт из СВОЕЙ базы (у clinic/cardio/notifications это копия).
// readThrough — если в копии ещё нет (событие не дошло), спросить auth
export function requireAuth(db: Db, opts: { readThrough?: boolean } = {}) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const v = verifyToken(readToken(req));
    if ("error" in v) return res.status(401).json({ error: v.error });
    let user = db.prepare("SELECT * FROM users WHERE id = ?").get(v.userId) as User | undefined;
    if (!user && opts.readThrough) user = await fetchUserFromAuth(db, v.userId);
    if (!user) return res.status(401).json({ error: "Пользователь не найден" });
    if (user.blocked) return res.status(403).json({ error: "Пользователь заблокирован" });
    req.user = user;
    const store = context.getStore();
    if (store) store.userId = user.id;
    next();
  };
}

// Пропускает только нужные роли. Вошла, но роль не та → 403
export function requireRole(...roles: User["role"][]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) return res.status(403).json({ error: "Недостаточно прав" });
    next();
  };
}
