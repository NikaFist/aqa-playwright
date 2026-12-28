// Логи с X-Request-Id.
//
// X-Request-Id — номер запроса. Gateway выдаёт его каждому запросу и передаёт дальше всем сервисам,
// а сервисы кладут его в события. Поэтому одна запись к целителю оставляет строчки с ОДНИМ номером
// в логах gateway, clinic, notifications… Как номер посылки: по нему видно весь путь.
//
// Куда пишутся логи:
//   - в консоль (npm start показывает их с цветным префиксом сервиса);
//   - в файл logs/<сервис>.log — искать: npm run logs -- <номер> (или grep <номер> logs/*.log);
//   - в память сервиса — их отдаёт GET /internal/logs?requestId=… (а gateway собирает со всех:
//     GET http://localhost:4000/api/test/logs?requestId=…). На проектах для этого Kibana или Grafana Loki.
import fs from "node:fs";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { LOGS_DIR } from "./config.ts";

// «Контекст» текущего запроса: Node помнит его через все await. Так любой код знает номер запроса,
// не передавая его руками в каждую функцию
export const context = new AsyncLocalStorage<{ requestId: string; userId?: number }>();
export const currentRequestId = () => context.getStore()?.requestId;

export type LogEntry = { at: string; service: string; level: "info" | "warn" | "error"; requestId: string | null; message: string };

let SERVICE = "?";
let file: fs.WriteStream | null = null;
const memory: LogEntry[] = [];

export function initLog(service: string) {
  SERVICE = service;
  fs.mkdirSync(LOGS_DIR, { recursive: true });
  file = fs.createWriteStream(path.join(LOGS_DIR, `${service}.log`), { flags: "a" });
}

export function log(message: string, level: LogEntry["level"] = "info", requestId = currentRequestId() ?? null) {
  const e: LogEntry = { at: new Date().toISOString(), service: SERVICE, level, requestId, message };
  memory.push(e);
  if (memory.length > 3000) memory.shift();
  // Пример строки: 2026-12-28T10:00:00.123Z INFO  [req=9f2c1a7b] POST /api/appointments → 201 (14 мс)
  const line = `${e.at} ${level.toUpperCase().padEnd(5)} [req=${requestId ?? "-"}] ${message}`;
  (level === "error" ? console.error : console.log)(line);
  file?.write(`${line}\n`);
}

export const findLogs = (requestId?: string) => memory.filter(e => !requestId || e.requestId === requestId);
