// MedMail — тестовый почтовый ящик (как Mailpit, MailHog, Mailosaur на реальных проектах).
// Все письма MedBook попадают сюда, а не к настоящим людям. Его можно открыть в браузере
// (http://localhost:3000/mail) и читать через API — так автотест проверяет письма.
//
// Это «внешний сервис»: у него своя память. Сброс базы MedBook (/api/test/reset) его НЕ чистит —
// как и на проекте. Чистить ящик тест должен сам: DELETE /mail/api/messages
//
// API:
//   POST   /mail/api/send          { to, subject, text, html } — так MedBook отправляет письмо
//   GET    /mail/api/messages?to=anna@medbook.test   — список писем, новые сверху
//   GET    /mail/api/messages/:id                    — письмо целиком + ссылки из него
//   DELETE /mail/api/messages[?to=…]                 — очистить ящик (весь или одного адресата)
import express, { Router } from "express";

type Mail = { id: number; to: string; subject: string; text: string; html: string; createdAt: string };
const inbox: Mail[] = [];
let nextId = 1;

const links = (m: Mail) => [...m.html.matchAll(/href="([^"]+)"/g)].map(x => x[1]);
const short = (m: Mail) => ({ id: m.id, to: m.to, subject: m.subject, createdAt: m.createdAt });
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export const mailService = Router();
mailService.use(express.json());

mailService.post("/api/send", (req, res) => {
  const { to, subject, text, html } = req.body ?? {};
  if (typeof to !== "string" || !to.includes("@") || typeof subject !== "string") return res.status(400).json({ error: "to и subject обязательны" });
  const m: Mail = { id: nextId++, to: to.toLowerCase(), subject, text: String(text ?? ""), html: String(html ?? esc(String(text ?? ""))), createdAt: new Date().toISOString() };
  inbox.push(m);
  if (inbox.length > 500) inbox.shift();
  res.status(201).json({ id: m.id });
});

mailService.get("/api/messages", (req, res) => {
  const to = String(req.query.to ?? "").toLowerCase();
  const list = inbox.filter(m => !to || m.to === to).slice().reverse();
  res.json({ total: list.length, messages: list.slice(0, Number(req.query.limit ?? 50)).map(short) });
});

mailService.get("/api/messages/:id", (req, res) => {
  const m = inbox.find(x => x.id === Number(req.params.id));
  if (!m) return res.status(404).json({ error: "Письмо не найдено" });
  res.json({ ...m, links: links(m) });
});

mailService.delete("/api/messages", (req, res) => {
  const to = String(req.query.to ?? "").toLowerCase();
  for (let i = inbox.length - 1; i >= 0; i--) if (!to || inbox[i].to === to) inbox.splice(i, 1);
  res.status(204).end();
});

// Страницы ящика для человека
const pageShell = (title: string, body: string) => `<!doctype html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title>
<style>body{font-family:system-ui,sans-serif;max-width:900px;margin:0 auto;padding:16px;background:#f6f7f9;color:#222}
h1{color:#7a3db8}table{width:100%;border-collapse:collapse;background:#fff}td,th{padding:8px;border-bottom:1px solid #ddd;text-align:left}
a{color:#7a3db8}.mail{background:#fff;padding:16px;border-radius:8px}.muted{color:#777}</style></head><body>${body}</body></html>`;

mailService.get("/", (req, res) => {
  const to = String(req.query.to ?? "").toLowerCase();
  const list = inbox.filter(m => !to || m.to === to).slice().reverse();
  res.send(pageShell("MedMail — тестовая почта", `<h1>📬 MedMail</h1>
<p class="muted">Тестовая почта: сюда приходят все письма MedBook. Писем: ${list.length}${to ? ` для ${esc(to)} · <a href="/mail">все</a>` : ""}</p>
<form><label>Кому <input name="to" value="${esc(to)}" placeholder="anna@medbook.test"></label> <button>Показать</button></form>
<table aria-label="Письма"><thead><tr><th>Кому</th><th>Тема</th><th>Когда</th></tr></thead><tbody>
${list.map(m => `<tr><td>${esc(m.to)}</td><td><a href="/mail/${m.id}">${esc(m.subject)}</a></td><td>${new Date(m.createdAt).toLocaleString("ru-RU")}</td></tr>`).join("") || `<tr><td colspan="3">Писем нет</td></tr>`}
</tbody></table>`));
});

mailService.get("/:id", (req, res) => {
  const m = inbox.find(x => x.id === Number(req.params.id));
  if (!m) return res.status(404).send(pageShell("Нет письма", "<p>Письмо не найдено. <a href='/mail'>К списку</a></p>"));
  res.send(pageShell(m.subject, `<p><a href="/mail">← Все письма</a></p><div class="mail">
<p class="muted">Кому: ${esc(m.to)} · ${new Date(m.createdAt).toLocaleString("ru-RU")}</p><h2>${esc(m.subject)}</h2>${m.html}</div>`));
});
