// Сервис broker — простой брокер событий, учебная замена Kafka (порт 4090).
//
// Зачем брокер: сервисы не звонят друг другу на каждое событие. clinic просто кладёт событие
// «appointment.created» в топик, а notifications сам забирает его, когда может. Если notifications
// лежит — событие ждёт в топике и будет обработано после подъёма. Отправитель не ждёт получателя.
//
// Как устроено (как в Kafka, только проще):
//   POST /publish {topic, key, value}       — положить сообщение в топик. Ему дают номер (offset)
//   GET  /poll?group=&topics=&wait=&max=    — «дай новое для группы». Нового нет — брокер держит запрос
//                                             до wait мс и отвечает, как только сообщение появится
//   POST /commit {group, topic, offset}     — «я обработал всё до этого номера»
// Брокер помнит для каждой группы (читателя), до какого номера она дочитала. Поэтому сервис,
// который лежал, после подъёма получит всё пропущенное.
//
// Для тестировщика:
//   http://localhost:4000/events — страница: топики, сообщения, кто сколько не дочитал (lag)
//   GET  /test/messages?topic=medbook.studies — сообщения топика (через gateway: /api/test/kafka/messages)
//   GET  /groups — читатели и их отставание (lag)
//   POST /groups/:group/rewind {topic, count} — «перемотать» читателя назад: он получит сообщения ещё раз
//   POST /reset — очистить всё (вызывает gateway при /api/test/reset)
import express from "express";
import { Kafka, logLevel, Partitioners, type Producer } from "kafkajs";
import { createService } from "../../shared/service.ts";
import { openDb, dbFile } from "../../shared/db.ts";
import { log } from "../../shared/log.ts";
import { ALL_TOPICS, TOPICS } from "../../shared/topics.ts";
import { TEST_API } from "../../shared/config.ts";

const KAFKA_BROKERS = (process.env.KAFKA_BROKERS ?? "").split(",").map(s => s.trim()).filter(Boolean);
const MODE = KAFKA_BROKERS.length ? "kafka" : "builtin";

const db = openDb("broker");
db.exec(`
  CREATE TABLE IF NOT EXISTS messages (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,   -- offset: номер сообщения
    topic      TEXT NOT NULL,
    key        TEXT,
    value      TEXT NOT NULL,                       -- само сообщение (обычно JSON)
    source     TEXT,                                -- какой сервис отправил
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS messages_topic ON messages (topic, id);
  -- До какого номера дочитала каждая группа в каждом топике
  CREATE TABLE IF NOT EXISTS offsets (
    grp    TEXT NOT NULL,
    topic  TEXT NOT NULL,
    offset INTEGER NOT NULL,
    PRIMARY KEY (grp, topic)
  );
`);

const { app, start } = createService("broker", {
  dbFile: dbFile("broker"),
  health: () => ({ mode: MODE, messages: (db.prepare("SELECT COUNT(*) AS n FROM messages").get() as { n: number }).n, groups: groupsInfo() }),
});
app.use(express.json({ limit: "5mb" }));

type Row = { id: number; topic: string; key: string | null; value: string; source: string | null; created_at: string };
const lastPoll = new Map<string, number>();   // группа → когда последний раз спрашивала (жив ли читатель)

// ---------- Ожидание новых сообщений (long polling) ----------
const waiters = new Set<() => void>();
function waitForNew(ms: number) {
  return new Promise<void>(resolve => {
    const done = () => { clearTimeout(timer); waiters.delete(done); resolve(); };
    const timer = setTimeout(done, ms);
    waiters.add(done);
  });
}
const wakeAll = () => { for (const w of [...waiters]) w(); };

