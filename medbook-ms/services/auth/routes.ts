// Адреса сервиса auth: /api/auth (вход, регистрация, 2FA, MedID), /api/profile, /api/admin/users.
// Логика та же, что в монолите (medbook/server/routes/auth.ts, profile.ts, admin.ts).
// Новое: после каждого изменения пользователя auth отправляет событие в топик medbook.users —
// так другие сервисы обновляют свои копии пользователей.
import { Router } from "express";
import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import multer from "multer";
import path from "node:path";
import { db, userById, userByEmail, userData, UPLOADS_DIR, type AuthUser } from "./db.ts";
import { issueToken, makeTicket, readTicket, isLocked, loginFailed, loginOk } from "./tokens.ts";
import { checkTotp } from "./totp.ts";
import { CLIENT_ID, CLIENT_SECRET, callbackUrl, exchangeCode } from "./oauth.ts";
import { requireAuth, requireRole } from "../../shared/auth.ts";
import { publicUser, ROLES } from "../../shared/users.ts";
import { publish } from "../../shared/broker.ts";
import { TOPICS } from "../../shared/topics.ts";
import { PUBLIC_URL } from "../../shared/config.ts";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const fresh = (id: number) => userById(id)!;

// Событие «пользователь изменился» — для копий в clinic, cardio, notifications
function userEvent(type: "user.created" | "user.updated", u: AuthUser, extra: Record<string, unknown> = {}) {
  publish(TOPICS.users, type, u.id, { user: userData(u), ...extra });
}
// Письмо — командой в notifications (сам auth писем не шлёт)
const sendEmail = (to: string, subject: string, html: string, ref: string | null = null) =>
  publish(TOPICS.notifications, "email.send", to, { to, subject, html, ref });

// Правила пароля: от 8 символов, хотя бы одна буква и одна цифра
export function passwordProblem(p: unknown): string | null {
  if (typeof p !== "string" || p.length < 8) return "Пароль — минимум 8 символов";
  if (!/[a-zA-Zа-яА-Я]/.test(p) || !/\d/.test(p)) return "Пароль должен содержать букву и цифру";
  return null;
}

// ======================= /api/auth =======================
export const authRouter = Router();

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
  if (userByEmail(normalized)) return res.status(409).json({ error: "Пользователь с таким email уже есть", fields: { email: "Email уже занят" } });
  const r = db.prepare("INSERT INTO users (email, password_hash, name, phone) VALUES (?, ?, ?, ?)")
    .run(normalized, bcrypt.hashSync(password, 8), name.trim(), phone || null);
  const user = fresh(Number(r.lastInsertRowid));
  // В монолите здесь же заводилась медкарта и уходило письмо. Теперь это делают другие сервисы,
  // получив событие: cardio заведёт медкарту, notifications отправит письмо «Добро пожаловать»
  userEvent("user.created", user, { source: "register" });
  res.status(201).json({ user: publicUser(user) });
});

// «Забыли пароль?» Ответ ВСЕГДА одинаковый — даже если такого email нет
authRouter.post("/forgot", (req, res) => {
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: "Введите корректный email", fields: { email: "Введите корректный email" } });
  const user = userByEmail(email);
  if (user && !user.blocked) {
    const token = crypto.randomBytes(24).toString("hex");
    db.prepare("INSERT INTO password_resets (token, user_id, expires_at) VALUES (?, ?, ?)").run(token, user.id, new Date(Date.now() + 30 * 60_000).toISOString());
    sendEmail(user.email, "Восстановление пароля MedBook",
      `<p>Здравствуйте, ${user.name}!</p><p>Чтобы задать новый пароль, перейдите по ссылке (действует 30 минут, один раз):</p>
<p><a href="${PUBLIC_URL}/reset-password?token=${token}">Задать новый пароль</a></p><p>Если вы не просили — просто проигнорируйте письмо.</p>`);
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
  if (typeof email !== "string" || typeof password !== "string" || !email || !password) return res.status(400).json({ error: "Введите email и пароль" });
  const normalized = email.trim().toLowerCase();
  if (isLocked(normalized)) return res.status(429).json({ error: "Слишком много попыток. Попробуйте через минуту" });
  const user = userByEmail(normalized);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    loginFailed(normalized);
    return res.status(401).json({ error: "Неверный email или пароль" });
  }
  if (user.blocked) return res.status(403).json({ error: "Пользователь заблокирован" });
  loginOk(normalized);
  // Включена 2FA → пароль верный, но это только первый шаг
  if (user.totp_secret) return res.json({ twoFactorRequired: true, ticket: makeTicket(user) });
  const token = issueToken(res, user);
  res.json({ token, user: publicUser(user) });
});

