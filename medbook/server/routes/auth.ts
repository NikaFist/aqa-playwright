// /api/auth — регистрация, вход, выход, «кто я»
import { Router } from "express";
import bcrypt from "bcryptjs";
import { db, publicUser, type User } from "../db.js";
import crypto from "node:crypto";
import { requireAuth, isLocked, loginFailed, loginOk, issueToken, makeTicket, readTicket } from "../auth.js";
import { checkTotp } from "../totp.js";
import { CLIENT_ID, CLIENT_SECRET, callbackUrl, exchangeCode } from "../oauth.js";
import { sendEmail } from "../jobs.js";
import { APP_URL } from "../integrations/config.js";
import { BUGS } from "../bugs.js";
import { mrn } from "../clinic.js";
import { now } from "../dates.js";

export const authRouter = Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Правила пароля: от 8 символов, хотя бы одна буква и одна цифра
export function passwordProblem(p: unknown): string | null {
  if (typeof p !== "string" || p.length < (BUGS ? 5 : 8)) return "Пароль — минимум 8 символов";
  if (!/[a-zA-Zа-яА-Я]/.test(p) || !/\d/.test(p)) return "Пароль должен содержать букву и цифру";
  return null;
}

authRouter.post("/register", (req, res) => {
  const { email, password, name, phone, acceptTerms } = req.body ?? {};
  const fields: Record<string, string> = {};
  if (typeof email !== "string" || !EMAIL_RE.test(email)) fields.email = "Введите корректный email";
  const pp = passwordProblem(password);
  if (pp) fields.password = pp;
  if (typeof name !== "string" || name.trim().length < 2 || name.trim().length > 50) fields.name = "Имя — от 2 до 50 символов";
  if (phone && !/^\+?\d{7,15}$/.test(phone)) fields.phone = "Телефон — только цифры, можно с + в начале";
  if (acceptTerms !== true) fields.acceptTerms = "Нужно согласие с правилами";
  if (Object.keys(fields).length) return res.status(400).json({ error: "Проверьте поля формы", fields });

  const normalized = email.trim().toLowerCase();
  if (db.prepare("SELECT id FROM users WHERE email = ?").get(normalized)) {
    return res.status(409).json({ error: "Пользователь с таким email уже есть", fields: { email: "Email уже занят" } });
  }
  const r = db.prepare("INSERT INTO users (email, password_hash, name, phone) VALUES (?, ?, ?, ?)")
    .run(normalized, bcrypt.hashSync(password, 8), name.trim(), phone || null);
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(Number(r.lastInsertRowid)) as User;
  // Новому пациенту сразу заводится медкарта (дату рождения и пол потом заполнит сестра-травница)
  const p = db.prepare("INSERT INTO patients (mrn, full_name, phone, user_id, created_at) VALUES ('tmp', ?, ?, ?, ?)")
    .run(user.name, user.phone, user.id, now());
  db.prepare("UPDATE patients SET mrn = ? WHERE id = ?").run(mrn(Number(p.lastInsertRowid)), Number(p.lastInsertRowid));
  sendEmail(user.email, "Добро пожаловать в MedBook",
    `<p>Здравствуйте, ${user.name}!</p><p>Аккаунт создан. Войти: <a href="${APP_URL}/login">${APP_URL}/login</a></p>`);
  res.status(201).json({ user: publicUser(user) });
});

// ===== «Забыли пароль?» =====
// Ответ ВСЕГДА одинаковый — даже если такого email нет. Иначе по ответу можно узнать, кто зарегистрирован
authRouter.post("/forgot", (req, res) => {
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: "Введите корректный email", fields: { email: "Введите корректный email" } });
  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email) as User | undefined;
  if (user && !user.blocked) {
    const token = crypto.randomBytes(24).toString("hex");
    db.prepare("INSERT INTO password_resets (token, user_id, expires_at) VALUES (?, ?, ?)").run(token, user.id, new Date(Date.now() + 30 * 60_000).toISOString());
    sendEmail(user.email, "Восстановление пароля MedBook",
      `<p>Здравствуйте, ${user.name}!</p><p>Чтобы задать новый пароль, перейдите по ссылке (действует 30 минут, один раз):</p>
<p><a href="${APP_URL}/reset-password?token=${token}">Задать новый пароль</a></p><p>Если вы не просили — просто проигнорируйте письмо.</p>`);
  }
  res.json({ message: "Если такой email зарегистрирован, мы отправили на него ссылку" });
});

authRouter.post("/reset", (req, res) => {
  const { token, password } = req.body ?? {};
  const r = typeof token === "string" ? db.prepare("SELECT * FROM password_resets WHERE token = ?").get(token) as
    { token: string; user_id: number; expires_at: string; used: number } | undefined : undefined;
  if (!r || r.used || r.expires_at < new Date().toISOString()) return res.status(400).json({ error: "Ссылка недействительна или устарела. Запросите новую" });
  const pp = passwordProblem(password);
  if (pp) return res.status(400).json({ error: pp, fields: { password: pp } });
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(bcrypt.hashSync(password, 8), r.user_id);
  db.prepare("UPDATE password_resets SET used = 1 WHERE token = ?").run(token);
  res.json({ message: "Пароль изменён. Теперь войдите с новым паролем" });
});

