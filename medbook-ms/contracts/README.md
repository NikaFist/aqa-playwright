# Контракты MedBook на микросервисах

Контракт — договорённость о формате данных между двумя сервисами: какие поля, каких типов, что обязательно.
В микросервисах контрактов много: каждый сервис что-то отдаёт другим. Поменял формат и не предупредил —
сломался чужой сервис. Тест контракта ловит это **до** выкладки.

## API сервисов (OpenAPI) — папка `openapi/`

| Файл | Сервис | Swagger в браузере |
|---|---|---|
| `gateway.yaml` | Всё API через единую точку входа (как у монолита) + тестовое API микросервисов | http://localhost:4000/api/docs |
| `auth.yaml` | auth | http://localhost:4010/docs |
| `clinic.yaml` | clinic | http://localhost:4020/docs |
| `cardio.yaml` | cardio | http://localhost:4030/docs |
| `notifications.yaml` | notifications | http://localhost:4040/docs |
| `payments.yaml` | payments | http://localhost:4050/docs |
| `assistant.yaml` | assistant | http://localhost:4060/docs |
| `broker.yaml` | broker | http://localhost:4090/docs |
| `external.yaml` | MedMail и SMS-шлюз | http://localhost:4080/docs |

Файлы собирает `npm run contracts` (скрипт `scripts/gen-contracts.ts`) из описания API монолита.

## События (JSON Schema) — папка `events/`

Любое событие лежит в «конверте» (`event-envelope.schema.json`), а его содержимое — в поле `data`.

| Топик | Тип события | Формат `data` | Кто отправляет → кто читает |
|---|---|---|---|
| `medbook.users` | `user.created`, `user.updated` | `user-event.schema.json` | auth → clinic, cardio, notifications |
| `medbook.appointments` | `appointment.created`, `appointment.cancelled` | `appointment-event.schema.json` | clinic → notifications |
| `medbook.payments` | `payment.created`, `payment.succeeded`, `payment.failed` | `payment-event.schema.json` | payments → clinic, notifications |
| `medbook.studies` | `study.signed` | `study-signed.schema.json` | cardio → notifications |
| `medbook.notifications` | `email.send`, `bell.send` (команды) | `notification-command.schema.json` | auth, cardio → notifications |
| `medbook.sms` | `sms.status` | `sms-status.schema.json` | notifications → clinic |
| `lab.results` | без конверта | `lab-result.schema.json` | алхимическая лаборатория (снаружи) → cardio |
| `lab.results.dlq` | без конверта: `{ reason, original, failedAt }` | — | cardio: что не смог обработать |

Вебхук PayDemo → payments: `paydemo-webhook.schema.json`.

Посмотреть события вживую: http://localhost:4000/events или `GET /api/test/kafka/messages?topic=medbook.studies`.

## Отличия от контрактов монолита (`medbook/contracts`)

- `source` — имя сервиса (`clinic`, `cardio`…), а не `medbook`;
- в конверте новое обязательное поле `correlationId` — X-Request-Id запроса, по нему событие находят в логах;
- в `study.signed` добавлены `patientUserId` и `assignedTo` — чтобы notifications знал, кого уведомить, не спрашивая cardio.
