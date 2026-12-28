// Генератор OpenAPI-описаний сервисов: contracts/openapi/<сервис>.yaml.
// Берёт описание API монолита (../medbook/server/openapi.yaml), раскладывает адреса по сервисам
// и добавляет адреса, которые есть только в микросервисах (/health, /internal/…, тестовое API gateway).
// Запуск (нужно только после изменения API): npm run contracts
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { ROOT, PORTS, VERSIONS, type ServiceName } from "../shared/config.ts";

const mono = YAML.parse(fs.readFileSync(path.join(ROOT, "..", "medbook", "server", "openapi.yaml"), "utf-8"));
const out = path.join(ROOT, "contracts", "openapi");
fs.mkdirSync(out, { recursive: true });

// Какому сервису принадлежит адрес монолита
function owner(p: string): ServiceName | null {
  if (/^\/api\/appointments\/\{id\}\/(pay|payment)$/.test(p) || p.startsWith("/api/webhooks")) return "payments";
  if (p.startsWith("/api/auth") || p.startsWith("/api/profile") || p.startsWith("/api/admin/users") || p === "/api/test/login-as") return "auth";
  if (p.startsWith("/api/doctors") || p.startsWith("/api/appointments")) return "clinic";
  if (/^\/api\/(studies|patients|devices|audit|dashboard)/.test(p) || p.startsWith("/api/test/studies")) return "cardio";
  if (p.startsWith("/api/notifications") || p.startsWith("/api/admin/integrations") || p.startsWith("/api/test/jobs")) return "notifications";
  if (p.startsWith("/api/assistant")) return "assistant";
  return null; // /api/health, /api/config, /api/test/reset, settings, flags, kafka — у gateway
}

const ok = { description: "OK" };
const health = { get: { tags: ["служебное"], summary: "Жив ли сервис: версия, порт, время работы, брокер", responses: { 200: ok } } };
const logs = { get: { tags: ["служебное"], summary: "Логи этого сервиса по X-Request-Id", parameters: [{ name: "requestId", in: "query", schema: { type: "string" } }], responses: { 200: ok } } };
const internalTest = {
  "/internal/test/settings": { post: { tags: ["тестовое API"], summary: "Тестовые настройки (рассылает gateway)", responses: { 200: ok } } },
  "/internal/test/flags": { post: { tags: ["тестовое API"], summary: "Фичи (рассылает gateway)", responses: { 200: ok } } },
};
const reset = { "/internal/test/reset": { post: { tags: ["тестовое API"], summary: "Сбросить тестовые данные сервиса (вызывает gateway при /api/test/reset)", responses: { 204: ok } } } };

