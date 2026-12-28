// Gateway раз в 2 секунды спрашивает /health у каждого сервиса и помнит ответ.
// Отсюда берут данные страница http://localhost:4000/services и GET /api/test/services.
import { PORTS, VERSIONS, urlOf, PAYDEMO_PORT, type ServiceName } from "../../shared/config.ts";

export const BACKENDS: ServiceName[] = ["auth", "clinic", "cardio", "notifications", "payments", "assistant", "broker", "external"];

export const DESCRIPTIONS: Record<ServiceName, string> = {
  gateway: "Единая точка входа: сайт, /api, проверка токена, X-Request-Id",
  auth: "Пользователи, вход, 2FA, MedID, токены, профиль, админка пользователей",
  clinic: "Целители и записи на приём",
  cardio: "Крыло сердечных недугов: ЭКГ, медкарты, аппараты, журнал, дашборд",
  notifications: "Колокольчик, письма, SMS, очередь задач, WebSocket",
  payments: "Оплата приёма (провайдер PayDemo)",
  assistant: "ИИ-помощник",
  broker: "Брокер событий (замена Kafka)",
  external: `«Чужие» заглушки: почта MedMail, SMS-шлюз, PayDemo (:${PAYDEMO_PORT})`,
};

export type Status = {
  name: ServiceName; port: number; description: string; up: boolean; version: string | null;
  uptimeSec: number | null; checkedAt: string; error: string | null; health: Record<string, unknown> | null;
};

const statuses = new Map<ServiceName, Status>();
let everyoneWasUp = false;

async function check(name: ServiceName): Promise<Status> {
  const base = { name, port: PORTS[name], description: DESCRIPTIONS[name], checkedAt: new Date().toISOString() };
  try {
    const res = await fetch(`${urlOf(name)}/health`, { signal: AbortSignal.timeout(1500) });
    const h = await res.json() as Record<string, unknown>;
    return { ...base, up: res.ok, version: String(h.version ?? ""), uptimeSec: Number(h.uptimeSec ?? 0), error: null, health: h };
  } catch (e) {
    return { ...base, up: false, version: null, uptimeSec: null, error: (e as Error).name === "TimeoutError" ? "не отвечает (таймаут)" : "нет связи", health: null };
  }
}

export async function refreshStatuses() {
  const list = await Promise.all(BACKENDS.map(check));
  for (const s of list) statuses.set(s.name, s);
  if (list.every(s => s.up)) everyoneWasUp = true;
  return list;
}

export function startStatusPoller() {
  void refreshStatuses();
  setInterval(() => void refreshStatuses(), 2000).unref();
}

export const allStatuses = (selfUptime: number): Status[] => [
  { name: "gateway", port: PORTS.gateway, description: DESCRIPTIONS.gateway, up: true, version: VERSIONS.gateway, uptimeSec: selfUptime,
    checkedAt: new Date().toISOString(), error: null, health: null },
  ...BACKENDS.map(n => statuses.get(n) ?? { name: n, port: PORTS[n], description: DESCRIPTIONS[n], up: false, version: null, uptimeSec: null, checkedAt: "", error: "ещё не проверяли", health: null }),
];

// Система «поднялась», когда все сервисы хоть раз ответили (пока нет — /api/health отвечает 503)
export const systemStarted = () => everyoneWasUp;
