// Сервис gateway (порт 4000) — ЕДИНАЯ ТОЧКА ВХОДА. Браузер и автотесты ходят только сюда.
//
// Что делает gateway:
//   1. Ставит каждому запросу номер X-Request-Id (или берёт тот, что прислал клиент).
//   2. Для закрытых адресов проверяет токен — без входа запрос дальше не пойдёт (401).
//   3. По таблице маршрутов (routes.ts) пересылает запрос нужному сервису (proxy.ts).
//   4. Сервис упал → отвечает понятной ошибкой 503 «Сервис clinic сейчас недоступен».
//   5. Отдаёт собранный фронтенд (папка dist/client) — тот же сайт, что у монолита.
//   6. Тестовое API, которое касается всех сервисов сразу: сброс, настройки, статусы, логи.
import express from "express";
import fs from "node:fs";
import path from "node:path";
import swaggerUi from "swagger-ui-express";
import YAML from "yaml";
import { createService } from "../../shared/service.ts";
import { log, findLogs, currentRequestId, type LogEntry } from "../../shared/log.ts";
import { verifyToken, readToken } from "../../shared/auth.ts";
import { ROOT, TEST_API, BUGS, RUNNER_PORT, SHARED_STAND, urlOf, type ServiceName } from "../../shared/config.ts";
import { flags, FLAG_NAMES, settings, SETTING_NAMES, resetFlags, resetSettings, ENV_NAME } from "../../shared/settings.ts";
import { findRoute } from "./routes.ts";
import { proxy, proxyWebSocket } from "./proxy.ts";
import { startStatusPoller, allStatuses, systemStarted, refreshStatuses, BACKENDS } from "./status.ts";
import { servicesPage } from "./services-page.ts";
import { standAuth, STAND_AUTH } from "./stand-auth.ts";
import { startColleagues } from "./colleagues.ts";

const started = Date.now();
const { app, start, port } = createService("gateway");
const RUNNER_URL = process.env.RUNNER_URL || `http://localhost:${RUNNER_PORT}`;

app.use(standAuth); // закрытый стенд (HTTP Basic Auth): работает, только если задан STAND_AUTH

// ---------- Собственные адреса gateway ----------
// Жив ли gateway. Пока не поднялись все сервисы — 503 (по нему Playwright ждёт запуска)
app.get("/api/health", (_req, res) => {
  const list = allStatuses(0).filter(s => s.name !== "gateway");
  const down = list.filter(s => !s.up).map(s => s.name);
  res.status(systemStarted() ? 200 : 503).json({
    status: !systemStarted() ? "starting" : down.length ? "degraded" : "ok", bugs: BUGS, testApi: TEST_API, down,
  });
});
// Окружение и фичи для фронтенда
app.get("/api/config", (_req, res) => res.json({ env: ENV_NAME, flags, sharedStand: SHARED_STAND }));
// Страница статусов
app.get("/services", (_req, res) => res.type("html").send(servicesPage));

