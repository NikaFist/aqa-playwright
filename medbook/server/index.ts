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
import { db, createTables, UPLOADS_DIR } from "./db.js";
import { seed } from "./seed.js";
import { BUGS } from "./bugs.js";
import { authRouter } from "./routes/auth.js";
import { doctorsRouter } from "./routes/doctors.js";
import { appointmentsRouter } from "./routes/appointments.js";
import { profileRouter } from "./routes/profile.js";
import { adminRouter } from "./routes/admin.js";
import { assistantRouter } from "./routes/assistant.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, HERE.includes(`${path.sep}dist${path.sep}`) ? "../.." : "..");
const PORT = Number(process.env.PORT || 3000);
const PROD = process.env.NODE_ENV === "production";
// Сброс базы для тестов. На настоящем проде такого быть не должно — включается явно
const TEST_API = !PROD || process.env.ENABLE_TEST_API === "1";

// Первый запуск: пустая база → заполняем тестовыми данными
createTables();
if (!(db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n) seed();

const app = express();
app.use(express.json());
app.use(cookieParser());

// Лог запросов в консоль: метод, адрес, код ответа, время
app.use((req, res, next) => {
  const started = Date.now();
  res.on("finish", () => {
    if (req.path.startsWith("/api")) console.log(`${req.method} ${req.originalUrl} → ${res.statusCode} (${Date.now() - started} мс)`);
  });
  next();
});

app.get("/api/health", (_req, res) => res.json({ status: "ok", bugs: BUGS, testApi: TEST_API }));
app.use("/api/auth", authRouter);
app.use("/api/doctors", doctorsRouter);
app.use("/api/appointments", appointmentsRouter);
app.use("/api/profile", profileRouter);
app.use("/api/admin", adminRouter);
app.use("/api/assistant", assistantRouter);

if (TEST_API) {
  // POST /api/test/reset — вернуть базу в исходное состояние (вызывать перед тестами)
  app.post("/api/test/reset", (_req, res) => { seed(); res.status(204).end(); });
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

app.listen(PORT, (err?: Error) => {
  if (err) {
    console.error(`Не удалось запустить сервер на порту ${PORT}: ${err.message}`);
    console.error("Скорее всего, порт занят другим процессом (например, уже запущенным MedBook).");
    process.exit(1);
  }
  console.log(`MedBook API: http://localhost:${PORT}/api  ·  документация: http://localhost:${PORT}/api/docs`);
  if (fs.existsSync(CLIENT)) console.log(`Сайт: http://localhost:${PORT}`);
  if (BUGS) console.log("⚠️  Режим с багами включён (BUGS=1)");
});
