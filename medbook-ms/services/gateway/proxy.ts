// Пересылка запроса в сервис (reverse proxy) — сердце gateway.
//
// Браузер думает, что разговаривает с одним сервером localhost:4000. На самом деле gateway берёт
// запрос, добавляет служебные заголовки и пересылает его нужному сервису, а ответ сервиса
// возвращает браузеру как есть. Так же работают nginx, Kong, AWS API Gateway, Spring Cloud Gateway.
//
// Какие заголовки добавляет gateway:
//   X-Request-Id    — номер запроса (по нему ищут запрос в логах всех сервисов);
//   X-User-Id       — кто вошёл (если токен проверен);
//   X-Forwarded-For — настоящий адрес клиента; X-Caller: gateway — кто позвал сервис.
import http from "node:http";
import net from "node:net";
import type { Request, Response } from "express";
import type { Duplex } from "node:stream";
import { urlOf, BUGS, type ServiceName } from "../../shared/config.ts";
import { log } from "../../shared/log.ts";
import { verifyToken, readToken } from "../../shared/auth.ts";
import { newRequestId } from "../../shared/service.ts";

export function proxy(req: Request, res: Response, service: ServiceName, targetPath: string, requestId: string, userId?: number, prefix?: string) {
  const target = new URL(urlOf(service));
  const headers: http.OutgoingHttpHeaders = { ...req.headers };
  delete headers["x-user-id"];                         // подделать пользователя снаружи нельзя
  headers["x-request-id"] = requestId;
  headers["x-caller"] = "gateway";
  headers["x-forwarded-for"] = req.socket.remoteAddress ?? "";
  headers["x-forwarded-host"] = req.headers.host ?? "";
  if (prefix) headers["x-forwarded-prefix"] = prefix;           // для страниц, у которых gateway поменял адрес (/events)
  if (userId) headers["x-user-id"] = String(userId);

  res.locals.upstream = service;                              // для строки лога: «→ clinic → 201»
  res.locals.userId = userId;
  const upstream = http.request({ hostname: target.hostname, port: target.port, method: req.method, path: targetPath, headers }, answer => {
    res.writeHead(answer.statusCode ?? 502, answer.headers);   // ответ сервиса — как есть
    answer.pipe(res);
  });
  upstream.setTimeout(30_000, () => upstream.destroy(new Error("timeout")));
  upstream.on("error", err => serviceDown(res, service, requestId, err));
  req.pipe(upstream);                                          // тело запроса — как есть (JSON, файл…)
}

// Сервис не отвечает. Правильно — сказать честно и понятно: 503 и какой сервис недоступен.
// Тогда фронтенд покажет нормальное сообщение, а тестировщик сразу видит, кого поднимать
function serviceDown(res: Response, service: ServiceName, requestId: string, err: Error) {
  const timeout = err.message === "timeout";
  log(`${service} не отвечает (${timeout ? "таймаут 30 с" : (err as NodeJS.ErrnoException).code ?? err.message})`, "error");
  if (res.headersSent) return res.destroy();
  if (BUGS) return res.status(500).type("text/plain").send("Internal Server Error");
  res.status(timeout ? 504 : 503).json({
    error: `Сервис «${service}» сейчас недоступен. Попробуйте позже`, service, requestId,
  });
}

// WebSocket (/api/ws): соединение не «запрос-ответ», а открытая труба. Gateway проверяет вход
// и соединяет трубу браузера с трубой сервиса notifications — дальше байты идут напрямую
export function proxyWebSocket(req: http.IncomingMessage, socket: Duplex, head: Buffer) {
  const requestId = newRequestId();
  if (!req.url?.startsWith("/api/ws")) return socket.destroy();
  const v = verifyToken(readToken(req));
  if ("error" in v) {
    socket.write("HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n");
    return socket.destroy();
  }
  const target = new URL(urlOf("notifications"));
  const upstream = net.connect(Number(target.port), target.hostname, () => {
    const lines = [`${req.method} ${req.url} HTTP/1.1`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
    lines.push(`X-Request-Id: ${requestId}`, `X-User-Id: ${v.userId}`, "X-Caller: gateway");
    upstream.write(lines.join("\r\n") + "\r\n\r\n");
    if (head.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
    log(`WebSocket /api/ws → notifications user=${v.userId}`, "info", requestId);
  });
  upstream.on("error", () => { socket.write("HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\n\r\n"); socket.destroy(); });
  socket.on("error", () => upstream.destroy());
}
