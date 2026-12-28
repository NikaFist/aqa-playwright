// npm start — запускает ВСЕ сервисы одной командой. Каждый сервис — отдельный процесс Node.js,
// как отдельная программа на отдельном сервере. Логи всех сервисов идут в этот терминал
// с цветным префиксом: [clinic] …, [notifications] …
//
// Ещё здесь «пульт» на порту 4099: остановить и запустить один сервис, не трогая остальные.
//   npm run stop -- notifications    — уронить notifications
//   npm run up -- notifications      — поднять обратно
//   npm run status                   — кто жив
// Остановить всё: Ctrl+C в этом терминале (или npm run stop без имени сервиса).
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { ROOT, PORTS, RUNNER_PORT, BUGS, type ServiceName } from "../shared/config.ts";

// Порядок запуска: сначала брокер и заглушки, потом auth (хозяин пользователей), потом остальные, gateway — последним
const ORDER: ServiceName[] = ["broker", "external", "auth", "clinic", "cardio", "notifications", "payments", "assistant", "gateway"];
const COLORS: Record<ServiceName, string> = {
  gateway: "\x1b[1;37m", broker: "\x1b[33m", external: "\x1b[90m", auth: "\x1b[35m", clinic: "\x1b[32m",
  cardio: "\x1b[31m", notifications: "\x1b[36m", payments: "\x1b[34m", assistant: "\x1b[95m",
};
const RESET = "\x1b[0m";
const WIDTH = Math.max(...ORDER.map(n => n.length));
const say = (name: string, color: string, line: string) => process.stdout.write(`${color}[${name.padEnd(WIDTH)}]${RESET} ${line}\n`);
const runnerSay = (line: string) => say("npm start", "\x1b[1;33m", line);

// 1. Фронтенд должен быть собран (vite build → dist/client). Нет — собираем
if (!fs.existsSync(path.join(ROOT, "dist", "client", "index.html"))) {
  runnerSay("Собираю фронтенд (npm run build) — первый раз до минуты…");
  const r = spawnSync(process.execPath, [path.join(ROOT, "node_modules", "vite", "bin", "vite.js"), "build"], { cwd: ROOT, stdio: "inherit" });
  if (r.status !== 0) { runnerSay("Сборка не удалась"); process.exit(1); }
}

const children = new Map<ServiceName, ChildProcess>();
const stoppedByHand = new Set<ServiceName>();
let shuttingDown = false;

function pipeLines(name: ServiceName, stream: NodeJS.ReadableStream) {
  let buf = "";
  stream.on("data", chunk => {
    buf += chunk.toString();
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    // TimeoutNegativeWarning — безвредное предупреждение библиотеки kafkajs на Node 24, прячем
    for (const l of lines) if (l.trim() && !/TimeoutNegativeWarning|--trace-warnings/.test(l)) say(name, COLORS[name], l.replace(/^\S+Z (INFO |WARN |ERROR) /, (_, lvl) => lvl.trim() === "INFO" ? "" : `${lvl.trim()} `).replace("[req=-] ", ""));
  });
}

// 2. Запустить один сервис: node --import tsx services/<имя>/index.ts
function startService(name: ServiceName) {
  stoppedByHand.delete(name);
  const child = spawn(process.execPath, ["--import", "tsx", path.join("services", name, "index.ts")], {
    cwd: ROOT, env: { ...process.env }, stdio: ["ignore", "pipe", "pipe"],
  });
  children.set(name, child);
  pipeLines(name, child.stdout!);
  pipeLines(name, child.stderr!);
  child.on("exit", code => {
    if (children.get(name) === child) children.delete(name);
    if (shuttingDown) return;
    if (stoppedByHand.has(name)) say(name, COLORS[name], "⏹  остановлен (npm run up -- " + name + " — запустить снова)");
    else say(name, COLORS[name], `💥 сервис упал (код ${code}). Запустить снова: npm run up -- ${name}`);
  });
}

function stopService(name: ServiceName) {
  return new Promise<void>(resolve => {
    const child = children.get(name);
    if (!child) return resolve();
    stoppedByHand.add(name);
    child.once("exit", () => resolve());
    child.kill("SIGTERM");
  });
}

async function healthy(name: ServiceName, timeoutMs = 30_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const ok = await fetch(`http://localhost:${PORTS[name]}/health`, { signal: AbortSignal.timeout(1000) }).then(r => r.ok).catch(() => false);
    if (ok) return true;
    await new Promise(r => setTimeout(r, 300));
  }
  return false;
}

// 3. Пульт управления на порту 4099 (им пользуются npm run stop/up/status и gateway: POST /api/test/services/…)
const control = http.createServer(async (req, res) => {
  const [, action, name] = (req.url ?? "").split("/") as [string, string, ServiceName];
  const reply = (status: number, body: unknown) => { res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" }); res.end(JSON.stringify(body)); };
  if (action === "status") return reply(200, ORDER.map(n => ({ name: n, port: PORTS[n], running: children.has(n) })));
  if (action === "shutdown") { reply(200, { ok: true }); return shutdown(); }
  if (!ORDER.includes(name)) return reply(404, { error: `Нет такого сервиса. Есть: ${ORDER.join(", ")}` });
  if (action === "stop") {
    await stopService(name);
    return reply(200, { name, running: false });
  }
  if (action === "start") {
    if (!children.has(name)) startService(name);
    const ok = await healthy(name, 20_000);
    return reply(ok ? 200 : 500, { name, running: ok });
  }
  reply(400, { error: "stop, start или status" });
});
control.on("error", () => runnerSay(`⚠️ Порт пульта ${RUNNER_PORT} занят — npm run stop/up работать не будут (может, medbook-ms уже запущен в другом окне?)`));
control.listen(RUNNER_PORT);

function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  runnerSay("Останавливаю все сервисы…");
  for (const c of children.values()) c.kill("SIGTERM");
  setTimeout(() => process.exit(0), 500);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

// 4. Запускаем всё и ждём, пока gateway скажет «все поднялись»
runnerSay(`Запускаю ${ORDER.length} сервисов${BUGS ? " · ⚠️ РЕЖИМ С БАГАМИ (BUGS=1)" : ""}${process.env.KAFKA_BROKERS ? ` · Kafka: ${process.env.KAFKA_BROKERS}` : ""}…`);
for (const name of ORDER) startService(name);
const until = Date.now() + 60_000;
while (Date.now() < until) {
  const ok = await fetch(`http://localhost:${PORTS.gateway}/api/health`, { signal: AbortSignal.timeout(1000) }).then(r => r.ok).catch(() => false);
  if (ok) break;
  await new Promise(r => setTimeout(r, 500));
}
runnerSay("──────────────────────────────────────────────────────────────");
runnerSay(`✅ MedBook (микросервисы) готов:  http://localhost:${PORTS.gateway}`);
runnerSay(`   Статус сервисов:              http://localhost:${PORTS.gateway}/services`);
runnerSay(`   События (брокер):             http://localhost:${PORTS.gateway}/events`);
runnerSay(`   Swagger всех сервисов:        http://localhost:${PORTS.gateway}/api/docs`);
runnerSay("   Остановить всё: Ctrl+C. Уронить один сервис: npm run stop -- notifications");
runnerSay("──────────────────────────────────────────────────────────────");
