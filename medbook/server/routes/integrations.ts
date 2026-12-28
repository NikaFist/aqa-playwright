// /api/config — окружение и включённые фичи (для фронтенда, без входа)
// /api/admin/integrations — состояние интеграций для смотрителя: очередь задач, Kafka, фичи
import { Router } from "express";
import { db } from "../db.js";
import { requireAuth, requireRole } from "../auth.js";
import { jobJson, retryJob, type Job } from "../jobs.js";
import { kafkaState } from "../integrations/events.js";
import { ENV_NAME, flags, FLAG_INFO, SHARED_STAND } from "../integrations/config.js";

export const configRouter = Router();
configRouter.get("/", (_req, res) => res.json({ env: ENV_NAME, flags, sharedStand: SHARED_STAND }));

export const integrationsRouter = Router();
integrationsRouter.use(requireAuth, requireRole("admin"));

integrationsRouter.get("/", (req, res) => {
  const status = String(req.query.status ?? "");
  const jobs = (status
    ? db.prepare("SELECT * FROM jobs WHERE status = ? ORDER BY id DESC LIMIT 50").all(status)
    : db.prepare("SELECT * FROM jobs ORDER BY id DESC LIMIT 50").all()) as Job[];
  const counts = Object.fromEntries((db.prepare("SELECT status, COUNT(*) AS n FROM jobs GROUP BY status").all() as { status: string; n: number }[]).map(r => [r.status, r.n]));
  res.json({
    env: ENV_NAME, sharedStand: SHARED_STAND,
    flags: Object.entries(flags).map(([name, on]) => ({ name, on, description: FLAG_INFO[name as keyof typeof FLAG_INFO] })),
    kafka: kafkaState, counts, jobs: jobs.map(jobJson),
  });
});

integrationsRouter.post("/jobs/:id/retry", (req, res) => {
  if (!retryJob(Number(req.params.id))) return res.status(409).json({ error: "Повторить можно только задачу со статусом failed" });
  res.json({ ok: true });
});
