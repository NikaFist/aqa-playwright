// Клиент брокера событий: отправить событие (publish) и подписаться на топик (subscribe).
//
// Два режима, код сервисов в них одинаковый:
//   - по умолчанию — встроенный брокер (сервис broker, порт 4090). Работает без Docker;
//   - KAFKA_BROKERS=localhost:9092 — настоящая Kafka (docker compose --profile kafka up -d kafka).
//
// Как устроено (так же, как в Kafka):
//   - сообщения в топике лежат по порядку, у каждого номер — offset;
//   - у каждого читателя (группы, group) брокер помнит, до какого номера он дочитал;
//   - читатель обработал сообщение → «коммитит» offset. Упал до коммита → получит сообщение ещё раз.
//   Поэтому получатель должен уметь отсеять повтор (dedup по eventId) — это и есть идемпотентность.
import crypto from "node:crypto";
import { Kafka, logLevel, Partitioners, type Producer } from "kafkajs";
import { urlOf } from "./config.ts";
import { context, currentRequestId, log } from "./log.ts";
import type { Db } from "./db.ts";
import { ALL_TOPICS, type Envelope } from "./topics.ts";

const BROKER_URL = urlOf("broker");
const KAFKA_BROKERS = (process.env.KAFKA_BROKERS ?? "").split(",").map(s => s.trim()).filter(Boolean);
export const brokerMode = KAFKA_BROKERS.length ? "kafka" : "builtin";
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

let SERVICE = "?";
let outboxDb: Db | null = null;
export const consumers: { group: string; topics: string[]; connected: boolean; processed: number; lastError: string | null }[] = [];

// ======================= ОТПРАВКА =======================

// Событие НЕ уходит в брокер прямо отсюда. Сначала оно записывается в таблицу outbox своей базы,
// потом отдельный цикл (relay) отправляет его. Брокер лежит → событие ждёт в outbox и уйдёт позже.
export function publish(topic: string, type: string, key: string | number | null, data: Record<string, unknown>) {
  const envelope: Envelope = {
    eventId: crypto.randomUUID(), type, occurredAt: new Date().toISOString(),
    source: SERVICE, correlationId: currentRequestId() ?? null, data,
  };
  publishRaw(topic, key, envelope);
  log(`событие ${type} → ${topic} (eventId ${envelope.eventId.slice(0, 8)})`);
  return envelope;
}

// Отправить сообщение «как есть», без конверта (например, в топик мёртвых писем lab.results.dlq)
export function publishRaw(topic: string, key: string | number | null, value: unknown) {
  if (!outboxDb) throw new Error("Брокер не подключён: вызовите startBroker(db) при запуске сервиса");
  outboxDb.prepare("INSERT INTO outbox (topic, key, value, created_at) VALUES (?, ?, ?, ?)")
    .run(topic, key === null ? null : String(key), typeof value === "string" ? value : JSON.stringify(value), new Date().toISOString());
  void flushOutbox();
}

let producer: Producer | null = null;
let kafka: Kafka | null = null;
let flushing = false;

async function flushOutbox() {
  if (flushing || !outboxDb) return;
  flushing = true;
  try {
    for (;;) {
      const row = outboxDb.prepare("SELECT * FROM outbox ORDER BY id LIMIT 1").get() as
        { id: number; topic: string; key: string | null; value: string } | undefined;
      if (!row) break;
      if (producer) {
        await producer.send({ topic: row.topic, messages: [{ key: row.key, value: row.value }] });
      } else {
        const res = await fetch(`${BROKER_URL}/publish`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ topic: row.topic, key: row.key, value: row.value, source: SERVICE }),
          signal: AbortSignal.timeout(3000),
        });
        if (!res.ok) throw new Error(`брокер ответил ${res.status}`);
      }
      outboxDb.prepare("DELETE FROM outbox WHERE id = ?").run(row.id);
    }
  } catch {
    // Брокер недоступен — ничего страшного, событие осталось в outbox. Повторим через секунду
  } finally {
    flushing = false;
  }
}

export const outboxPending = () =>
  outboxDb ? (outboxDb.prepare("SELECT COUNT(*) AS n FROM outbox").get() as { n: number }).n : 0;

// ======================= ПОЛУЧЕНИЕ =======================

export type Message = { topic: string; key: string | null; offset: number; raw: string; value: unknown; envelope: Envelope | null };
type Handler = (m: Message) => void | Promise<void>;

export type SubscribeOptions = {
  group: string;            // имя читателя. Обычно = имя сервиса
  topics: string[];
  handler: Handler;
  db?: Db;                  // где хранить processed_events для отсева повторов
  dedup?: boolean;          // отсеивать повторы по eventId (по умолчанию да)
  startFromLatest?: boolean; // при старте пропустить всё, что пришло, пока сервис лежал (так делать НЕ надо)
};

function parse(topic: string, key: string | null, offset: number, raw: string): Message {
  let value: unknown = raw;
  try { value = JSON.parse(raw); } catch { /* не JSON */ }
  const v = value as Partial<Envelope> | null;
  const envelope = v && typeof v === "object" && typeof v.eventId === "string" && typeof v.type === "string" ? v as Envelope : null;
  return { topic, key, offset, raw, value, envelope };
}