authRouter.post("/2fa", (req, res) => {
  const { ticket, code } = req.body ?? {};
  const id = readTicket(ticket);
  if (!id) return res.status(401).json({ error: "Время на ввод кода вышло. Войдите заново" });
  const key = `2fa:${id}`;
  if (isLocked(key)) return res.status(429).json({ error: "Слишком много попыток. Попробуйте через минуту" });
  const user = userById(id);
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

// ----- Вход через MedID (OAuth). Подробно — oauth.ts -----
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
  if (!expected || state !== expected) return res.redirect(302, "/login?oauth=state");
  if (error) return res.redirect(302, "/login?oauth=cancelled");
  const info = exchangeCode(code, callbackUrl(req), CLIENT_SECRET);
  if (!info) return res.redirect(302, "/login?oauth=error");
  let user = userByEmail(info.email);
  if (!user) {
    // Первый вход через MedID — заводим пациента (медкарту заведёт cardio по событию)
    const r = db.prepare("INSERT INTO users (email, password_hash, name) VALUES (?, ?, ?)")
      .run(info.email, bcrypt.hashSync(crypto.randomBytes(16).toString("hex"), 8), info.name);
    user = fresh(Number(r.lastInsertRowid));
    userEvent("user.created", user, { source: "medid" });
  }
  if (user.blocked) return res.redirect(302, "/login?oauth=blocked");
  issueToken(res, user);
  res.redirect(302, next);
});

authRouter.post("/logout", (_req, res) => {
  res.clearCookie("token");
  res.status(204).end();
});

authRouter.get("/me", requireAuth(db), (req, res) => res.json({ user: publicUser(req.user!) }));

// ======================= /api/profile =======================
export const profileRouter = Router();
profileRouter.use(requireAuth(db));

profileRouter.get("/", (req, res) => res.json(publicUser(fresh(req.user!.id))));

profileRouter.put("/", (req, res) => {
  const { name, phone } = req.body ?? {};
  const fields: Record<string, string> = {};
  if (typeof name !== "string" || name.trim().length < 2 || name.trim().length > 50) fields.name = "Имя — от 2 до 50 символов";
  if (phone && !/^\+?\d{7,15}$/.test(phone)) fields.phone = "Телефон — только цифры, можно с + в начале";
  if (Object.keys(fields).length) return res.status(400).json({ error: "Проверьте поля формы", fields });
  db.prepare("UPDATE users SET name = ?, phone = ? WHERE id = ?").run(name.trim(), phone || null, req.user!.id);
  const u = fresh(req.user!.id);
  userEvent("user.updated", u, { changes: ["name", "phone"], actorId: u.id });
  res.json(publicUser(u));
});

// Аватар: только PNG или JPEG, до 1 МБ. Поле формы называется «avatar»
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOADS_DIR,
    filename: (req, file, cb) => cb(null, `avatar-${req.user!.id}-${Date.now()}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: 1024 * 1024 },
  fileFilter: (_req, file, cb) => cb(null, ["image/png", "image/jpeg"].includes(file.mimetype)),
});

profileRouter.post("/avatar", (req, res) => {
  upload.single("avatar")(req, res, err => {
    if (err?.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: "Файл больше 1 МБ" });
    if (err) return res.status(400).json({ error: "Не удалось загрузить файл" });
    if (!req.file) return res.status(400).json({ error: "Нужен файл PNG или JPEG" });
    db.prepare("UPDATE users SET avatar = ? WHERE id = ?").run(`/uploads/${req.file.filename}`, req.user!.id);
    const u = fresh(req.user!.id);
    userEvent("user.updated", u, { changes: ["avatar"], actorId: u.id });
    res.json(publicUser(u));
  });
});

profileRouter.put("/password", (req, res) => {
  const { currentPassword, newPassword } = req.body ?? {};
  const me = fresh(req.user!.id);
  if (typeof currentPassword !== "string" || !bcrypt.compareSync(currentPassword, me.password_hash)) {
    return res.status(400).json({ error: "Текущий пароль неверный", fields: { currentPassword: "Неверный пароль" } });
  }
  const pp = passwordProblem(newPassword);
  if (pp) return res.status(400).json({ error: pp, fields: { newPassword: pp } });
  if (newPassword === currentPassword) return res.status(400).json({ error: "Новый пароль совпадает со старым", fields: { newPassword: "Придумайте другой пароль" } });
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(bcrypt.hashSync(newPassword, 8), me.id);
  res.status(204).end();
});

// ======================= /api/admin/users =======================
export const adminRouter = Router();
adminRouter.use(requireAuth(db), requireRole("admin"));

adminRouter.get("/", (_req, res) => {
  res.json((db.prepare("SELECT * FROM users ORDER BY id").all() as AuthUser[]).map(publicUser));
});

// PATCH /api/admin/users/5  { role: "doctor" } или { blocked: true }
adminRouter.patch("/:id", (req, res) => {
  const id = Number(req.params.id);
  const user = userById(id);
  if (!user) return res.status(404).json({ error: "Пользователь не найден" });
  const { role, blocked } = req.body ?? {};
  if (role !== undefined && !ROLES.includes(role)) return res.status(400).json({ error: `role: ${ROLES.join(", ")}` });
  if (blocked !== undefined && typeof blocked !== "boolean") return res.status(400).json({ error: "blocked: true или false" });
  if (id === req.user!.id) return res.status(400).json({ error: "Нельзя менять себя самого" });
  if (role !== undefined) db.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, id);
  if (blocked !== undefined) db.prepare("UPDATE users SET blocked = ? WHERE id = ?").run(blocked ? 1 : 0, id);
  const changes = [...(role !== undefined ? ["role"] : []), ...(blocked !== undefined ? ["blocked"] : [])];
  // Журнал действий ведёт cardio: он запишет «кто сменил роль» по этому событию
  userEvent("user.updated", fresh(id), { changes, actorId: req.user!.id, previous: { role: user.role, blocked: !!user.blocked } });
  res.json(publicUser(fresh(id)));
});