function append(topic: string, key: string | null, value: string, source: string | null) {
  const r = db.prepare("INSERT INTO messages (topic, key, value, source, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(topic, key, value, source, new Date().toISOString());
  wakeAll();
  return Number(r.lastInsertRowid);
}

const committed = (group: string, topic: string) =>
  (db.prepare("SELECT offset FROM offsets WHERE grp = ? AND topic = ?").get(group, topic) as { offset: number } | undefined)?.offset ?? 0;
const setOffset = (group: string, topic: string, offset: number) =>
  db.prepare("INSERT INTO offsets (grp, topic, offset) VALUES (?, ?, ?) ON CONFLICT(grp, topic) DO UPDATE SET offset = excluded.offset").run(group, topic, offset);
const lastId = () => (db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'messages'").get() as { seq: number } | undefined)?.seq ?? 0;

function fresh(group: string, topics: string[], max: number) {
  const rows: Row[] = [];
  for (const t of topics) rows.push(...db.prepare("SELECT * FROM messages WHERE topic = ? AND id > ? ORDER BY id LIMIT ?").all(t, committed(group, t), max) as Row[]);
  return rows.sort((a, b) => a.id - b.id).slice(0, max);
}

function groupsInfo() {
  const rows = db.prepare("SELECT * FROM offsets ORDER BY grp, topic").all() as { grp: string; topic: string; offset: number }[];
  return rows.map(r => ({
    group: r.grp, topic: r.topic, committed: r.offset,
    lag: (db.prepare("SELECT COUNT(*) AS n FROM messages WHERE topic = ? AND id > ?").get(r.topic, r.offset) as { n: number }).n,
    online: Date.now() - (lastPoll.get(r.grp) ?? 0) < 15_000,
  }));
}

// ---------- API для сервисов ----------
app.post("/publish", (req, res) => {
  const { topic, key, value, source } = req.body ?? {};
  if (typeof topic !== "string" || !topic || typeof value !== "string") return res.status(400).json({ error: "topic и value (строка) обязательны" });
  const offset = append(topic, key ?? null, value, source ?? null);
  res.status(201).json({ offset });
});

app.get("/poll", async (req, res) => {
  const group = String(req.query.group ?? "");
  const topics = String(req.query.topics ?? "").split(",").filter(Boolean);
  if (!group || !topics.length) return res.status(400).json({ error: "group и topics обязательны" });
  const wait = Math.min(Number(req.query.wait ?? 0) || 0, 30_000);
  const max = Math.min(Number(req.query.max ?? 50) || 50, 500);
  lastPoll.set(group, Date.now());
  // reset=latest — «начать с конца»: всё, что накопилось, группа пропустит
  if (req.query.reset === "latest") for (const t of topics) setOffset(group, t, lastId());
  for (const t of topics) if (!db.prepare("SELECT 1 FROM offsets WHERE grp = ? AND topic = ?").get(group, t)) setOffset(group, t, 0);
  let rows = fresh(group, topics, max);
  const until = Date.now() + wait;
  while (!rows.length && Date.now() < until) {
    await waitForNew(until - Date.now());
    lastPoll.set(group, Date.now());
    rows = fresh(group, topics, max);
  }
  res.json({ messages: rows.map(r => ({ topic: r.topic, key: r.key, offset: r.id, value: r.value })) });
});

app.post("/commit", (req, res) => {
  const { group, topic, offset } = req.body ?? {};
  if (typeof group !== "string" || typeof topic !== "string" || !Number.isInteger(offset)) return res.status(400).json({ error: "group, topic, offset" });
  // offset только растёт: запоздалый коммит старого номера ничего не ломает
  if (offset > committed(group, topic)) setOffset(group, topic, offset);
  res.status(204).end();
});

app.get("/groups", (_req, res) => res.json({ mode: MODE, groups: MODE === "kafka" ? [] : groupsInfo() }));

// ---------- Журнал сообщений (тестовое API, формат как у монолита) ----------
type Logged = { topic: string; key: string | null; value: unknown; direction: "in" | "out"; at: string; offset: number; source: string | null };
const kafkaLog: Logged[] = [];   // в режиме Kafka: что увидел «наблюдатель»
const parse = (s: string) => { try { return JSON.parse(s); } catch { return s; } };

function messages(topic?: string): Logged[] {
  if (MODE === "kafka") return kafkaLog.filter(m => !topic || m.topic === topic);
  const rows = (topic
    ? db.prepare("SELECT * FROM (SELECT * FROM messages WHERE topic = ? ORDER BY id DESC LIMIT 1000) ORDER BY id").all(topic)
    : db.prepare("SELECT * FROM (SELECT * FROM messages ORDER BY id DESC LIMIT 1000) ORDER BY id").all()) as Row[];
  return rows.map(r => ({ topic: r.topic, key: r.key, value: parse(r.value), direction: r.topic === TOPICS.labResults ? "in" : "out", at: r.created_at, offset: r.id, source: r.source }));
}

app.get("/test/messages", (req, res) => res.json({ mode: MODE, messages: messages(req.query.topic as string | undefined) }));

let producer: Producer | null = null;
// Положить сообщение «из алхимической алхимической лаборатории» (входящий топик). Через gateway: POST /api/test/kafka/publish
app.post("/test/publish-inbound", async (req, res) => {
  const { topic, key, value } = req.body ?? {};
  if (topic !== TOPICS.labResults) return res.status(400).json({ error: `Входящий топик только один: ${TOPICS.labResults}` });
  const raw = typeof value === "string" ? value : JSON.stringify(value);
  if (producer) await producer.send({ topic, messages: [{ key: key ? String(key) : null, value: raw }] });
  else append(topic, key ? String(key) : null, raw, "lab");
  res.status(202).json({ queued: true });
});

if (TEST_API) {
  app.post("/groups/:group/rewind", (req, res) => {
    if (MODE === "kafka") return res.status(501).json({ error: "Перемотка — только во встроенном брокере. В Kafka: kafka-consumer-groups.sh --reset-offsets" });
    const topic = String(req.body?.topic ?? ""), count = Number(req.body?.count ?? 1);
    if (!topic || !Number.isInteger(count) || count < 1) return res.status(400).json({ error: "topic и count (целое ≥ 1)" });
    const cur = committed(req.params.group, topic);
    const row = db.prepare("SELECT id FROM messages WHERE topic = ? AND id <= ? ORDER BY id DESC LIMIT 1 OFFSET ?").get(topic, cur, count - 1) as { id: number } | undefined;
    const next = row ? row.id - 1 : 0;
    setOffset(req.params.group, topic, next);
    wakeAll();
    log(`группа ${req.params.group} перемотана в ${topic}: ${cur} → ${next}`);
    res.json({ group: req.params.group, topic, from: cur, to: next });
  });

  app.post("/reset", (_req, res) => {
    // Сообщения удаляем, а номера не сбрасываем: все читатели «дочитали до конца»
    const last = lastId();
    db.exec("DELETE FROM messages");
    db.prepare("UPDATE offsets SET offset = ?").run(last);
    kafkaLog.length = 0;
    res.status(204).end();
  });
}

// ---------- Страница для человека: http://localhost:4000/events ----------
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
app.get("/", (req, res) => {
  const topic = String(req.query.topic ?? "");
  const list = messages(topic || undefined).slice(-100).reverse();
  const counts = MODE === "kafka" ? [] : db.prepare("SELECT topic, COUNT(*) AS n FROM messages GROUP BY topic").all() as { topic: string; n: number }[];
  const prefix = req.get("X-Forwarded-Prefix") ?? "";
  res.send(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>События MedBook</title><meta http-equiv="refresh" content="3">
<style>body{font-family:system-ui,sans-serif;max-width:1100px;margin:0 auto;padding:16px;background:#f6f7f9;color:#222}
h1{color:#8a4b00}table{width:100%;border-collapse:collapse;background:#fff;margin-bottom:16px}td,th{padding:6px 8px;border-bottom:1px solid #ddd;text-align:left;vertical-align:top}
code{font-size:12px;white-space:pre-wrap;word-break:break-all}.muted{color:#777}.bad{color:#b00020;font-weight:600}.ok{color:#0a7d55}a{color:#8a4b00}</style></head><body>
<h1>📨 События (брокер)</h1>
<p class="muted">Режим: ${MODE === "kafka" ? `настоящая Kafka (${esc(KAFKA_BROKERS.join(", "))})` : "встроенный брокер"} · страница обновляется сама каждые 3 секунды ·
<a href="/services">статус сервисов</a></p>
${MODE === "kafka" ? "" : `<h2>Читатели (consumer groups)</h2>
<table aria-label="Читатели"><thead><tr><th>Группа</th><th>Топик</th><th>Дочитала до №</th><th>Не прочитано (lag)</th><th>Онлайн</th></tr></thead><tbody>
${groupsInfo().map(g => `<tr><td>${esc(g.group)}</td><td>${esc(g.topic)}</td><td>${g.committed}</td><td class="${g.lag ? "bad" : ""}">${g.lag}</td><td class="${g.online ? "ok" : "bad"}">${g.online ? "да" : "нет"}</td></tr>`).join("")}
</tbody></table>`}
<h2>Сообщения ${topic ? `топика ${esc(topic)} · <a href="${prefix}/">все</a>` : "(последние 100)"}</h2>
<p>${(counts.length ? counts : ALL_TOPICS.map(t => ({ topic: t, n: "" }))).map(c => `<a href="${prefix}/?topic=${encodeURIComponent(c.topic)}">${esc(c.topic)}</a> ${c.n}`).join(" · ")}</p>
<table aria-label="Сообщения"><thead><tr><th>№</th><th>Топик</th><th>Отправил</th><th>Сообщение</th><th>Когда</th></tr></thead><tbody>
${list.map(m => `<tr><td>${m.offset}</td><td>${esc(m.topic)}</td><td>${esc(m.source)}</td><td><code>${esc(JSON.stringify(m.value, null, 1))}</code></td><td>${new Date(m.at).toLocaleTimeString("ru-RU")}</td></tr>`).join("") || `<tr><td colspan="5">Сообщений нет</td></tr>`}
</tbody></table></body></html>`);
});

start();

// ---------- Режим Kafka: брокер-сервис становится «наблюдателем» ----------
if (MODE === "kafka") {
  void (async () => {
    try {
      process.env.KAFKAJS_NO_PARTITIONER_WARNING = "1";
      const kafka = new Kafka({ clientId: "broker-observer", brokers: KAFKA_BROKERS, logLevel: logLevel.NOTHING, retry: { retries: 10 } });
      const admin = kafka.admin();
      await admin.connect();
      await admin.createTopics({ topics: ALL_TOPICS.map(topic => ({ topic, numPartitions: 1 })) });
      await admin.disconnect();
      producer = kafka.producer({ createPartitioner: Partitioners.DefaultPartitioner });
      await producer.connect();
      const consumer = kafka.consumer({ groupId: `broker-observer-${Date.now()}` });
      await consumer.connect();
      for (const topic of ALL_TOPICS) await consumer.subscribe({ topic, fromBeginning: false });
      await consumer.run({
        eachMessage: async ({ topic, message }) => {
          const value = message.value?.toString() ?? "";
          const v = parse(value);
          kafkaLog.push({ topic, key: message.key?.toString() ?? null, value: v, direction: topic === TOPICS.labResults ? "in" : "out",
            at: new Date().toISOString(), offset: Number(message.offset), source: (v as { source?: string })?.source ?? null });
          if (kafkaLog.length > 2000) kafkaLog.shift();
        },
      });
      log(`Kafka: наблюдаю за топиками на ${KAFKA_BROKERS.join(", ")}`);
    } catch (e) {
      log(`Kafka недоступна: ${(e as Error).message}`, "error");
    }
  })();
}
