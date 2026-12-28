// Подписка на события сервера через WebSocket (/api/ws).
// Одно соединение на вкладку. Компоненты подписываются: onServerEvent("payment", e => …).
// Соединение оборвалось — переподключаемся через 3 секунды.
type Handler = (e: Record<string, unknown>) => void;
const handlers = new Set<{ type: string; fn: Handler }>();
let ws: WebSocket | null = null;
let wanted = false;
let timer: number | undefined;

function open() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/api/ws`);
  ws.onmessage = m => {
    let e: Record<string, unknown>;
    try { e = JSON.parse(m.data); } catch { return; }
    for (const h of handlers) if (h.type === e.type || h.type === "*") h.fn(e);
  };
  ws.onclose = () => { ws = null; if (wanted) timer = window.setTimeout(open, 3000); };
}

export function connectRealtime() { wanted = true; if (!ws) open(); }
export function disconnectRealtime() { wanted = false; clearTimeout(timer); ws?.close(); ws = null; }

export function onServerEvent(type: string, fn: Handler) {
  const h = { type, fn };
  handlers.add(h);
  return () => { handlers.delete(h); };
}
