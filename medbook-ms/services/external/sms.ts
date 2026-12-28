// SMS-шлюз — имитация внешнего провайдера SMS. MedBook отправляет SMS через него по HTTP.
// У шлюза свой API-ключ, своя память и «характер»: его можно сломать, чтобы проверить,
// как MedBook переживает проблемы чужого сервиса.
//
// API шлюза:
//   POST /ext/sms/api/send  { to, text }  + заголовок X-Api-Key → 202 { id }
//        нет/неверный ключ → 401; телефон не похож на телефон → 400 (повторять бесполезно)
//   GET  /ext/sms/api/messages?to=+375…  — что «ушло» абонентам (журнал шлюза)
//   DELETE /ext/sms/api/messages          — очистить журнал
//   POST /ext/sms/api/_mode { mode }      — характер шлюза (только для тестов):
//        ok     — всё работает
//        error  — 500 на каждый запрос
//        down   — 503 «сервис недоступен»
//        slow   — отвечает через 8 секунд (MedBook ждёт 3 и считает это ошибкой —
//                 но SMS всё равно уйдёт! Повтор может прислать человеку две SMS)
//        flaky  — каждый второй запрос падает с 500
import express, { Router } from "express";
import { SMS_API_KEY } from "../../shared/config.ts";

type Sms = { id: number; to: string; text: string; at: string };
const MODES = ["ok", "error", "down", "slow", "flaky"] as const;
type Mode = typeof MODES[number];

const sent: Sms[] = [];
let nextId = 1, mode: Mode = "ok", counter = 0;
export const resetSmsMode = () => { mode = "ok"; counter = 0; };

export const smsGateway = Router();
smsGateway.use(express.json());

smsGateway.post("/api/_mode", (req, res) => {
  if (!MODES.includes(req.body?.mode)) return res.status(400).json({ error: `mode: ${MODES.join(", ")}` });
  mode = req.body.mode; counter = 0;
  res.json({ mode });
});
smsGateway.get("/api/_mode", (_req, res) => res.json({ mode }));

smsGateway.post("/api/send", async (req, res) => {
  if (req.get("X-Api-Key") !== SMS_API_KEY) return res.status(401).json({ error: "invalid_api_key" });
  const { to, text } = req.body ?? {};
  if (typeof to !== "string" || !/^\+\d{7,15}$/.test(to)) return res.status(400).json({ error: "invalid_phone", message: "Телефон в формате +375291112233" });
  if (typeof text !== "string" || !text || text.length > 300) return res.status(400).json({ error: "invalid_text" });
  counter++;
  if (mode === "error" || (mode === "flaky" && counter % 2 === 0)) return res.status(500).json({ error: "internal_error" });
  if (mode === "down") return res.status(503).json({ error: "service_unavailable" });
  if (mode === "slow") await new Promise(r => setTimeout(r, 8000));
  const sms: Sms = { id: nextId++, to, text, at: new Date().toISOString() };
  sent.push(sms);
  if (sent.length > 500) sent.shift();
  res.status(202).json({ id: sms.id, status: "accepted" });
});

smsGateway.get("/api/messages", (req, res) => {
  const to = String(req.query.to ?? "");
  res.json(sent.filter(s => !to || s.to === to).slice().reverse());
});
smsGateway.delete("/api/messages", (_req, res) => { sent.length = 0; res.status(204).end(); });
