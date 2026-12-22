// Обновления в реальном времени через WebSocket: ws://localhost:3000/api/ws
//
// Обычный HTTP: браузер спросил — сервер ответил. Узнать о новом можно только переспрашивая (polling).
// WebSocket: соединение остаётся открытым, и СЕРВЕР сам присылает сообщения, когда что-то случилось.
// Кто подключился, сервер узнаёт по cookie token (браузер прикладывает её к запросу на подключение).
//
// Сообщения сервера (JSON):
//   { "type": "hello", "userId": 1 }                                  — подключились
//   { "type": "notification", "text": "…", "link": "/studies/5" }     — новое уведомление (колокольчик)
//   { "type": "payment", "appointmentId": 12, "status": "paid" }      — оплата подтверждена/отклонена
//   { "type": "sms", "appointmentId": 12, "status": "sent" }          — статус SMS-подтверждения
// Колокольчик всё равно раз в 15 секунд переспрашивает сервер — на случай, если соединение оборвалось.
import type { Server } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import { userFromToken } from "./auth.js";

const sockets = new Map<number, Set<WebSocket>>();

function tokenFromCookie(header: string | undefined) {
  const m = (header ?? "").match(/(?:^|;\s*)token=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : undefined;
}

export function attachRealtime(server: Server) {
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    if (!req.url?.startsWith("/api/ws")) return socket.destroy();
    const user = userFromToken(tokenFromCookie(req.headers.cookie));
    if (!user) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n");
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, ws => {
      const set = sockets.get(user.id) ?? new Set();
      set.add(ws);
      sockets.set(user.id, set);
      ws.on("close", () => set.delete(ws));
      ws.send(JSON.stringify({ type: "hello", userId: user.id }));
    });
  });
}

export function push(userId: number | null | undefined, message: Record<string, unknown>) {
  if (!userId) return;
  for (const ws of sockets.get(userId) ?? []) if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
}
