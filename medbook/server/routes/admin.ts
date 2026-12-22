// /api/admin — управление пользователями. Только роль admin.
import { Router } from "express";
import { db, publicUser, ROLES, type User } from "../db.js";
import { audit } from "../clinic.js";
import { requireAuth, requireRole } from "../auth.js";

export const adminRouter = Router();
adminRouter.use(requireAuth, requireRole("admin"));

adminRouter.get("/users", (_req, res) => {
  const users = db.prepare("SELECT * FROM users ORDER BY id").all() as User[];
  res.json(users.map(publicUser));
});

// PATCH /api/admin/users/5  { role: "doctor" } или { blocked: true }
adminRouter.patch("/users/:id", (req, res) => {
  const id = Number(req.params.id);
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(id) as User | undefined;
  if (!user) return res.status(404).json({ error: "Пользователь не найден" });
  const { role, blocked } = req.body ?? {};
  if (role !== undefined && !ROLES.includes(role)) {
    return res.status(400).json({ error: `role: ${ROLES.join(", ")}` });
  }
  if (blocked !== undefined && typeof blocked !== "boolean") return res.status(400).json({ error: "blocked: true или false" });
  if (id === req.user!.id) return res.status(400).json({ error: "Нельзя менять себя самого" });
  if (role !== undefined) db.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, id);
  if (blocked !== undefined) db.prepare("UPDATE users SET blocked = ? WHERE id = ?").run(blocked ? 1 : 0, id);
  if (role !== undefined) audit(req.user!.id, "user.role", "user", id, `${user.role} → ${role}`);
  if (blocked !== undefined) audit(req.user!.id, blocked ? "user.block" : "user.unblock", "user", id, user.email);
  res.json(publicUser(db.prepare("SELECT * FROM users WHERE id = ?").get(id) as User));
});
