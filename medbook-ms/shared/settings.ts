// Настройки, которые тесты меняют на лету, и переключатели фич (feature flags).
//
// В монолите это был один объект в одном процессе. В микросервисах у каждого сервиса своя копия,
// поэтому gateway рассылает изменения всем: POST /api/test/settings → POST /internal/test/settings
// в каждый сервис (каждый берёт то, что касается его).
import { ENV_NAME, SHARED_STAND } from "./config.ts";
export { ENV_NAME, SHARED_STAND };

export const FLAG_NAMES = ["onlinePayments", "smsNotifications"] as const;
export type FlagName = typeof FLAG_NAMES[number];
export const FLAG_INFO: Record<FlagName, string> = {
  onlinePayments: "Оплата приёма картой онлайн (PayDemo)",
  smsNotifications: "SMS-подтверждение записи к целителю",
};

// FEATURES="onlinePayments=false,smsNotifications=false" — выключить фичи при запуске
function parseFlags(): Record<FlagName, boolean> {
  const f = { onlinePayments: true, smsNotifications: true };
  for (const part of (process.env.FEATURES ?? "").split(",").filter(Boolean)) {
    const [name, value] = part.split("=").map(s => s.trim());
    if ((FLAG_NAMES as readonly string[]).includes(name)) f[name as FlagName] = value !== "false";
  }
  return f;
}
export const flags = parseFlags();
export const resetFlags = () => Object.assign(flags, parseFlags());

const defaults = () => ({
  aiDelayMs: Number(process.env.AI_DELAY_MS ?? 3000),        // сколько «думает» ИИ после загрузки ЭКГ (cardio)
  queueDelayMs: Number(process.env.QUEUE_DELAY_MS ?? 2000),  // через сколько воркер возьмёт письмо/SMS (notifications)
  httpTimeoutMs: 3000,                                       // сколько ждать ответа внешнего сервиса
});
export const settings = defaults();
export const resetSettings = () => Object.assign(settings, defaults());
export const SETTING_NAMES = ["aiDelayMs", "queueDelayMs", "httpTimeoutMs"] as const;
