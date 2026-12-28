// Адреса и порты всех сервисов. Это «карта» системы: кто где живёт.
//
// Локально (npm start) все сервисы на одном компьютере, поэтому адреса — http://localhost:ПОРТ.
// В Docker у каждого сервиса свой контейнер, и адрес другой: http://clinic:4020.
// Поэтому адрес можно переопределить переменной окружения: CLINIC_URL=http://clinic:4020.
import path from "node:path";
import { fileURLToPath } from "node:url";

export type ServiceName =
  | "gateway" | "broker" | "auth" | "clinic" | "cardio" | "notifications" | "payments" | "assistant" | "external";

// Порты 4000–4099: можно держать запущенными и монолит (3000), и эту версию одновременно
export const PORTS: Record<ServiceName, number> = {
  gateway: 4000,        // единая точка входа: сайт + /api
  auth: 4010,           // пользователи, вход, 2FA, MedID, токены, профиль
  clinic: 4020,         // целители и записи на приём
  cardio: 4030,         // Крыло сердечных недугов: ЭКГ, медкарты, журнал, дашборд
  notifications: 4040,  // колокольчик, письма, SMS, очередь задач, WebSocket
  payments: 4050,       // оплата приёма
  assistant: 4060,      // ИИ-помощник
  external: 4080,       // «чужие» сервисы-заглушки: почта MedMail и SMS-шлюз
  broker: 4090,         // брокер событий (простая замена Kafka)
};
export const PAYDEMO_PORT = 4001;   // платёжный провайдер PayDemo — тоже «чужой», в процессе external
export const RUNNER_PORT = 4099;    // пульт управления npm start: остановить / запустить сервис

// Версии сервисов. В микросервисах каждый сервис выкатывают отдельно, поэтому версии разные.
// Их видно на /health каждого сервиса и на странице http://localhost:4000/services
export const VERSIONS: Record<ServiceName, string> = {
  gateway: "2.0.0", broker: "1.0.3", auth: "2.1.0", clinic: "1.4.2", cardio: "3.0.1",
  notifications: "1.2.0", payments: "1.1.5", assistant: "0.9.0", external: "1.0.0",
};

export const urlOf = (name: ServiceName) =>
  process.env[`${name.toUpperCase()}_URL`] || `http://localhost:${PORTS[name]}`;

// Адрес сайта для людей: ссылки в письмах, возврат после MedID
export const PUBLIC_URL = process.env.PUBLIC_URL || `http://localhost:${PORTS.gateway}`;
// Адрес PayDemo для браузера (форма карты в iframe) и для сервера payments
export const PAYDEMO_PUBLIC_URL = process.env.PAYDEMO_PUBLIC_URL || `http://localhost:${PAYDEMO_PORT}`;
export const PAYDEMO_URL = process.env.PAYDEMO_URL || PAYDEMO_PUBLIC_URL;
export const PAY_API_KEY = process.env.PAY_API_KEY || "pay-test-key";
export const PAY_WEBHOOK_SECRET = process.env.PAY_WEBHOOK_SECRET || "whsec-medbook-test";
export const SMS_API_KEY = process.env.SMS_API_KEY || "sms-test-key";

// Режим с багами: BUGS=1 npm start (или npm run start:bugs). Список — в ../СПОЙЛЕРЫ/баги-микросервисы.md
export const BUGS = process.env.BUGS === "1";
export const ENV_NAME = process.env.ENV_NAME || "local";
export const SHARED_STAND = process.env.SHARED_STAND === "1";
// Тестовое API (/api/test/*, /internal/test/*). На настоящем проде его нет
export const TEST_API = process.env.ENABLE_TEST_API !== "0";

// Папки проекта
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, "..");
export const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, "data");
export const LOGS_DIR = process.env.LOGS_DIR || path.join(ROOT, "logs");
