// Страница http://localhost:4000/services — «пульт тестировщика»: какие сервисы живы, версии, порты,
// ссылки на Swagger, кнопки «Остановить» / «Запустить» (работают, если всё запущено через npm start).
export const servicesPage = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Сервисы MedBook</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 1100px; margin: 0 auto; padding: 16px; background: #f4f6f9; color: #1d2433; }
  h1 { color: #0b5cad; margin-bottom: 4px; } .muted { color: #5b6475; }
  table { width: 100%; border-collapse: collapse; background: #fff; border-radius: 8px; overflow: hidden; }
  th, td { padding: 8px 10px; border-bottom: 1px solid #e3e7ee; text-align: left; vertical-align: top; }
  th { background: #eef3f8; }
  .up { color: #0a7d55; font-weight: 600; } .down { color: #b00020; font-weight: 600; }
  button { padding: 4px 10px; cursor: pointer; } a { color: #0b5cad; }
  .links a { margin-right: 14px; } small { color: #5b6475; }
  @media (max-width: 700px) { td:nth-child(3), th:nth-child(3) { display: none; } }
</style></head>
<body>
<h1>Сервисы MedBook</h1>
<p class="muted">Обновляется каждые 2 секунды. Статус берётся из <code>GET /health</code> каждого сервиса.</p>
<p class="links"><a href="/">← Сайт</a><a href="/events">События (брокер)</a><a href="/api/docs">Swagger всех сервисов</a><a href="/mail">Почта MedMail</a></p>
<p id="runner" class="muted"></p>
<table aria-label="Сервисы">
  <thead><tr><th>Сервис</th><th>Статус</th><th>Что делает</th><th>Версия</th><th>Порт</th><th>Работает</th><th></th></tr></thead>
  <tbody id="rows"><tr><td colspan="7">Загрузка…</td></tr></tbody>
</table>
<h2>Найти запрос по X-Request-Id</h2>
<form id="find"><label>Номер запроса <input id="rid" placeholder="например, 9f2c1a7b" size="24"></label> <button>Найти</button></form>
<table aria-label="Логи запроса"><tbody id="logs"></tbody></table>
<script>
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const ago = s => s == null ? "—" : s < 60 ? s + " с" : Math.floor(s / 60) + " мин";
async function load() {
  const r = await fetch("/api/test/services").then(r => r.json()).catch(() => null);
  if (!r) return;
  document.getElementById("runner").textContent = r.runner
    ? "Запущено через npm start: можно останавливать и запускать сервисы кнопками."
    : "Пульт npm start не найден (например, запуск в Docker). Останавливать: docker compose stop <сервис>.";
  document.getElementById("rows").innerHTML = r.services.map(s => \`<tr data-testid="service-row" data-service="\${s.name}">
    <td><b>\${s.name}</b>\${s.name !== "gateway" ? \`<br><small><a href="http://localhost:\${s.port}/docs" target="_blank">Swagger</a> · <a href="http://localhost:\${s.port}/health" target="_blank">health</a></small>\` : ""}</td>
    <td class="\${s.up ? "up" : "down"}" data-testid="service-status">\${s.up ? "здоров" : "упал"}\${s.error ? "<br><small>" + esc(s.error) + "</small>" : ""}</td>
    <td>\${esc(s.description)}</td><td>\${esc(s.version ?? "—")}</td><td>\${s.port}</td><td>\${ago(s.uptimeSec)}</td>
    <td>\${r.runner && s.name !== "gateway" ? (s.up ? \`<button onclick="act('\${s.name}','stop')">Остановить</button>\` : \`<button onclick="act('\${s.name}','start')">Запустить</button>\`) : ""}</td></tr>\`).join("");
}
async function act(name, action) { await fetch(\`/api/test/services/\${name}/\${action}\`, { method: "POST" }); setTimeout(load, 300); }
document.getElementById("find").addEventListener("submit", async e => {
  e.preventDefault();
  const id = document.getElementById("rid").value.trim();
  const r = await fetch("/api/test/logs?requestId=" + encodeURIComponent(id)).then(r => r.json());
  document.getElementById("logs").innerHTML = r.logs.map(l => \`<tr><td><small>\${esc(l.at.slice(11, 23))}</small></td><td><b>\${esc(l.service)}</b></td><td>\${esc(l.message)}</td></tr>\`).join("")
    || "<tr><td>Ничего не нашлось</td></tr>";
});
load(); setInterval(load, 2000);
</script>
</body></html>`;
