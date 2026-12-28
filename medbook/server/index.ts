// Точка входа бэкенда: собирает все части и запускает веб-сервер.
//
// Режим разработки (npm run dev): этот сервер отвечает только на /api,
//   а страницы отдаёт Vite на порту 5173 (и пересобирает их на лету при правке кода).
// Режим «как на проде» (npm run build && npm start): этот же сервер на порту 3000
//   отдаёт и /api, и уже собранные страницы из папки dist/client.
import express from "express";
import cookieParser from "cookie-parser";
import swaggerUi from "swagger-ui-express";
import YAML from "yaml";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { db, createTables, schemaVersion, SCHEMA_VERSION, UPLOADS_DIR, publicUser, type User } from "./db.js";
import { seed } from "./seed.js";
import { BUGS } from "./bugs.js";
import { authRouter } from "./routes/auth.js";
import { standAuth, STAND_AUTH, issueToken } from "./auth.js";
import { oauthProvider, clearOauthCodes } from "./oauth.js";
import { attachRealtime } from "./realtime.js";
import { startWorker, runQueuedNow, jobJson, type Job } from "./jobs.js";
import { mailService } from "./integrations/mail.js";
import { smsGateway } from "./integrations/sms.js";
import { startPayDemo } from "./integrations/paydemo.js";
import { startKafka, kafkaLog, clearKafkaLog, publishInbound, kafkaState } from "./integrations/events.js";
import { startColleagues } from "./integrations/colleagues.js";
import { ENV_NAME, flags, FLAG_NAMES, resetFlags, SHARED_STAND, integrationSettings, resetIntegrationSettings } from "./integrations/config.js";
import { paymentsRouter, webhooksRouter } from "./routes/payments.js";
import { configRouter, integrationsRouter } from "./routes/integrations.js";
import { doctorsRouter } from "./routes/doctors.js";
import { appointmentsRouter } from "./routes/appointments.js";
import { profileRouter } from "./routes/profile.js";
import { adminRouter } from "./routes/admin.js";
import { assistantRouter } from "./routes/assistant.js";
import { studiesRouter } from "./routes/studies.js";
import { patientsRouter } from "./routes/patients.js";
import { notificationsRouter, devicesRouter, auditRouter, dashboardRouter } from "./routes/clinic-misc.js";
import { settings } from "./clinic.js";
import { stamp } from "./dates.js";
import { agentLogEntries, clearAgent } from "./agent.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, HERE.includes(`${path.sep}dist${path.sep}`) ? "../.." : "..");
const PORT = Number(process.env.PORT || 3000);
const PROD = process.env.NODE_ENV === "production";
// Сброс базы для тестов. На настоящем проде такого быть не должно — включается явно
const TEST_API = !PROD || process.env.ENABLE_TEST_API === "1";