authRouter.post("/login", (req, res) => {
  const { email, password } = req.body ?? {};
  if (typeof email !== "string" || typeof password !== "string" || !email || !password) {
    return res.status(400).json({ error: "Введите email и пароль" });
  }
  const normalized = email.trim().toLowerCase();
  if (isLocked(normalized)) {
    return res.status(429).json({ error: "Слишком много попыток. Попробуйте через минуту" });
  }
  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(normalized) as User | undefined;
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    loginFailed(normalized);
    return res.status(401).json({ error: "Неверный email или пароль" });
  }
  if (user.blocked) return res.status(403).json({ error: "Пользователь заблокирован" });
  loginOk(normalized);

  // Включена 2FA → пароль верный, но это только первый шаг. Токена ещё нет, есть «билет» для кода
  if (user.totp_secret) return res.json({ twoFactorRequired: true, ticket: makeTicket(user) });

  const token = issueToken(res, user);
  res.json({ token, user: publicUser(user) });
});

// Второй шаг входа: { ticket, code } → токен. Код — 6 цифр из приложения-аутентификатора
authRouter.post("/2fa", (req, res) => {
  const { ticket, code } = req.body ?? {};
  const id = readTicket(ticket);
  if (!id) return res.status(401).json({ error: "Время на ввод кода вышло. Войдите заново" });
  const key = `2fa:${id}`;
  if (isLocked(key)) return res.status(429).json({ error: "Слишком много попыток. Попробуйте через минуту" });
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(id) as User | undefined;
  if (!user?.totp_secret) return res.status(401).json({ error: "Время на ввод кода вышло. Войдите заново" });
  if (!checkTotp(user.totp_secret, code)) {
    loginFailed(key);
    return res.status(401).json({ error: "Неверный код" });
  }
  if (user.blocked) return res.status(403).json({ error: "Пользователь заблокирован" });
  loginOk(key);
  const token = issueToken(res, user);
  res.json({ token, user: publicUser(user) });
});

// ===== Вход через MedID (OAuth). Подробно — server/oauth.ts =====
const safeNext = (n: unknown) => typeof n === "string" && n.startsWith("/") && !n.startsWith("//") ? n : "/";
const SHORT_COOKIE = { httpOnly: true, sameSite: "lax" as const, maxAge: 10 * 60_000 };

authRouter.get("/oauth/start", (req, res) => {
  const state = crypto.randomBytes(16).toString("hex");
  res.cookie("oauth_state", state, SHORT_COOKIE);
  res.cookie("oauth_next", safeNext(req.query.next), SHORT_COOKIE);
  const q = new URLSearchParams({ response_type: "code", client_id: CLIENT_ID, redirect_uri: callbackUrl(req), state });
  res.redirect(302, `/oauth/authorize?${q}`);
});

authRouter.get("/oauth/callback", (req, res) => {
  const { code, state, error } = req.query;
  const expected = req.cookies?.oauth_state;
  const next = safeNext(req.cookies?.oauth_next);
  res.clearCookie("oauth_state");
  res.clearCookie("oauth_next");
  // state не совпал — ответ пришёл не на наш запрос (подделка или устаревшая вкладка)
  if (!expected || state !== expected) return res.redirect(302, "/login?oauth=state");
  if (error) return res.redirect(302, "/login?oauth=cancelled");
  const info = exchangeCode(code, callbackUrl(req), CLIENT_SECRET);
  if (!info) return res.redirect(302, "/login?oauth=error");

  let user = db.prepare("SELECT * FROM users WHERE email = ?").get(info.email) as User | undefined;
  if (!user) {
    // Первый вход через MedID — заводим пациента. Пароля нет: войти можно только через MedID
    const r = db.prepare("INSERT INTO users (email, password_hash, name) VALUES (?, ?, ?)")
      .run(info.email, bcrypt.hashSync(crypto.randomBytes(16).toString("hex"), 8), info.name);
    user = db.prepare("SELECT * FROM users WHERE id = ?").get(Number(r.lastInsertRowid)) as User;
    const p = db.prepare("INSERT INTO patients (mrn, full_name, phone, user_id, created_at) VALUES ('tmp', ?, NULL, ?, ?)")
      .run(user.name, user.id, now());
    db.prepare("UPDATE patients SET mrn = ? WHERE id = ?").run(mrn(Number(p.lastInsertRowid)), Number(p.lastInsertRowid));
  }
  if (user.blocked) return res.redirect(302, "/login?oauth=blocked");
  issueToken(res, user);
  res.redirect(302, next);
});

authRouter.post("/logout", (_req, res) => {
  res.clearCookie("token");
  res.status(204).end();
});

authRouter.get("/me", requireAuth, (req, res) => {
  res.json({ user: publicUser(req.user!) });
});
