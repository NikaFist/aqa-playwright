// События и Kafka.
//
// Kafka — «почта между сервисами». Сервис пишет сообщение в ТОПИК (именованная лента сообщений),
// другие сервисы читают его, когда им удобно. Отправитель не ждёт получателя и не знает, кто читает.
// Сообщения в топике лежат по порядку (у каждого — номер, offset) и не удаляются после чтения.
//
// Что MedBook пишет в Kafka (исходящие события):
//   medbook.appointments — appointment.created, appointment.cancelled
//   medbook.payments     — payment.succeeded, payment.failed
//   medbook.studies      — study.signed
// Что MedBook читает (входящие):
//   lab.results          — результаты анализов из алхимической алхимической алхимической лаборатории → медкарта пациента
//   плохое сообщение     → lab.results.dlq («мёртвые письма»: что не смогли обработать и почему)
//
// Формат любого события (конверт):
//   { "eventId": "…uuid…", "type": "study.signed", "occurredAt": "2026-12-22T10:00:00.000Z", "source": "medbook", "data": { … } }
// Описание форматов (контракты) — medbook/contracts/
//
// Режимы:
//   KAFKA_BROKERS=localhost:9092 — настоящая Kafka (docker compose --profile kafka up -d kafka)
//   не задано                     — встроенная замена: те же топики в памяти процесса. Всё работает и без Docker
//
// Для тестов (тестовое API):
//   GET  /api/test/kafka/messages?topic=medbook.studies — что MedBook отправил/получил (в обоих режимах)
//   POST /api/test/kafka/publish { topic: "lab.results", key, value } — положить сообщение во входящий топик
import crypto from "node:crypto";
import { Kafka, logLevel, Partitioners, type Producer, type Consumer } from "kafkajs";
import { db, type Patient } from "../db.js";
import { audit } from "../clinic.js";
import { now } from "../dates.js";

export const TOPICS = {
  appointments: "medbook.appointments",
  payments: "medbook.payments",
  studies: "medbook.studies",
  labResults: "lab.results",
  labDlq: "lab.results.dlq",
} as const;

type Logged = { topic: string; key: string | null; value: unknown; direction: "out" | "in"; at: string };
const log: Logged[] = [];
const remember = (m: Logged) => { log.push(m); if (log.length > 1000) log.shift(); };
export const kafkaLog = (topic?: string) => log.filter(m => !topic || m.topic === topic);
export const clearKafkaLog = () => { log.length = 0; };

const BROKERS = (process.env.KAFKA_BROKERS ?? "").split(",").map(s => s.trim()).filter(Boolean);
export const kafkaState = { mode: BROKERS.length ? "kafka" : "memory", status: BROKERS.length ? "connecting" : "memory", brokers: BROKERS, error: "" };

let producer: Producer | null = null;
let consumer: Consumer | null = null;

async function send(topic: string, key: string | null, value: unknown) {
  remember({ topic, key, value, direction: "out", at: new Date().toISOString() });
  if (!producer) return;
  try {
    await producer.send({ topic, messages: [{ key, value: JSON.stringify(value) }] });
  } catch (e) {
    console.error(`Kafka: не удалось отправить в ${topic}: ${(e as Error).message}`);
  }
}

// Отправить событие. Ошибка Kafka не ломает действие пользователя: запись создана, событие — «как получится».
// На серьёзных проектах так не делают — пишут событие в базу (outbox) и досылают. Хороший вопрос на собеседовании
export function publish(topic: string, type: string, key: string | number, data: Record<string, unknown>) {
  const envelope = { eventId: crypto.randomUUID(), type, occurredAt: new Date().toISOString(), source: "medbook", data };
  void send(topic, String(key), envelope);
}

// ===== Входящее: результаты анализов =====
type LabResult = { resultId: string; mrn: string; test: string; value: number; unit: string; flag?: "low" | "normal" | "high"; takenAt: string };

