// Вход через внешний сервис (OAuth 2.0) — как «Войти через Google».
// Настоящий Google в учебном приложении не подключить, поэтому здесь живёт имитация провайдера — «MedID».
// По-честному это был бы отдельный сервер; у нас он живёт в сервисе auth под адресом /oauth.
//
// Шаги (authorization code flow — самый частый вариант):
// 1. Кнопка «Войти через MedID» → GET /api/auth/oauth/start. MedBook запоминает случайный state в cookie
//    и перекидывает браузер на провайдера: /oauth/authorize?client_id=…&redirect_uri=…&state=…
// 2. На странице провайдера пользователь входит и жмёт «Разрешить» (или «Отмена»).
// 3. Провайдер возвращает браузер в MedBook: /api/auth/oauth/callback?code=…&state=…
//    (при отмене — ?error=access_denied&state=…)
// 4. MedBook сверяет state (защита от подделки), меняет одноразовый code на данные пользователя
//    (POST /oauth/token с секретом клиента) и выдаёт свой обычный токен в cookie.
//
// Аккаунты провайдера (у MedID свои пароли, не как в MedBook):
//   anna@medbook.test      / MedId12345!  — уже есть в MedBook → войдёт как Анна
//   new.patient@medid.test / MedId12345!  — в MedBook нет → при первом входе создастся пациент
//   blocked@medbook.test   / MedId12345!  — заблокирован в MedBook → вход не пустят
import { Router, type Request } from "express";
import express from "express";
import crypto from "node:crypto";

export const CLIENT_ID = "medbook";
export const CLIENT_SECRET = "medbook-client-secret";
const CALLBACK_PATH = "/api/auth/oauth/callback";

const ACCOUNTS = [
  { email: "anna@medbook.test", password: "MedId12345!", name: "Анна Петрова" },
  { email: "new.patient@medid.test", password: "MedId12345!", name: "Дарья Новикова" },
  { email: "blocked@medbook.test", password: "MedId12345!", name: "Пётр Заблокирован" },
];

// Выданные коды: живут 60 секунд и годятся один раз
const codes = new Map<string, { email: string; name: string; redirectUri: string; until: number }>();
export const clearOauthCodes = () => codes.clear();

export const callbackUrl = (req: Request) => `${req.protocol}://${req.get("host")}${CALLBACK_PATH}`;

// Провайдер возвращает пользователя только на заранее известный адрес (иначе код утащат на чужой сайт)
function redirectAllowed(uri: unknown): uri is string {
  if (typeof uri !== "string") return false;
  try {
    const u = new URL(uri);
    return ["localhost", "127.0.0.1"].includes(u.hostname) && u.pathname === CALLBACK_PATH;
  } catch { return false; }
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function page(params: { redirectUri: string; state: string; email?: string; error?: string }) {
  const hidden = (n: string, v: string) => `<input type="hidden" name="${n}" value="${esc(v)}">`;
  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>MedID — вход</title>
<style>
  body { font-family: system-ui, sans-serif; background: #eef3f8; margin: 0; display: grid; place-items: center; min-height: 100vh; }
  main { background: #fff; padding: 28px; border-radius: 12px; width: min(360px, calc(100vw - 32px)); box-shadow: 0 4px 20px #0001; box-sizing: border-box; }
  h1 { margin: 0 0 4px; color: #0b5cad; } p { color: #444; }
  label { display: block; margin: 12px 0 4px; } input:not([type=hidden]) { width: 100%; padding: 8px; box-sizing: border-box; }
  .row { display: flex; gap: 8px; margin-top: 18px; } button { flex: 1; padding: 10px; cursor: pointer; }
  .main { background: #0b5cad; color: #fff; border: 0; border-radius: 6px; } .error { color: #b00020; }
</style></head>
<body><main>
  <h1>MedID</h1>
  <p>Приложение <b>MedBook</b> просит доступ к вашему имени и email.</p>
  <form method="post" action="/oauth/authorize">
    ${hidden("redirect_uri", params.redirectUri)}${hidden("state", params.state)}
    <label for="email">Email MedID</label>
    <input id="email" name="email" type="email" autocomplete="username" value="${esc(params.email ?? "")}">
    <label for="password">Пароль MedID</label>
    <input id="password" name="password" type="password" autocomplete="current-password">
    ${params.error ? `<p role="alert" class="error">${esc(params.error)}</p>` : ""}
    <div class="row">
      <button type="submit" name="decision" value="deny">Отмена</button>
      <button type="submit" name="decision" value="allow" class="main">Разрешить и войти</button>
    </div>
  </form>
</main></body></html>`;
}

export const oauthProvider = Router();
oauthProvider.use(express.urlencoded({ extended: false }));

// Шаг 1: страница входа провайдера
oauthProvider.get("/authorize", (req, res) => {
  const { client_id, redirect_uri, state, response_type } = req.query;
  if (client_id !== CLIENT_ID || response_type !== "code") return res.status(400).send("MedID: неизвестное приложение или response_type");
  if (!redirectAllowed(redirect_uri)) return res.status(400).send("MedID: недопустимый redirect_uri");
  res.send(page({ redirectUri: redirect_uri, state: String(state ?? "") }));
});

// Шаг 2: «Разрешить» или «Отмена»
oauthProvider.post("/authorize", (req, res) => {
  const { redirect_uri, state, email, password, decision } = req.body ?? {};
  if (!redirectAllowed(redirect_uri)) return res.status(400).send("MedID: недопустимый redirect_uri");
  const back = new URL(redirect_uri);
  back.searchParams.set("state", String(state ?? ""));
  if (decision !== "allow") {
    back.searchParams.set("error", "access_denied");
    return res.redirect(302, back.toString());
  }
  const acc = ACCOUNTS.find(a => a.email === String(email ?? "").trim().toLowerCase() && a.password === password);
  if (!acc) return res.status(401).send(page({ redirectUri: redirect_uri, state: String(state ?? ""), email: String(email ?? ""), error: "Неверный email или пароль MedID" }));
  const code = crypto.randomBytes(16).toString("hex");
  codes.set(code, { email: acc.email, name: acc.name, redirectUri: redirect_uri, until: Date.now() + 60_000 });
  back.searchParams.set("code", code);
  res.redirect(302, back.toString());
});

// Шаг 4: обмен кода на данные пользователя. Делает сервер MedBook, не браузер (нужен секрет клиента)
export function exchangeCode(code: unknown, redirectUri: string, clientSecret: unknown) {
  if (clientSecret !== CLIENT_SECRET || typeof code !== "string") return null;
  const c = codes.get(code);
  codes.delete(code); // одноразовый
  if (!c || c.until < Date.now() || c.redirectUri !== redirectUri) return null;
  return { email: c.email, name: c.name };
}

oauthProvider.post("/token", express.json(), (req, res) => {
  const { grant_type, code, redirect_uri, client_id, client_secret } = req.body ?? {};
  if (grant_type !== "authorization_code" || client_id !== CLIENT_ID) return res.status(400).json({ error: "unsupported_grant_type" });
  const info = exchangeCode(code, String(redirect_uri ?? ""), client_secret);
  if (!info) return res.status(400).json({ error: "invalid_grant" });
  res.json({ access_token: crypto.randomBytes(16).toString("hex"), token_type: "Bearer", expires_in: 3600, ...info });
});
