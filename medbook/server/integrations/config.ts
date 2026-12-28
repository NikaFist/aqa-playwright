// Настройки интеграций, окружение и переключатели фич (feature flags).
//
// Окружение (ENV_NAME): local, dev, stage, prod. На реальных проектах у каждого стенда свои адреса,
// свои ключи внешних сервисов и свои включённые фичи. Название показывается плашкой в шапке
// (кроме prod) — чтобы тестировщик видел, на каком стенде он находится.
//
// Feature flags — «выключатели» новых функций без выкладки нового кода.
// Включены по умолчанию; выключить: FEATURES="onlinePayments=false,smsNotifications=false"
// В тестах (только тестовое API): POST /api/test/flags { "onlinePayments": false }
export const ENV_NAME = process.env.ENV_NAME || "local";
export const PORT = Number(process.env.PORT || 3000);

export const FLAG_NAMES = ["onlinePayments", "smsNotifications"] as const;
export type FlagName = typeof FLAG_NAMES[number];
export const FLAG_INFO: Record<FlagName, string> = {
  onlinePayments: "Оплата приёма картой онлайн (PayDemo)",
  smsNotifications: "SMS-подтверждение записи к целителю",
};

function parseFlags(): Record<FlagName, boolean> {
  const flags = { onlinePayments: true, smsNotifications: true };
  for (const part of (process.env.FEATURES ?? "").split(",").filter(Boolean)) {
    const [name, value] = part.split("=").map(s => s.trim());
    if ((FLAG_NAMES as readonly string[]).includes(name)) flags[name as FlagName] = value !== "false";
  }
  return flags;
}
export const flags = parseFlags();
export const resetFlags = () => Object.assign(flags, parseFlags());

// Общий стенд: базу сбрасывать нельзя, а «коллеги» сами создают данные (server/integrations/colleagues.ts)
export const SHARED_STAND = process.env.SHARED_STAND === "1";

// Адреса внешних сервисов. В учебном MedBook они живут в том же процессе, но MedBook ходит к ним
// по HTTP, как к чужим серверам. На проекте здесь были бы адреса настоящих провайдеров
export const MAIL_URL = process.env.MAIL_URL || `http://localhost:${PORT}/mail`;
export const SMS_URL = process.env.SMS_URL || `http://localhost:${PORT}/ext/sms`;
export const SMS_API_KEY = process.env.SMS_API_KEY || "sms-test-key";
export const PAY_PORT = Number(process.env.PAY_PORT || PORT + 1);
export const PAY_URL = process.env.PAY_URL || `http://localhost:${PAY_PORT}`; // адрес провайдера для браузера и сервера
export const PAY_API_KEY = process.env.PAY_API_KEY || "pay-test-key";
export const PAY_WEBHOOK_SECRET = process.env.PAY_WEBHOOK_SECRET || "whsec-medbook-test";
export const APP_URL = process.env.APP_URL || `http://localhost:${PORT}`; // адрес MedBook для ссылок в письмах и вебхуков

// Настройки, которые тесты меняют через POST /api/test/settings
export const integrationSettings = {
  queueDelayMs: Number(process.env.QUEUE_DELAY_MS ?? 2000), // через сколько воркер возьмёт новую задачу
  httpTimeoutMs: 3000,                                       // сколько MedBook ждёт ответа внешнего сервиса
};
export const resetIntegrationSettings = () => {
  integrationSettings.queueDelayMs = Number(process.env.QUEUE_DELAY_MS ?? 2000);
  integrationSettings.httpTimeoutMs = 3000;
};
