# MedBook на микросервисах (medbook-ms)

Это **тот же MedBook**, что в папке `medbook/`: тот же сайт, те же пользователи и пароли, те же сценарии.
Разница — внутри. В `medbook/` весь бэкенд — одна программа (**монолит**). Здесь он разрезан на
несколько маленьких программ — **сервисов**. У каждого свои задачи, своя база и свой порт.

Как в жизни: «приложение выросло, и его разрезали на сервисы». Для тестировщика это значит: больше API-тестов,
асинхронные письма, которые надо дожидаться, и новые баги — «сервис упал», «событие потерялось», «данные разъехались».
Подробно — тема 26 курса.

## Схема

```
                 Браузер / автотесты
                        │  http://localhost:4000
                        ▼
              ┌──────────────────┐   сайт (dist/client), проверка токена,
              │  gateway  :4000  │   X-Request-Id, пересылка /api/* по таблице
              └──────────────────┘
       ┌─────────┬──────┴───┬──────────┬───────────┬──────────┐
       ▼         ▼          ▼          ▼           ▼          ▼
   ┌───────┐ ┌────────┐ ┌────────┐ ┌──────────┐ ┌─────────┐ ┌───────────┐
   │ auth  │ │ clinic │ │ cardio │ │ notifica-│ │payments │ │ assistant │
   │ :4010 │ │ :4020  │ │ :4030  │ │ tions    │ │ :4050   │ │ :4060     │
   │auth.db│ │clinic. │ │cardio. │ │ :4040    │ │payments.│ │ (без базы)│
   │       │ │db      │ │db      │ │notif….db │ │db       │ │           │
   └───┬───┘ └───┬────┘ └───┬────┘ └────┬─────┘ └────┬────┘ └───────────┘
       │         │          │           │            │
       └─────────┴──── события ─────────┴────────────┘
                        ▼
              ┌──────────────────┐   топики medbook.users, medbook.appointments,
              │  broker   :4090  │   medbook.studies, medbook.payments, …
              └──────────────────┘   (или настоящая Kafka в Docker)

   «Чужие» сервисы-заглушки (external): почта MedMail и SMS-шлюз :4080, платёжный провайдер PayDemo :4001
```

| Сервис | Порт | Что делает | Своя база |
|---|---|---|---|
| **gateway** | 4000 | Единая точка входа: сайт, `/api/*` → нужный сервис, проверка токена, X-Request-Id, страница `/services` | — |
| **auth** | 4010 | Пользователи, вход, 2FA, вход через MedID, токены, профиль, админка пользователей | `data/auth.db` |
| **clinic** | 4020 | Целители и записи на приём | `data/clinic.db` |
| **cardio** | 4030 | Крыло сердечных недугов: ЭКГ, медкарты, аппараты, журнал, дашборд, анализы из алхимической алхимической лаборатории | `data/cardio.db` |
| **notifications** | 4040 | Колокольчик, письма, SMS, очередь задач, WebSocket | `data/notifications.db` |
| **payments** | 4050 | Оплата приёма через PayDemo | `data/payments.db` |
| **assistant** | 4060 | ИИ-помощник | — |
| **broker** | 4090 | Брокер событий (простая замена Kafka) | `data/broker.db` |
| **external** | 4080, 4001 | Заглушки «чужих» сервисов: MedMail, SMS-шлюз, PayDemo | в памяти |

**Главные правила микросервисов, которые здесь соблюдены:**
- у каждого сервиса **своя база**. clinic не может прочитать базу auth — только спросить auth по API или получить событие;
- имена и роли пользователей нужны многим, поэтому clinic, cardio и notifications держат **копию** пользователей и обновляют её по событиям `user.created` / `user.updated`;
- сервисы общаются **событиями** через брокер: clinic сообщает «запись создана», notifications сам отправляет письмо и SMS. Если notifications лежит, запись всё равно работает, а письмо придёт после его подъёма.

## Как запустить (пошагово)

Нужен Node.js 22 или новее (`node -v`). Docker не нужен.

1. Открой терминал: **Ctrl+Alt+T**.
2. Перейди в папку и поставь библиотеки (только первый раз):
   ```bash
   cd ~/mentoring-and-me/aqa-playwright/medbook-ms
   npm install
   ```
