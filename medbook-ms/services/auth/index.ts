// Сервис auth (порт 4010): пользователи, вход, 2FA, вход через MedID, токены, профиль, админка пользователей.
// Хозяин таблицы users. Другие сервисы получают пользователей:
//   - событиями user.created / user.updated (топик medbook.users) — чтобы держать свою копию;
//   - по API GET /internal/users и /internal/users/:id — полная копия и «спросить одного».
// /internal/* — внутренние адреса: только для других сервисов, gateway их наружу не пускает.
import express from "express";
import cookieParser from "cookie-parser";
import { createService } from "../../shared/service.ts";
import { dbFile } from "../../shared/db.ts";
import { startBroker } from "../../shared/broker.ts";
import { TEST_API } from "../../shared/config.ts";
import { resetFlags, resetSettings } from "../../shared/settings.ts";
import { publicUser } from "../../shared/users.ts";
import { db, createTables, seed, userById, userByEmail, userData, UPLOADS_DIR, type AuthUser } from "./db.ts";
import { authRouter, profileRouter, adminRouter } from "./routes.ts";
import { oauthProvider, clearOauthCodes } from "./oauth.ts";
import { issueToken, clearLoginAttempts } from "./tokens.ts";

createTables();
if (!(db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n) seed();

const { app, start } = createService("auth", { dbFile: dbFile("auth") });
app.use(express.json());
app.use(cookieParser());

app.use("/api/auth", authRouter);
app.use("/api/profile", profileRouter);
app.use("/api/admin/users", adminRouter);
app.use("/oauth", oauthProvider);                 // имитация провайдера MedID («Войти через Google»)
app.use("/uploads", express.static(UPLOADS_DIR)); // аватары

// ----- Внутреннее API для других сервисов -----
app.get("/internal/users", (_req, res) => res.json((db.prepare("SELECT * FROM users ORDER BY id").all() as AuthUser[]).map(userData)));
app.get("/internal/users/:id", (req, res) => {
  const u = userById(Number(req.params.id));
  if (!u) return res.status(404).json({ error: "Пользователь не найден" });
  res.json(userData(u));
});

if (TEST_API) {
  // Тестовый вход без пароля, 2FA и MedID (через gateway: POST /api/test/login-as)
  app.post("/api/test/login-as", (req, res) => {
    const user = userByEmail(String(req.body?.email ?? "").trim().toLowerCase());
    if (!user) return res.status(404).json({ error: "Пользователь не найден" });
    const token = issueToken(res, user);
    res.json({ token, user: publicUser(user) });
  });
  // Сброс тестовых данных (вызывает gateway при POST /api/test/reset)
  app.post("/internal/test/reset", (_req, res) => {
    seed(); clearOauthCodes(); clearLoginAttempts(); resetFlags(); resetSettings();
    res.status(204).end();
  });
}

await startBroker("auth", db);
start();
