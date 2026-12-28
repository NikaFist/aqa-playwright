// Команды для второго окна терминала (пока в первом работает npm start):
//   npm run stop -- notifications   — остановить один сервис («уронить»)
//   npm run stop                    — остановить всё
//   npm run up -- notifications     — запустить сервис снова
//   npm run status                  — какие сервисы запущены
//   npm run reset                   — сбросить тестовые данные во всех сервисах
//   npm run logs -- 9f2c1a7b        — найти запрос по X-Request-Id во всех логах (папка logs/)
import fs from "node:fs";
import path from "node:path";
import { PORTS, RUNNER_PORT, LOGS_DIR } from "../shared/config.ts";

const [command, arg] = process.argv.slice(2);
const RUNNER = `http://localhost:${RUNNER_PORT}`;
const fail = (text: string) => { console.error(text); process.exit(1); };

async function runner(pathname: string, method = "POST") {
  try {
    const r = await fetch(RUNNER + pathname, { method });
    return { status: r.status, data: await r.json() };
  } catch {
    return fail("Не нашла запущенный npm start (пульт на порту 4099 не отвечает). Сначала: cd medbook-ms && npm start");
  }
}

if (command === "stop") {
  if (!arg) { await runner("/shutdown"); console.log("Все сервисы остановлены"); }
  else { const r = await runner(`/stop/${arg}`); r.status === 200 ? console.log(`Сервис ${arg} остановлен`) : fail(r.data.error); }
} else if (command === "up") {
  if (!arg) fail("Какой сервис запустить? Пример: npm run up -- notifications");
  console.log(`Запускаю ${arg}…`);
  const r = await runner(`/start/${arg}`);
  r.status === 200 ? console.log(`Сервис ${arg} работает`) : fail(r.data.error ?? `Сервис ${arg} не поднялся — смотрите лог в окне npm start`);
} else if (command === "status") {
  const r = await runner("/status", "GET");
  for (const s of r.data as { name: string; port: number; running: boolean }[]) console.log(`${s.running ? "🟢" : "🔴"} ${s.name.padEnd(14)} :${s.port}`);
} else if (command === "reset") {
  const r = await fetch(`http://localhost:${PORTS.gateway}/api/test/reset`, { method: "POST" }).catch(() => null);
  if (!r) fail("Не получилось: gateway не отвечает (npm start запущен?)");
  else if (r.status === 204) console.log("Данные всех сервисов сброшены");
  else fail(`Не получилось: ${(await r.json()).error}`);
} else if (command === "logs") {
  if (!arg) fail("Укажите номер запроса: npm run logs -- 9f2c1a7b");
  const lines: string[] = [];
  for (const f of fs.existsSync(LOGS_DIR) ? fs.readdirSync(LOGS_DIR).filter(f => f.endsWith(".log")) : []) {
    const service = path.basename(f, ".log");
    for (const l of fs.readFileSync(path.join(LOGS_DIR, f), "utf-8").split("\n")) if (l.includes(`[req=${arg}]`)) lines.push(`${l.slice(0, 24)} ${service.padEnd(13)} ${l.slice(25)}`);
  }
  lines.sort();
  console.log(lines.length ? lines.join("\n") : `Строк с [req=${arg}] нет в logs/*.log`);
} else {
  fail("Команды: stop, up, status, reset, logs");
}
