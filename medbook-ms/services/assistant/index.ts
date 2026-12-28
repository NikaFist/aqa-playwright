// Сервис assistant (порт 4060): ИИ-помощник. Самый простой сервис — без базы и без событий.
// Пример того, что сервис можно выкатывать и масштабировать отдельно (например, когда ИИ тормозит).
import express from "express";
import { createService } from "../../shared/service.ts";
import { assistantRouter } from "./assistant.ts";

const { app, start } = createService("assistant");
app.use(express.json());
app.use("/api/assistant", assistantRouter);
start();