function labProblem(v: unknown): string | null {
  if (!v || typeof v !== "object") return "сообщение — не JSON-объект";
  const r = v as Record<string, unknown>;
  if (typeof r.resultId !== "string" || !r.resultId) return "нет resultId";
  if (typeof r.mrn !== "string" || !/^MK-\d{6}$/.test(r.mrn)) return "mrn в формате MK-000123";
  if (typeof r.test !== "string" || !r.test.trim()) return "нет названия анализа (test)";
  if (typeof r.value !== "number" || !isFinite(r.value)) return "value — число";
  if (typeof r.unit !== "string" || !r.unit) return "нет единиц (unit)";
  if (r.flag !== undefined && !["low", "normal", "high"].includes(r.flag as string)) return "flag: low, normal или high";
  if (typeof r.takenAt !== "string" || isNaN(Date.parse(r.takenAt))) return "takenAt — дата ISO";
  return null;
}

// Обработать одно сообщение из lab.results. Повтор того же resultId не задваивает (идемпотентность)
export function handleLabMessage(raw: string, key: string | null) {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { value = undefined; }
  remember({ topic: TOPICS.labResults, key, value: value ?? raw, direction: "in", at: new Date().toISOString() });
  const problem = labProblem(value);
  const r = value as LabResult;
  const patient = problem ? undefined : db.prepare("SELECT * FROM patients WHERE mrn = ?").get(r.mrn) as Patient | undefined;
  const reason = problem ?? (patient ? null : `пациент ${r.mrn} не найден`);
  if (reason) {
    console.warn(`lab.results: сообщение отклонено (${reason}) → ${TOPICS.labDlq}`);
    void send(TOPICS.labDlq, key, { reason, original: value ?? raw, failedAt: new Date().toISOString() });
    return { ok: false, reason };
  }
  const ins = db.prepare(`INSERT OR IGNORE INTO lab_results (patient_id, external_id, test, value, unit, flag, taken_at, received_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(patient!.id, r.resultId, r.test.trim(), r.value, r.unit, r.flag ?? null, r.takenAt, now());
  if (ins.changes) audit(null, "lab.result", "patient", patient!.id, `${r.test}: ${r.value} ${r.unit}`);
  return { ok: true, duplicate: !ins.changes };
}

// Тестовое API: положить сообщение во входящий топик
export async function publishInbound(topic: string, key: string | null, value: unknown) {
  if (topic !== TOPICS.labResults) return { error: `Входящий топик только один: ${TOPICS.labResults}` };
  const raw = typeof value === "string" ? value : JSON.stringify(value);
  if (producer) {
    // Настоящая Kafka: кладём в топик, а обработает консьюмер — асинхронно, как в жизни
    await producer.send({ topic, messages: [{ key, value: raw }] });
    return { queued: true };
  }
  // Встроенная замена: обработка тоже «потом», через мгновение — чтобы тест учился ждать
  setTimeout(() => handleLabMessage(raw, key), 300);
  return { queued: true };
}

export async function startKafka() {
  if (!BROKERS.length) return;
  process.env.KAFKAJS_NO_PARTITIONER_WARNING = "1";
  const kafka = new Kafka({ clientId: "medbook", brokers: BROKERS, logLevel: logLevel.NOTHING, retry: { retries: 10 } });
  try {
    const admin = kafka.admin();
    await admin.connect();
    await admin.createTopics({ topics: Object.values(TOPICS).map(topic => ({ topic, numPartitions: 1 })) });
    await admin.disconnect();
    producer = kafka.producer({ createPartitioner: Partitioners.DefaultPartitioner });
    await producer.connect();
    consumer = kafka.consumer({ groupId: "medbook" });
    await consumer.connect();
    await consumer.subscribe({ topic: TOPICS.labResults, fromBeginning: false });
    await consumer.run({ eachMessage: async ({ message }) => { handleLabMessage(message.value?.toString() ?? "", message.key?.toString() ?? null); } });
    kafkaState.status = "connected";
    console.log(`Kafka: подключено к ${BROKERS.join(", ")}`);
  } catch (e) {
    kafkaState.status = "error";
    kafkaState.error = (e as Error).message;
    producer = null;
    console.error(`Kafka недоступна (${BROKERS.join(", ")}): ${(e as Error).message}. События — только во встроенном журнале`);
  }
}
