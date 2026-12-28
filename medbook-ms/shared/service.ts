// Заготовка сервиса: то, что одинаково у всех сервисов.
// - X-Request-Id: берём из запроса (его ставит gateway) или придумываем; кладём в ответ и в логи;
// - лог каждого запроса: метод, адрес, код ответа, время;
// - GET /health — «жив ли сервис»: версия, порт, сколько работает, подключён ли к брокеру;
// - GET /docs — свой Swagger у каждого сервиса (файл contracts/openapi/<сервис>.yaml);
// - GET /internal/logs?requestId=… — логи этого сервиса по номеру запроса;
// - POST /internal/test/settings и /internal/test/flags — сюда gateway рассылает тестовые настройки.
import express from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import swaggerUi from "swagger-ui-express";
import YAML from "yaml";
import { PORTS, VERSIONS, BUGS, ROOT, TEST_API, DATA_DIR, type ServiceName } from "./config.ts";
import { context, initLog, log, findLogs } from "./log.ts";
import { consumers, outboxPending, brokerMode } from "./broker.ts";
import { flags, FLAG_NAMES, settings, SETTING_NAMES } from "./settings.ts";

// Эти адреса не пишем в лог: их дёргают постоянно (проверка здоровья, опрос брокера), они забили бы весь лог
const QUIET = ["/health", "/api/health", "/internal/logs", "/docs", "/poll", "/commit", "/api/test/services"];
const ID_RE = /^[A-Za-z0-9._-]{1,64}$/;
export const newRequestId = () => crypto.randomBytes(4).toString("hex");

export function createService(name: ServiceName, opts: { health?: () => Record<string, unknown>; dbFile?: string } = {}) {
  process.env.SERVICE_NAME = name;
  initLog(name);
  const started = Date.now();
  const port = Number(process.env.PORT || PORTS[name]);
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", true);

  // 1. Номер запроса. Дальше любой log() и любой вызов другого сервиса знают его сами
  app.use((req, res, next) => {
    const incoming = req.get("X-Request-Id");
    const requestId = incoming && ID_RE.test(incoming) ? incoming : newRequestId();
    res.setHeader("X-Request-Id", requestId);
    context.run({ requestId }, next);
  });

  // 2. Лог запроса, когда ответ ушёл
  app.use((req, res, next) => {
    const t = Date.now();
    res.on("finish", () => {
      if (QUIET.some(q => req.path === q || req.path.startsWith(q + "/"))) return;
      const caller = req.get("X-Caller") ? ` (вызвал ${req.get("X-Caller")})` : "";
      const via = res.locals.upstream ? `${res.locals.upstream} → ` : "";
      const user = res.locals.userId ? ` user=${res.locals.userId}` : "";
      log(`${req.method} ${req.originalUrl} → ${via}${res.statusCode} (${Date.now() - t} мс)${user}${caller}`, res.statusCode >= 500 ? "error" : "info");
    });
    next();
  });

  app.get("/health", (_req, res) => res.json({
    status: "ok", service: name, version: VERSIONS[name], port, uptimeSec: Math.round((Date.now() - started) / 1000),
    bugs: BUGS, db: opts.dbFile ? path.relative(path.dirname(DATA_DIR), opts.dbFile) : null,
    broker: { mode: brokerMode, outboxPending: opts.dbFile ? outboxPending() : 0, consumers },
    ...opts.health?.(),
  }));

  app.get("/internal/logs", (req, res) => res.json(findLogs(req.query.requestId as string | undefined).slice(-500)));

  if (TEST_API) {
    app.post("/internal/test/settings", express.json(), (req, res) => {
      for (const k of SETTING_NAMES) if (Number.isInteger(req.body?.[k])) settings[k] = req.body[k];
      res.json(settings);
    });
    app.post("/internal/test/flags", express.json(), (req, res) => {
      for (const k of FLAG_NAMES) if (typeof req.body?.[k] === "boolean") flags[k] = req.body[k];
      res.json(flags);
    });
  }

  // Swagger сервиса: http://localhost:<порт>/docs
  const specFile = path.join(ROOT, "contracts", "openapi", `${name}.yaml`);
  if (fs.existsSync(specFile)) {
    const spec = YAML.parse(fs.readFileSync(specFile, "utf-8"));
    app.use("/docs", swaggerUi.serveFiles(spec), swaggerUi.setup(spec, { customSiteTitle: `MedBook · ${name}` }));
  }

  function start() {
    app.use((_req, res) => res.status(404).json({ error: "Нет такого адреса API" }));
    app.use((err: Error & { type?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      if (err.type === "entity.parse.failed") return res.status(400).json({ error: "Тело запроса — не JSON" });
      log(`ошибка: ${err.stack ?? err.message}`, "error");
      res.status(500).json({ error: "Внутренняя ошибка сервера" });
    });
    const server = app.listen(port, (err?: Error) => {
      if (err) {
        log(`не удалось занять порт ${port}: ${err.message}. Скорее всего, он уже занят`, "error");
        process.exit(1);
      }
      log(`${name} ${VERSIONS[name]} слушает порт ${port} · Swagger: http://localhost:${port}/docs${BUGS ? " · ⚠️ режим с багами" : ""}`);
    });
    return server;
  }

  return { app, start, port };
}