// Разослать запрос нескольким сервисам (тестовое API)
async function callEach(names: ServiceName[], pathname: string, body: unknown = {}) {
  return Promise.all(names.map(async name => {
    try {
      const r = await fetch(`${urlOf(name)}${pathname}`, {
        method: "POST", headers: { "Content-Type": "application/json", "X-Request-Id": currentRequestId() ?? "" }, body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      return { name, ok: r.ok, status: r.status };
    } catch { return { name, ok: false, status: 0 }; }
  }));
}

if (TEST_API) {
  // Сброс тестовых данных во ВСЕХ сервисах. Порядок важен:
  // 1) брокер — чтобы старые события не прилетели в новые данные; 2) auth — хозяин пользователей;
  // 3) остальные — они берут свежую копию пользователей у auth
  app.post("/api/test/reset", async (_req, res) => {
    if (SHARED_STAND) return res.status(403).json({ error: "Общий стенд: сбрасывать базу нельзя. Создавайте свои данные" });
    const steps = [["broker"], ["auth"], ["clinic", "cardio", "notifications", "payments"]] as ServiceName[][];
    const failed: string[] = [];
    for (const group of steps) {
      const r = await callEach(group, group[0] === "broker" ? "/reset" : "/internal/test/reset");
      failed.push(...r.filter(x => !x.ok).map(x => x.name));
    }
    resetFlags(); resetSettings();
    if (failed.length) return res.status(503).json({ error: `Не сбросились сервисы: ${failed.join(", ")} (они запущены?)`, failed });
    res.status(204).end();
  });

  // { aiDelayMs, queueDelayMs, httpTimeoutMs } → всем сервисам
  app.post("/api/test/settings", express.json(), async (req, res) => {
    const b = req.body ?? {};
    const keys = SETTING_NAMES.filter(k => k in b);
    if (!keys.length) return res.status(400).json({ error: "Передайте aiDelayMs, queueDelayMs или httpTimeoutMs" });
    for (const k of keys) if (!Number.isInteger(b[k]) || b[k] < 0 || b[k] > 60_000) return res.status(400).json({ error: `${k} — целое число от 0 до 60000` });
    for (const k of keys) settings[k] = b[k];
    await callEach(BACKENDS, "/internal/test/settings", b);
    res.json(settings);
  });

  // { onlinePayments: false } → всем сервисам
  app.post("/api/test/flags", express.json(), async (req, res) => {
    for (const [k, v] of Object.entries(req.body ?? {})) {
      if (!(FLAG_NAMES as readonly string[]).includes(k) || typeof v !== "boolean") return res.status(400).json({ error: `Фичи: ${FLAG_NAMES.join(", ")}; значения true/false` });
      flags[k as keyof typeof flags] = v;
    }
    await callEach(BACKENDS, "/internal/test/flags", flags);
    res.json(flags);
  });

  // Статусы всех сервисов (то же, что на странице /services)
  app.get("/api/test/services", async (_req, res) => {
    const runner = await fetch(`${RUNNER_URL}/status`, { signal: AbortSignal.timeout(500) }).then(r => r.ok).catch(() => false);
    res.json({ runner, services: allStatuses(Math.round((Date.now() - started) / 1000)) });
  });

  // Остановить / запустить сервис — просим пульт npm start (scripts/run.ts)
  app.post("/api/test/services/:name/:action", async (req, res) => {
    const { name, action } = req.params;
    if (!BACKENDS.includes(name as ServiceName)) return res.status(404).json({ error: `Нет такого сервиса. Есть: ${BACKENDS.join(", ")}` });
    if (!["stop", "start"].includes(action)) return res.status(400).json({ error: "action: stop или start" });
    try {
      const r = await fetch(`${RUNNER_URL}/${action}/${name}`, { method: "POST", signal: AbortSignal.timeout(20_000) });
      const data = await r.json();
      await refreshStatuses();
      log(`сервис ${name}: ${action === "stop" ? "остановлен" : "запущен"} по тестовому API`);
      res.status(r.status).json(data);
    } catch {
      res.status(501).json({ error: "Пульт npm start не отвечает. В Docker останавливайте так: docker compose stop " + name });
    }
  });

  // Логи по X-Request-Id из всех сервисов сразу (как поиск в Kibana)
  app.get("/api/test/logs", async (req, res) => {
    const requestId = String(req.query.requestId ?? "");
    if (!requestId) return res.status(400).json({ error: "Передайте ?requestId=…" });
    const parts = await Promise.all(BACKENDS.map(async name => {
      try {
        const r = await fetch(`${urlOf(name)}/internal/logs?requestId=${encodeURIComponent(requestId)}`, { signal: AbortSignal.timeout(1500) });
        return await r.json() as LogEntry[];
      } catch { return [] as LogEntry[]; }
    }));
    const logs = [...findLogs(requestId), ...parts.flat()].sort((a, b) => a.at.localeCompare(b.at));
    res.json({ requestId, services: [...new Set(logs.map(l => l.service))], logs });
  });

  // «Перемотать» читателя брокера: он получит последние count сообщений топика ещё раз (повторная доставка)
  app.post("/api/test/broker/rewind", express.json(), async (req, res) => {
    const { group, topic, count } = req.body ?? {};
    const r = await fetch(`${urlOf("broker")}/groups/${encodeURIComponent(String(group ?? ""))}/rewind`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ topic, count }),
    }).catch(() => null);
    if (!r) return res.status(503).json({ error: "Брокер недоступен", service: "broker" });
    res.status(r.status).json(await r.json());
  });
}

// ---------- Swagger: http://localhost:4000/api/docs — все сервисы, переключатель вверху ----------
const SPECS = ["gateway", "auth", "clinic", "cardio", "notifications", "payments", "assistant", "broker", "external"];
const specDir = path.join(ROOT, "contracts", "openapi");
app.get("/api/docs/specs/:name.json", (req, res) => {
  const file = path.join(specDir, `${req.params.name}.yaml`);
  if (!SPECS.includes(req.params.name) || !fs.existsSync(file)) return res.status(404).json({ error: "Нет такого описания" });
  res.json(YAML.parse(fs.readFileSync(file, "utf-8")));
});
const uiOptions = {
  explorer: true, customSiteTitle: "MedBook API",
  swaggerOptions: { urls: SPECS.map(n => ({ url: `/api/docs/specs/${n}.json`, name: n === "gateway" ? "gateway (всё API)" : `сервис ${n}` })) },
};
app.use("/api/docs", swaggerUi.serveFiles(undefined, uiOptions), swaggerUi.setup(undefined, uiOptions));

// ---------- Пересылка в сервисы ----------
app.use((req, res, next) => {
  const found = findRoute(req.path);
  if (!found) return next();
  const requestId = String(res.getHeader("X-Request-Id"));
  let userId: number | undefined;
  const v = verifyToken(readToken(req));
  if ("error" in v) {
    // Закрытый адрес, а токена нет или он плохой — дальше не пускаем
    if (found.route.auth) { log(`${req.method} ${req.originalUrl} → 401 на gateway (${v.error})`); return res.status(401).json({ error: v.error }); }
  } else userId = v.userId;
  const prefix = found.route.rewrite === "" && typeof found.route.match === "string" ? found.route.match : undefined;
  proxy(req, res, found.route.service, found.targetPath(req.originalUrl), requestId, userId, prefix);
});

app.use("/api", (_req, res) => res.status(404).json({ error: "Нет такого адреса API" }));
app.use("/internal", (_req, res) => res.status(404).json({ error: "Внутренние адреса снаружи недоступны" }));

// ---------- Собранный фронтенд (npm run build → dist/client) ----------
const CLIENT = path.join(ROOT, "dist", "client");
if (fs.existsSync(CLIENT)) {
  app.use(express.static(CLIENT));
  app.get("/{*any}", (_req, res) => res.sendFile(path.join(CLIENT, "index.html")));
} else {
  log("Фронтенд не собран: нет папки dist/client. Выполните npm run build", "warn");
}

const server = start();
server.on("upgrade", proxyWebSocket);  // WebSocket /api/ws → notifications
startStatusPoller();
log(`MedBook (микросервисы): http://localhost:${port} · статус сервисов: http://localhost:${port}/services`);
if (STAND_AUTH) log(`🔒 Закрытый стенд (Basic Auth): логин и пароль — ${STAND_AUTH}`);
if (SHARED_STAND) startColleagues(port);