const extra: Partial<Record<ServiceName, Record<string, unknown>>> = {
  auth: {
    "/internal/users": { get: { tags: ["внутреннее"], summary: "Все пользователи (копия для других сервисов). Формат — UserData из contracts/events/user-event.schema.json", responses: { 200: ok } } },
    "/internal/users/{id}": { get: { tags: ["внутреннее"], summary: "Один пользователь (если его ещё нет в копии)", parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }], responses: { 200: ok, 404: ok } } },
    ...reset,
  },
  clinic: {
    "/internal/appointments/{id}": { get: { tags: ["внутреннее"], summary: "Запись к целителю для payments: чья, статус, целитель и цена", parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }], responses: { 200: ok, 404: ok } } },
    "/internal/appointments": { get: { tags: ["внутреннее"], summary: "Записи пациента для медкарты в cardio", parameters: [{ name: "userId", in: "query", required: true, schema: { type: "integer" } }], responses: { 200: ok } } },
    ...reset,
  },
  cardio: reset, notifications: reset, payments: reset,
  broker: {
    "/publish": { post: { tags: ["брокер"], summary: "Положить сообщение в топик", requestBody: { content: { "application/json": { example: { topic: "medbook.appointments", key: "12", value: "{…конверт события…}", source: "clinic" } } } }, responses: { 201: ok } } },
    "/poll": { get: { tags: ["брокер"], summary: "Новые сообщения для группы (ждёт до wait мс)", parameters: ["group", "topics", "wait", "max", "reset"].map(n => ({ name: n, in: "query", schema: { type: "string" } })), responses: { 200: ok } } },
    "/commit": { post: { tags: ["брокер"], summary: "Группа обработала сообщения до offset", responses: { 204: ok } } },
    "/groups": { get: { tags: ["брокер"], summary: "Читатели (consumer groups): до какого номера дочитали, отставание (lag)", responses: { 200: ok } } },
    "/groups/{group}/rewind": { post: { tags: ["тестовое API"], summary: "Перемотать группу назад на count сообщений топика", parameters: [{ name: "group", in: "path", required: true, schema: { type: "string" } }], requestBody: { content: { "application/json": { example: { topic: "medbook.appointments", count: 1 } } } }, responses: { 200: ok } } },
    "/test/messages": { get: { tags: ["тестовое API"], summary: "Сообщения топика (через gateway: /api/test/kafka/messages)", parameters: [{ name: "topic", in: "query", schema: { type: "string" } }], responses: { 200: ok } } },
    "/test/publish-inbound": { post: { tags: ["тестовое API"], summary: "Сообщение «из алхимической алхимической лаборатории» в lab.results (через gateway: /api/test/kafka/publish)", responses: { 202: ok } } },
    "/reset": { post: { tags: ["тестовое API"], summary: "Очистить топики", responses: { 204: ok } } },
  },
  external: {
    "/mail/api/send": { post: { tags: ["MedMail"], summary: "Отправить письмо (так делает notifications)", responses: { 201: ok } } },
    "/mail/api/messages": { get: { tags: ["MedMail"], summary: "Письма, новые сверху", parameters: [{ name: "to", in: "query", schema: { type: "string" } }], responses: { 200: ok } }, delete: { tags: ["MedMail"], summary: "Очистить ящик", responses: { 204: ok } } },
    "/mail/api/messages/{id}": { get: { tags: ["MedMail"], summary: "Письмо целиком + ссылки", parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }], responses: { 200: ok } } },
    "/ext/sms/api/send": { post: { tags: ["SMS"], summary: "Отправить SMS (заголовок X-Api-Key)", responses: { 202: ok } } },
    "/ext/sms/api/messages": { get: { tags: ["SMS"], summary: "Журнал SMS", responses: { 200: ok } }, delete: { tags: ["SMS"], summary: "Очистить журнал", responses: { 204: ok } } },
    "/ext/sms/api/_mode": { post: { tags: ["SMS"], summary: "Характер шлюза: ok, error, down, slow, flaky", responses: { 200: ok } } },
  },
  gateway: {
    "/api/test/services": { get: { tags: ["микросервисы"], summary: "Статус всех сервисов (как страница /services)", responses: { 200: ok } } },
    "/api/test/services/{name}/{action}": { post: { tags: ["микросервисы"], summary: "Остановить (stop) или запустить (start) сервис. Работает при запуске через npm start", parameters: [{ name: "name", in: "path", required: true, schema: { type: "string", example: "notifications" } }, { name: "action", in: "path", required: true, schema: { type: "string", enum: ["stop", "start"] } }], responses: { 200: ok, 501: ok } } },
    "/api/test/logs": { get: { tags: ["микросервисы"], summary: "Логи всех сервисов по X-Request-Id", parameters: [{ name: "requestId", in: "query", required: true, schema: { type: "string" } }], responses: { 200: ok } } },
    "/api/test/broker/groups": { get: { tags: ["микросервисы"], summary: "Читатели брокера и их отставание (lag)", responses: { 200: ok } } },
    "/api/test/broker/rewind": { post: { tags: ["микросервисы"], summary: "Повторная доставка: перемотать группу назад", requestBody: { content: { "application/json": { example: { group: "notifications", topic: "medbook.appointments", count: 1 } } } }, responses: { 200: ok } } },
  },
};

const NAMES: ServiceName[] = ["gateway", "auth", "clinic", "cardio", "notifications", "payments", "assistant", "broker", "external"];
for (const name of NAMES) {
  const paths: Record<string, unknown> = {};
  for (const [p, v] of Object.entries(mono.paths as Record<string, unknown>)) {
    if (/agent|^\/api\/test\/doctors/.test(p)) continue; // ИИ-агент монолита (тема 27) в medbook-ms пока не перенесён
    if (name === "gateway" || owner(p) === name) paths[p] = v;
  }
  if (name !== "gateway") {
    paths["/health"] = health;
    paths["/internal/logs"] = logs;
    Object.assign(paths, internalTest);
  }
  Object.assign(paths, extra[name] ?? {});
  const spec = {
    openapi: mono.openapi,
    info: {
      title: name === "gateway" ? "MedBook API" : `MedBook · сервис ${name}`,
      version: VERSIONS[name],
      description: name === "gateway"
        ? "Всё API MedBook через единую точку входа (gateway, порт 4000). Адреса те же, что у монолита.\n\n" + mono.info.description
        : `Сервис ${name}, порт ${PORTS[name]}. Адреса /internal/* — только для других сервисов (gateway их наружу не пускает).\n\n` +
          "Как войти: получите токен через POST http://localhost:4000/api/auth/login и нажмите «Authorize».",
    },
    servers: [{ url: name === "gateway" ? "/" : `http://localhost:${PORTS[name]}` }],
    tags: mono.tags,
    components: mono.components,
    security: mono.security,
    paths,
  };
  fs.writeFileSync(path.join(out, `${name}.yaml`), `# Сгенерировано scripts/gen-contracts.ts — правьте генератор, а не этот файл\n${YAML.stringify(spec)}`);
  console.log(`contracts/openapi/${name}.yaml — адресов: ${Object.keys(paths).length}`);
}