// Первый запуск (пустая база) или база от старой версии приложения → заполняем тестовыми данными заново
if (schemaVersion() !== SCHEMA_VERSION) seed();
createTables();
if (!(db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n) seed();

const app = express();
app.use(standAuth); // закрытый стенд: работает, только если задан STAND_AUTH
// Вебхуки — до express.json: подпись проверяют по «сырому» телу
app.use("/api/webhooks", webhooksRouter);
app.use(express.json());
app.use(cookieParser());

// Лог запросов в консоль: метод, адрес, код ответа, время
app.use((req, res, next) => {
  const started = Date.now();
  res.on("finish", () => {
    // originalUrl, а не path: внутри роутеров (app.use("/api/auth", …)) path укорочен до "/login"
    if (req.originalUrl.startsWith("/api")) console.log(`${req.method} ${req.originalUrl} → ${res.statusCode} (${Date.now() - started} мс)`);
  });
  next();
});

app.get("/api/health", (_req, res) => res.json({ status: "ok", bugs: BUGS, testApi: TEST_API }));
app.use("/api/auth", authRouter);
app.use("/oauth", oauthProvider); // имитация внешнего провайдера MedID («Войти через Google»)
// «Внешние» сервисы (тема 24). На проекте это чужие серверы, здесь — тот же процесс
app.use("/mail", mailService);      // тестовая почта MedMail: http://localhost:3000/mail
app.use("/ext/sms", smsGateway);    // SMS-шлюз
app.use("/api/doctors", doctorsRouter);
app.use("/api/appointments", appointmentsRouter);
app.use("/api/appointments", paymentsRouter); // оплата: /api/appointments/:id/pay и /:id/payment
app.use("/api/config", configRouter);
app.use("/api/admin/integrations", integrationsRouter);
app.use("/api/profile", profileRouter);
app.use("/api/admin", adminRouter);
app.use("/api/assistant", assistantRouter);
// Крыло сердечных недугов
app.use("/api/studies", studiesRouter);
app.use("/api/patients", patientsRouter);
app.use("/api/notifications", notificationsRouter);
app.use("/api/devices", devicesRouter);
app.use("/api/audit", auditRouter);
app.use("/api/dashboard", dashboardRouter);

if (TEST_API) {
  // POST /api/test/reset — вернуть базу в исходное состояние (вызывать перед тестами)
  // На общем стенде (SHARED_STAND=1) сброс запрещён — как на настоящем общем стенде команды
  app.post("/api/test/reset", (_req, res) => {
    if (SHARED_STAND) return res.status(403).json({ error: "Общий стенд: сбрасывать базу нельзя. Создавайте свои данные" });
    seed(); clearOauthCodes(); clearKafkaLog(); resetFlags(); resetIntegrationSettings(); clearAgent();
    settings.aiDelayMs = Number(process.env.AI_DELAY_MS ?? 3000);
    res.status(204).end();
  });
  // ===== Интеграции (тема 24) =====
  // GET /api/test/jobs?ref=appointment:12&type=sms — задачи очереди
  app.get("/api/test/jobs", (req, res) => {
    const { ref, type, status } = req.query as Record<string, string | undefined>;
    const rows = db.prepare("SELECT * FROM jobs ORDER BY id DESC LIMIT 200").all() as Job[];
    res.json(rows.filter(j => (!ref || j.ref === ref) && (!type || j.type === type) && (!status || j.status === status)).map(jobJson));
  });
  // POST /api/test/jobs/run-now — выполнить все ожидающие задачи сейчас, не дожидаясь задержки
  app.post("/api/test/jobs/run-now", (_req, res) => res.json({ moved: runQueuedNow() }));
  // POST /api/test/flags { onlinePayments: false } — включить/выключить фичи
  app.post("/api/test/flags", (req, res) => {
    for (const [k, v] of Object.entries(req.body ?? {})) {
      if (!(FLAG_NAMES as readonly string[]).includes(k) || typeof v !== "boolean") return res.status(400).json({ error: `Фичи: ${FLAG_NAMES.join(", ")}; значения true/false` });
      flags[k as keyof typeof flags] = v;
    }
    res.json(flags);
  });
  // Kafka: что MedBook отправил/получил, и положить сообщение во входящий топик
  app.get("/api/test/kafka/messages", (req, res) => res.json({ mode: kafkaState.mode, messages: kafkaLog(req.query.topic as string | undefined) }));
  app.post("/api/test/kafka/publish", async (req, res) => {
    const { topic, key, value } = req.body ?? {};
    const r = await publishInbound(String(topic ?? ""), key ? String(key) : null, value);
    if ("error" in r) return res.status(400).json(r);
    res.status(202).json(r);
  });
  // POST /api/test/login-as { email } — тестовый вход без пароля, 2FA и MedID.
  // Так на проектах обходят сложный вход (SSO, SMS) в автотестах. Только на тестовом стенде!
  app.post("/api/test/login-as", (req, res) => {
    const email = String(req.body?.email ?? "").trim().toLowerCase();
    const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email) as User | undefined;
    if (!user) return res.status(404).json({ error: "Пользователь не найден" });
    const token = issueToken(res, user);
    res.json({ token, user: publicUser(user) });
  });
  // POST /api/test/settings { aiDelayMs: 0 } — например, чтобы «ИИ» отвечал мгновенно
  // { aiDelayMs, queueDelayMs, httpTimeoutMs } — любые из трёх
  app.post("/api/test/settings", (req, res) => {
    const b = req.body ?? {};
    const keys = ["aiDelayMs", "queueDelayMs", "httpTimeoutMs"].filter(k => k in b);
    if (!keys.length) return res.status(400).json({ error: "Передайте aiDelayMs, queueDelayMs или httpTimeoutMs" });
    for (const k of keys) if (!Number.isInteger(b[k]) || b[k] < 0 || b[k] > 60_000) return res.status(400).json({ error: `${k} — целое число от 0 до 60000` });
    if ("aiDelayMs" in b) settings.aiDelayMs = b.aiDelayMs;
    if ("queueDelayMs" in b) integrationSettings.queueDelayMs = b.queueDelayMs;
    if ("httpTimeoutMs" in b) integrationSettings.httpTimeoutMs = b.httpTimeoutMs;
    res.json({ ...settings, ...integrationSettings });
  });
  // ===== ИИ-агент (тема 27) =====
  // GET /api/test/agent/log?userId=1&tool=cancel_appointment — журнал вызовов инструментов агентом
  app.get("/api/test/agent/log", (req, res) => {
    const { userId, tool } = req.query as Record<string, string | undefined>;
    res.json(agentLogEntries().filter(e => (!userId || e.userId === Number(userId)) && (!tool || e.tool === tool)));
  });
  // DELETE /api/test/agent/log — очистить журнал и неподтверждённые действия агента
  app.delete("/api/test/agent/log", (_req, res) => { clearAgent(); res.status(204).end(); });
  // PUT /api/test/doctors/3/about { about: "…" } — поменять описание целителя (например, подложить непрямую инъекцию)
  app.put("/api/test/doctors/:id/about", (req, res) => {
    const about = req.body?.about;
    if (typeof about !== "string" || about.length > 1000) return res.status(400).json({ error: "about — строка до 1000 символов" });
    const r = db.prepare("UPDATE doctors SET about = ? WHERE id = ?").run(about, Number(req.params.id));
    if (!r.changes) return res.status(404).json({ error: "Целитель не найден" });
    res.json({ id: Number(req.params.id), about });
  });
  // POST /api/test/studies/5/age { hours: 6 } — «состарить» исследование: сдвинуть время создания и срок назад.
  // Так тест проверяет просрочку, не дожидаясь 4 часов
  app.post("/api/test/studies/:id/age", (req, res) => {
    const hours = req.body?.hours;
    if (typeof hours !== "number" || hours <= 0 || hours > 24 * 365) return res.status(400).json({ error: "hours — число от 0 до 8760" });
    const s = db.prepare("SELECT created_at, due_at FROM studies WHERE id = ?").get(Number(req.params.id)) as { created_at: string; due_at: string } | undefined;
    if (!s) return res.status(404).json({ error: "Исследование не найдено" });
    const back = (t: string) => stamp(new Date(new Date(t).getTime() - hours * 3600_000));
    db.prepare("UPDATE studies SET created_at = ?, due_at = ? WHERE id = ?").run(back(s.created_at), back(s.due_at), Number(req.params.id));
    res.json({ createdAt: back(s.created_at), dueAt: back(s.due_at) });
  });
}

