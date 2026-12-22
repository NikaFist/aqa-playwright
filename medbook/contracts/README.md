# Контракты интеграций

Контракт — договорённость о формате данных между двумя системами: какие поля, каких типов, что обязательно.
Здесь он записан в формате **JSON Schema** — его понимают библиотеки проверки (например, `ajv`).

| Файл | Что описывает | Кто отправляет → кто получает |
|---|---|---|
| `event-envelope.schema.json` | «Конверт» любого события MedBook в Kafka | MedBook → другие сервисы |
| `appointment-event.schema.json` | `data` событий `appointment.created` / `appointment.cancelled` (топик `medbook.appointments`) | MedBook → … |
| `study-signed.schema.json` | `data` события `study.signed` (топик `medbook.studies`) | MedBook → … |
| `lab-result.schema.json` | Сообщение с анализом (топик `lab.results`) | Лаборатория → MedBook |
| `paydemo-webhook.schema.json` | Вебхук оплаты | PayDemo → MedBook |

Зачем тестировщику: если команда поменяет формат (переименует поле, сделает его необязательным),
тест контракта упадёт **до** того, как сломается чужой сервис, который это поле читает. Подробно — тема 24.
