// /api/profile — свой профиль: данные, аватар (загрузка файла), смена пароля
import { Router } from "express";
import bcrypt from "bcryptjs";
import multer from "multer";
import path from "node:path";
import { db, publicUser, UPLOADS_DIR, type User } from "../db.js";
import { requireAuth } from "../auth.js";
import { passwordProblem } from "./auth.js";
import { BUGS } from "../bugs.js";

export const profileRouter = Router();
profileRouter.use(requireAuth);

const fresh = (id: number) => publicUser(db.prepare("SELECT * FROM users WHERE id = ?").get(id) as User);

profileRouter.get("/", (req, res) => res.json(fresh(req.user!.id)));

profileRouter.put("/", (req, res) => {
  const { name, phone } = req.body ?? {};
  const fields: Record<string, string> = {};
  if (typeof name !== "string" || name.trim().length < 2 || name.trim().length > 50) fields.name = "Имя — от 2 до 50 символов";
  const phoneRe = BUGS ? /^.{7,15}$/ : /^\+?\d{7,15}$/;
  if (phone && !phoneRe.test(phone)) fields.phone = "Телефон — только цифры, можно с + в начале";
  if (Object.keys(fields).length) return res.status(400).json({ error: "Проверьте поля формы", fields });
  db.prepare("UPDATE users SET name = ?, phone = ? WHERE id = ?").run(name.trim(), phone || null, req.user!.id);
  res.json(fresh(req.user!.id));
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
    const url = `/uploads/${req.file.filename}`;
    db.prepare("UPDATE users SET avatar = ? WHERE id = ?").run(url, req.user!.id);
    res.json(fresh(req.user!.id));
  });
});

profileRouter.put("/password", (req, res) => {
  const { currentPassword, newPassword } = req.body ?? {};
  if (typeof currentPassword !== "string" || !bcrypt.compareSync(currentPassword, req.user!.password_hash)) {
    return res.status(400).json({ error: "Текущий пароль неверный", fields: { currentPassword: "Неверный пароль" } });
  }
  const pp = passwordProblem(newPassword);
  if (pp) return res.status(400).json({ error: pp, fields: { newPassword: pp } });
  if (newPassword === currentPassword) {
    return res.status(400).json({ error: "Новый пароль совпадает со старым", fields: { newPassword: "Придумайте другой пароль" } });
  }
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(bcrypt.hashSync(newPassword, 8), req.user!.id);
  res.status(204).end();
});