// Обработать одно сообщение: отсеять повтор, вызвать обработчик (3 попытки), запомнить eventId
async function handleOne(opts: SubscribeOptions, state: (typeof consumers)[number], m: Message) {
  const requestId = m.envelope?.correlationId || `evt-${m.topic}-${m.offset}`;
  await context.run({ requestId }, async () => {
    const id = m.envelope?.eventId;
    const dedup = opts.dedup !== false && !!opts.db && !!id;
    if (dedup && opts.db!.prepare("SELECT 1 FROM processed_events WHERE event_id = ?").get(id)) {
      log(`повтор события ${m.envelope!.type} (eventId ${id!.slice(0, 8)}) — уже обработано, пропускаю`);
      return;
    }
    for (let attempt = 1; ; attempt++) {
      try {
        await opts.handler(m);
        break;
      } catch (e) {
        state.lastError = (e as Error).message;
        if (attempt >= 3) { log(`не смог обработать ${m.topic}#${m.offset}: ${(e as Error).message} — пропускаю`, "error"); return; }
        await sleep(500 * attempt);
      }
    }
    if (dedup) opts.db!.prepare("INSERT OR IGNORE INTO processed_events (event_id, processed_at) VALUES (?, ?)").run(id, new Date().toISOString());
    state.processed++;
  });
}

export function subscribe(opts: SubscribeOptions) {
  const state = { group: opts.group, topics: opts.topics, connected: false, processed: 0, lastError: null as string | null };
  consumers.push(state);
  if (kafka) void kafkaLoop(opts, state);
  else void builtinLoop(opts, state);
}

// Встроенный брокер: «долгий опрос» (long polling). Спрашиваем «есть новое?» — брокер держит запрос
// до 10 секунд и отвечает, как только появится сообщение. Получили → обработали → закоммитили offset
async function builtinLoop(opts: SubscribeOptions, state: (typeof consumers)[number]) {
  let first = true;
  for (;;) {
    try {
      const q = new URLSearchParams({ group: opts.group, topics: opts.topics.join(","), wait: state.connected ? "10000" : "0", max: "50" });
      if (first && opts.startFromLatest) q.set("reset", "latest");
      const res = await fetch(`${BROKER_URL}/poll?${q}`, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`брокер ответил ${res.status}`);
      const { messages } = await res.json() as { messages: { topic: string; key: string | null; offset: number; value: string }[] };
      if (!state.connected) log(`подключился к брокеру: группа ${opts.group}, топики ${opts.topics.join(", ")}`);
      state.connected = true;
      first = false;
      for (const msg of messages) {
        await handleOne(opts, state, parse(msg.topic, msg.key, msg.offset, msg.value));
        await fetch(`${BROKER_URL}/commit`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ group: opts.group, topic: msg.topic, offset: msg.offset }),
        });
      }
    } catch (e) {
      if (state.connected) log(`потерял связь с брокером: ${(e as Error).message}`, "warn");
      state.connected = false;
      await sleep(1000);
    }
  }
}

// Настоящая Kafka: то же самое делает библиотека kafkajs
async function kafkaLoop(opts: SubscribeOptions, state: (typeof consumers)[number]) {
  // startFromLatest: новая группа при каждом запуске + чтение «с конца» → всё, что пришло, пока сервис лежал, пропадёт
  // В Kafka у одной группы все участники должны читать одни и те же топики, поэтому к имени группы
  // добавляем топики: clinic.medbook.users и clinic.medbook.payments_medbook.sms — две разные группы
  const stable = `${opts.group}.${opts.topics.join("_")}`;
  const groupId = opts.startFromLatest ? `${stable}-${Date.now()}` : stable;
  // Короткие таймауты: после перезапуска сервиса Kafka быстрее отдаёт ему топики (по умолчанию ждёт до 30 с)
  const consumer = kafka!.consumer({ groupId, sessionTimeout: 6000, rebalanceTimeout: 6000, heartbeatInterval: 500, maxWaitTimeInMs: 500 });
  await consumer.connect();
  for (const topic of opts.topics) await consumer.subscribe({ topic, fromBeginning: !opts.startFromLatest });
  state.connected = true;
  kafkaConsumers.push(consumer);
  // autoCommitThreshold: 1 — коммитить offset после КАЖДОГО сообщения (по умолчанию kafkajs копит их до 5 секунд)
  await consumer.run({
    autoCommitThreshold: 1,
    eachMessage: async ({ topic, message }) =>
      handleOne(opts, state, parse(topic, message.key?.toString() ?? null, Number(message.offset), message.value?.toString() ?? "")),
  });
}

const kafkaConsumers: { disconnect: () => Promise<void> }[] = [];

// Вызвать один раз при запуске сервиса
export async function startBroker(service: string, db: Db | null) {
  SERVICE = service;
  outboxDb = db;
  if (KAFKA_BROKERS.length) {
    process.env.KAFKAJS_NO_PARTITIONER_WARNING = "1";
    kafka = new Kafka({ clientId: service, brokers: KAFKA_BROKERS, logLevel: logLevel.NOTHING, retry: { retries: 10 } });
    const admin = kafka.admin();
    await admin.connect();
    await admin.createTopics({ topics: ALL_TOPICS.map(topic => ({ topic, numPartitions: 1 })) });
    await admin.disconnect();
    if (db) {
      producer = kafka.producer({ createPartitioner: Partitioners.DefaultPartitioner });
      await producer.connect();
    }
    log(`Kafka: подключено к ${KAFKA_BROKERS.join(", ")}`);
    // Сервис останавливают (Ctrl+C, npm run stop) — сначала аккуратно отключаемся от Kafka: она запомнит offset
    process.once("SIGTERM", async () => {
      await Promise.race([Promise.all(kafkaConsumers.map(c => c.disconnect().catch(() => {}))), sleep(3000)]);
      process.exit(0);
    });
  }
  if (db) setInterval(() => void flushOutbox(), 1000).unref();
}
