// Колокольчик уведомлений. Новое приходит сразу по WebSocket (server/realtime.ts),
// а раз в 15 секунд он ещё и сам спрашивает сервер (polling) — на случай, если соединение оборвалось
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { api, formatDateTime, type Notification } from "../api";
import { onServerEvent } from "../realtime";

export function Bell() {
  const [data, setData] = useState<{ items: Notification[]; unread: number } | null>(null);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  const load = () => { api<{ items: Notification[]; unread: number }>("/api/notifications").then(setData).catch(() => {}); };
  useEffect(() => {
    load();
    const t = setInterval(load, 15_000);
    const off = onServerEvent("notification", load);
    return () => { clearInterval(t); off(); };
  }, []);
  // Клик мимо — закрыть
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  async function openItem(n: Notification) {
    if (!n.read) await api(`/api/notifications/${n.id}/read`, { method: "POST" });
    setOpen(false);
    load();
    if (n.link) navigate(n.link);
  }
  async function readAll() {
    await api("/api/notifications/read-all", { method: "POST" });
    load();
  }

  const unread = data?.unread ?? 0;
  return (
    <div className="bell" ref={box}>
      <button type="button" className="btn btn-small" aria-label={`Уведомления, непрочитанных: ${unread}`} aria-expanded={open} onClick={() => setOpen(o => !o)}>
        🔔{unread > 0 && <span className="bell-count" data-testid="unread-count">{unread}</span>}
      </button>
      {open && (
        <div className="bell-panel" role="region" aria-label="Уведомления">
          <div className="row between">
            <b>Уведомления</b>
            {unread > 0 && <button type="button" className="btn btn-small" onClick={readAll}>Прочитать все</button>}
          </div>
          {!data?.items.length && <p className="muted">Уведомлений нет</p>}
          <ul>
            {data?.items.map(n => (
              <li key={n.id} className={n.read ? "" : "unread"}>
                <button type="button" onClick={() => openItem(n)}>
                  {n.text}<br /><small className="muted">{formatDateTime(n.createdAt)}</small>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
