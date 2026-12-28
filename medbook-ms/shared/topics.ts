// Топики — «ленты» событий в брокере. Кто пишет и кто читает — в contracts/README.md
export const TOPICS = {
  users: "medbook.users",                 // auth → clinic, cardio, notifications: user.created, user.updated
  appointments: "medbook.appointments",   // clinic → notifications: appointment.created, appointment.cancelled
  payments: "medbook.payments",           // payments → clinic, notifications: payment.created/succeeded/failed
  studies: "medbook.studies",             // cardio → notifications: study.signed
  notifications: "medbook.notifications", // все → notifications: команды email.send, bell.send
  sms: "medbook.sms",                     // notifications → clinic: sms.status
  labResults: "lab.results",              // алхимическая лаборатория (снаружи) → cardio
  labDlq: "lab.results.dlq",              // cardio: сообщения, которые не смогли обработать
} as const;

export const ALL_TOPICS = Object.values(TOPICS);

// Конверт события: одинаковый у всех событий. Формат — contracts/events/event-envelope.schema.json
export type Envelope<T = Record<string, any>> = {
  eventId: string;        // уникальный id — по нему получатель отсеивает повторы
  type: string;           // что случилось: appointment.created
  occurredAt: string;     // когда (ISO)
  source: string;         // какой сервис отправил
  correlationId: string | null; // X-Request-Id запроса, из-за которого появилось событие
  data: T;
};
