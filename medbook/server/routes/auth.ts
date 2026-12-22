// /api/auth — регистрация, вход, выход, «кто я»
import { Router } from "express";
import bcrypt from "bcryptjs";
import { db, publicUser, type User } from "../db.js";
import { makeToken, requireAuth, isLocked, loginFailed, loginOk, TOKEN_TTL_SECONDS } from "../auth.js";
import { BUGS } from "../bugs.js";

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
  res.status(201).json({ user: publicUser(user) });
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

  const token = makeToken(user);
  // httpOnly — JavaScript на странице не может прочитать cookie (защита от кражи токена)
  res.cookie("token", token, { httpOnly: true, sameSite: "lax", maxAge: TOKEN_TTL_SECONDS * 1000 });
  res.json({ token, user: publicUser(user) });
});

authRouter.post("/logout", (_req, res) => {
  res.clearCookie("token");
  res.status(204).end();
});

authRouter.get("/me", requireAuth, (req, res) => {
  res.json({ user: publicUser(req.user!) });
});
