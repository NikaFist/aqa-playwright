// Закрытый стенд (HTTP Basic Auth) — как в монолите, только теперь это работа gateway: он единственный «на виду».
// Включается переменной: STAND_AUTH=stand:Stand12345 npm start
// Открыто: /api/health и адреса, куда ходят СЕРВЕРЫ (вебхуки, почта, SMS) — у них нет пароля стенда.
// Запрос с заголовком Authorization: Bearer пропускается (заголовок один — в нём не уместить и Basic, и токен).
import type { Request, Response, NextFunction } from "express";

export const STAND_AUTH = process.env.STAND_AUTH || "";

export function standAuth(req: Request, res: Response, next: NextFunction) {
  if (!STAND_AUTH || req.path === "/api/health" || /^\/(api\/webhooks|mail\/api|ext\/sms\/api)\//.test(req.path)) return next();
  const header = req.headers.authorization ?? "";
  if (header.startsWith("Bearer ")) return next();
  if (header.startsWith("Basic ") && Buffer.from(header.slice(6), "base64").toString() === STAND_AUTH) return next();
  res.set("WWW-Authenticate", 'Basic realm="MedBook test stand", charset="UTF-8"');
  res.status(401).send("Тестовый стенд закрыт. Нужны логин и пароль стенда.");
}