3. Запусти все сервисы одной командой:
   ```bash
   npm start
   ```
   Первый раз соберётся фронтенд (до минуты). Потом побегут строки с цветными метками `[gateway]`, `[clinic]`, `[notifications]`…
   Жди рамку `✅ MedBook (микросервисы) готов: http://localhost:4000`.
4. Открой в браузере **http://localhost:4000** и войди, например, `anna@medbook.test` / `Anna12345!`.
5. Остановить всё: в этом терминале **Ctrl+C**.

Монолит (`medbook/`, порт 3000) и эту версию (порт 4000) можно держать запущенными одновременно.

**Пользователи и пароли** — те же, что у монолита: [таблица в medbook/README.md](../medbook/README.md#тестовые-пользователи).

## Адреса

| Адрес | Что там |
|---|---|
| http://localhost:4000 | Сайт MedBook |
| http://localhost:4000/services | **Статус сервисов**: здоров/упал, версия, порт, кнопки «Остановить»/«Запустить», поиск по X-Request-Id |
| http://localhost:4000/events | **События**: топики, сообщения, кто сколько не дочитал (lag) — как Kafka UI |
| http://localhost:4000/api/docs | Swagger всех сервисов (переключатель вверху справа) |
| http://localhost:4010/docs … :4090/docs | Swagger каждого сервиса отдельно (порт из таблицы) |
| http://localhost:40NN/health | Здоровье сервиса: версия, порт, время работы, брокер |
| http://localhost:4000/mail | Почта MedMail |
| http://localhost:4001 | PayDemo (форма карты открывается в iframe при оплате) |

## Как «уронить» сервис и поднять

Пока в первом окне работает `npm start`, открой второе окно терминала (Ctrl+Alt+T):

```bash
cd ~/mentoring-and-me/aqa-playwright/medbook-ms
npm run stop -- notifications    # остановить notifications
npm run status                   # кто жив: 🟢 / 🔴
npm run up -- notifications      # запустить снова
npm run stop                     # остановить всё
```

То же — кнопками на странице http://localhost:4000/services и из автотеста:
`POST /api/test/services/notifications/stop`, `POST /api/test/services/notifications/start` (`up` и `start` возвращаются, когда сервис уже отвечает на `/health`).

Что проверить, когда сервис лежит:
- **notifications** — запись к целителю создаётся (201), колокольчик `/api/notifications` отвечает 503, письмо и SMS приходят **после** подъёма;
- **clinic** — gateway отвечает `503 {"error": "Сервис «clinic» сейчас недоступен…", "service": "clinic"}`, медкарта в Крыле сердечных недугов открывается, но без записей к целителю. А сайт этого не показывает: «Мои записи» — вечный спиннер, «Целители» — пусто, без сообщения об ошибке (фронтенд достался от монолита — это находка для баг-репорта, её специально не чинили);
- **auth** — вошедшие пользователи продолжают работать (токен проверяется без auth), а войти заново нельзя;
- **broker** — всё работает, события копятся в таблице `outbox` сервисов и уходят, когда брокер поднимется.

## Как найти запрос по X-Request-Id

Gateway выдаёт каждому запросу номер и передаёт его всем сервисам и в события. Номер виден:
- в DevTools: **F12 → Network** → запрос → **Headers** → заголовок ответа `X-Request-Id`;
- в логе `npm start`: `[req=9f2c1a7b] …`.

Найти все строки по номеру — любым способом:
```bash
npm run logs -- 9f2c1a7b          # из файлов logs/*.log всех сервисов
grep 9f2c1a7b logs/*.log          # то же руками
```
или http://localhost:4000/services → «Найти запрос», или API `GET http://localhost:4000/api/test/logs?requestId=9f2c1a7b`.
В автотесте можно задать свой номер: заголовок запроса `X-Request-Id: moy-test-1`.

## Тестовое API

Всё тестовое API монолита работает так же (`/api/test/reset`, `login-as`, `settings`, `flags`, `jobs`, `kafka/messages`, `kafka/publish`, `studies/:id/age`). Новое:

| Запрос | Что делает |
|---|---|
| `POST /api/test/reset` (или `npm run reset`) | Сбросить данные **во всех** сервисах: брокер → auth → остальные. Почту и SMS не чистит (это «чужие» сервисы) |
| `GET /api/test/services` | Статус всех сервисов |
| `POST /api/test/services/:name/stop` · `/start` | Уронить / поднять сервис (работает при запуске через `npm start`) |
| `GET /api/test/logs?requestId=…` | Логи всех сервисов по X-Request-Id |
| `GET /api/test/broker/groups` | Читатели брокера и их отставание (lag) |
| `POST /api/test/broker/rewind {"group":"notifications","topic":"medbook.appointments","count":1}` | Повторная доставка: читатель получит последнее сообщение ещё раз |

Контракты (OpenAPI сервисов и форматы событий) — папка [`contracts/`](contracts/README.md).

## Docker: каждый сервис в своём контейнере

```bash
docker compose up --build           # собрать и запустить, открыть http://localhost:4000
docker compose stop notifications   # уронить сервис
docker compose start notifications  # поднять
docker compose logs -f clinic       # логи одного сервиса
docker compose down                 # остановить всё
```
В Docker кнопки «Остановить» на `/services` и `POST /api/test/services/…` не работают (нет пульта `npm start`) — используйте `docker compose stop`.

**Настоящая Kafka** вместо встроенного брокера:
```bash
docker compose --profile kafka up -d kafka          # Kafka на localhost:9092
KAFKA_BROKERS=localhost:9092 npm start              # сервисы на компьютере пишут и читают Kafka
docker compose --profile kafka down                 # остановить Kafka
```
или всё в Docker: `KAFKA_BROKERS=kafka:19092 docker compose --profile kafka up --build`.
В режиме Kafka не работает перемотка `POST /api/test/broker/rewind`, а после перезапуска сервиса Kafka отдаёт ему топики через несколько секунд.

## Переменные окружения

| Переменная | Что делает |
|---|---|
| `BUGS=1` (или `npm run start:bugs`) | Режим с багами микросервисов. Какие — `../СПОЙЛЕРЫ/баги-микросервисы.md` (не открывайте раньше времени) |
| `KAFKA_BROKERS=localhost:9092` | Настоящая Kafka вместо встроенного брокера |
| `ENV_NAME=stage` | Название окружения — плашка в шапке |
| `FEATURES="onlinePayments=false,smsNotifications=false"` | Выключить фичи |
| `SHARED_STAND=1` | Общий стенд: сброс запрещён, «коллеги» каждые 5 секунд создают данные через API |
| `QUEUE_DELAY_MS=0` · `AI_DELAY_MS=0` | Очередь писем без задержки · ИИ отвечает сразу |
| `TOKEN_TTL_SECONDS=10` | Короткая жизнь токена |
| `STAND_AUTH=stand:Stand12345` | Закрытый стенд (Basic Auth на gateway) |
| `JWT_SECRET` | Общий секрет токенов (одинаковый у всех сервисов) |
| `AUTH_URL`, `CLINIC_URL`, … `BROKER_URL` | Адреса сервисов (в Docker: `http://clinic:4020`) |
| `ENABLE_TEST_API=0` | Выключить тестовое API |

## Что внутри

```
medbook-ms/
├── client/            фронтенд — копия medbook/client (тот же сайт)
├── services/          сервисы, у каждого index.ts — точка входа
│   ├── gateway/       routes.ts — таблица маршрутов, proxy.ts — пересылка, status.ts — здоровье сервисов
│   ├── broker/        встроенный брокер событий
│   ├── auth/ clinic/ cardio/ notifications/ payments/ assistant/ external/
├── shared/            общее для всех сервисов: service.ts (заготовка сервиса), broker.ts (события),
│                      log.ts (логи с X-Request-Id), auth.ts (проверка токена), users.ts (копия пользователей), db.ts
├── contracts/         OpenAPI сервисов и JSON Schema событий
├── scripts/           run.ts — npm start и пульт; ctl.ts — stop/up/status/reset/logs
├── data/  logs/       появляются после запуска: базы сервисов и логи
├── Dockerfile, docker-compose.yml
```

Чего пока нет: ИИ-агента (новая часть монолита к теме 27) — в medbook-ms он ещё не перенесён.
