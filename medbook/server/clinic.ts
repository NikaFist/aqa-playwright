// Общее для кардио-модуля: кому что можно, журнал действий, уведомления
import type { Request, Response, NextFunction } from "express";
import { db, type User } from "./db.js";
import { now } from "./dates.js";
import { push } from "./realtime.js";

// Сердцевед = целитель, у которого в каталоге специальность «Сердцевед»
export function isCardiologist(u: User) {
  if (u.role !== "doctor") return false;
  return !!db.prepare("SELECT id FROM doctors WHERE user_id = ? AND specialty = 'Сердцевед'").get(u.id);
}

// Сотрудник Крыла сердечных недугов: видит все исследования и медкарты
export const isEcgStaff = (u: User) => ["nurse", "head", "admin"].includes(u.role) || isCardiologist(u);

// Пускает в модуль ЭКГ сотрудников отделения и пациентов (пациент дальше видит только своё)
export function requireEcgAccess(req: Request, res: Response, next: NextFunction) {
  const u = req.user!;
  if (u.role === "patient" || isEcgStaff(u)) return next();
  res.status(403).json({ error: "Модуль ЭКГ доступен только сотрудникам Крыла сердечных недугов" });
}

export function requireStaff(req: Request, res: Response, next: NextFunction) {
  if (isEcgStaff(req.user!)) return next();
  res.status(403).json({ error: "Недостаточно прав" });
}

export function audit(userId: number | null, action: string, entity: string, entityId: number | null, details = "") {
  db.prepare("INSERT INTO audit (user_id, action, entity, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(userId, action, entity, entityId, details, now());
}

export function notify(userId: number | null | undefined, text: string, link: string) {
  if (!userId) return;
  db.prepare("INSERT INTO notifications (user_id, text, link, created_at) VALUES (?, ?, ?, ?)").run(userId, text, link, now());
  push(userId, { type: "notification", text, link }); // сразу в браузер по WebSocket
}

// Номер медкарты и номер исследования
export const mrn = (id: number) => `MK-${String(id).padStart(6, "0")}`;
export const studyNumber = (id: number, created: string) => `ECG-${created.slice(0, 4)}-${String(id).padStart(5, "0")}`;

// Срок описания по срочности, в часах
export const SLA_HOURS = { cito: 1, urgent: 4, routine: 48 } as const;

// Общая разбивка на страницы для списков: ?page=1&size=20
export function paging(q: Request["query"], defSize = 20) {
  const page = Number(q.page ?? 1), size = Number(q.size ?? defSize);
  if (!Number.isInteger(page) || page < 1) return { error: "page — целое число от 1" } as const;
  if (!Number.isInteger(size) || size < 1 || size > 100) return { error: "size — целое число от 1 до 100" } as const;
  return { page, size, offset: (page - 1) * size } as const;
}

// Настройки, которые тесты могут менять через POST /api/test/settings
export const settings = {
  aiDelayMs: Number(process.env.AI_DELAY_MS ?? 3000), // сколько «думает» ИИ после загрузки ЭКГ
};

// Справочники заключения
export const RHYTHMS: Record<string, string> = {
  sinus: "Синусовый ритм", af: "Фибрилляция предсердий", flutter: "Трепетание предсердий",
  tachy: "Синусовая тахикардия", brady: "Синусовая брадикардия", other: "Другой ритм",
};
export const CONCLUSION_FINDINGS: Record<string, string> = {
  NONE: "Дополнительных находок нет", PVC: "Желудочковые экстрасистолы", PAC: "Наджелудочковые экстрасистолы",
  AVB1: "АВ-блокада I степени", RBBB: "Блокада правой ножки пучка Гиса", ISCH: "Признаки ишемии",
};
export const PRIORITY_NAMES = { cito: "Cito (1 ч)", urgent: "Срочно (4 ч)", routine: "Планово (48 ч)" } as const;
export const STUDY_STATUS_NAMES = {
  new: "Новое", in_progress: "В работе", review: "На проверке", signed: "Подписано", cancelled: "Отменено",
} as const;