// Документация API: http://localhost:3000/api/docs
const spec = YAML.parse(fs.readFileSync(path.join(ROOT, "server", "openapi.yaml"), "utf-8"));
app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(spec, { customSiteTitle: "MedBook API" }));

app.use("/api", (_req, res) => res.status(404).json({ error: "Нет такого адреса API" }));
app.use("/uploads", express.static(UPLOADS_DIR));

// Собранный фронтенд (после npm run build)
const CLIENT = path.join(ROOT, "dist", "client");
if (fs.existsSync(CLIENT)) {
  app.use(express.static(CLIENT));
  app.get("/{*any}", (_req, res) => res.sendFile(path.join(CLIENT, "index.html")));
}

// Любая неожиданная ошибка → 500 и запись в лог
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if ((err as { type?: string }).type === "entity.parse.failed") return res.status(400).json({ error: "Тело запроса — не JSON" });
  console.error(err);
  res.status(500).json({ error: "Внутренняя ошибка сервера" });
});

const server = app.listen(PORT, (err?: Error) => {
  if (err) {
    console.error(`Не удалось запустить сервер на порту ${PORT}: ${err.message}`);
    console.error("Скорее всего, порт занят другим процессом (например, уже запущенным MedBook).");
    process.exit(1);
  }
  console.log(`MedBook API: http://localhost:${PORT}/api  ·  документация: http://localhost:${PORT}/api/docs`);
  if (fs.existsSync(CLIENT)) console.log(`Сайт: http://localhost:${PORT}`);
  if (BUGS) console.log("⚠️  Режим с багами включён (BUGS=1)");
  if (STAND_AUTH) console.log(`🔒 Закрытый стенд (Basic Auth): логин и пароль — ${STAND_AUTH}`);
  console.log(`Окружение: ${ENV_NAME} · почта: http://localhost:${PORT}/mail · Kafka: ${kafkaState.mode === "kafka" ? kafkaState.brokers.join(",") : "встроенная замена"}`);
  if (SHARED_STAND) console.log("👥 Общий стенд: сброс базы выключен, «коллеги» создают данные");
});
attachRealtime(server);   // WebSocket: /api/ws
startWorker();            // воркер очереди задач
startPayDemo();           // платёжный провайдер на соседнем порту
void startKafka();        // Kafka, если задан KAFKA_BROKERS
if (SHARED_STAND) startColleagues();
