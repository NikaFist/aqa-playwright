// Страница смотрителя «Интеграции»: фичи, Kafka, очередь фоновых задач (письма, SMS)
import { Fragment, useEffect, useState } from "react";
import { api, ApiError } from "../api";
import { useToast } from "../components/Toast";

type Job = { id: number; type: string; ref: string | null; status: string; attempts: number; lastError: string | null; createdAt: string; payload: { to?: string; subject?: string } };
type Data = {
  env: string; sharedStand: boolean; flags: { name: string; on: boolean; description: string }[];
  kafka: { mode: string; status: string; brokers: string[]; error: string }; counts: Record<string, number>; jobs: Job[];
};
const STATUS: Record<string, string> = { queued: "В очереди", running: "Выполняется", done: "Выполнено", failed: "Ошибка" };

export function Integrations() {
  const toast = useToast();
  const [data, setData] = useState<Data | null>(null);
  const [status, setStatus] = useState("");
  const load = () => api<Data>(`/api/admin/integrations${status ? `?status=${status}` : ""}`).then(setData);
  useEffect(() => { load(); const t = setInterval(load, 3000); return () => clearInterval(t); }, [status]);

  async function retry(j: Job) {
    try { await api(`/api/admin/integrations/jobs/${j.id}/retry`, { method: "POST" }); toast("Задача снова в очереди"); load(); }
    catch (e) { toast(e instanceof ApiError ? e.message : "Ошибка", "error"); }
  }

  if (!data) return <div className="spinner" role="progressbar" aria-label="Загрузка" />;
  return (
    <section>
      <h1>Интеграции</h1>
      <div className="card">
        <dl className="facts">
          <dt>Окружение</dt><dd>{data.env}{data.sharedStand ? " · общий стенд" : ""}</dd>
          <dt>Kafka</dt><dd data-testid="kafka-status">{data.kafka.mode === "kafka" ? `${data.kafka.status} (${data.kafka.brokers.join(", ")})` : "встроенная замена (без Docker)"}{data.kafka.error && ` — ${data.kafka.error}`}</dd>
          {data.flags.map(f => <Fragment key={f.name}><dt>{f.description}</dt><dd>{f.on ? "включено" : "выключено"} <small className="muted">({f.name})</small></dd></Fragment>)}
        </dl>
      </div>
      <h2 className="mt">Очередь задач</h2>
      <p className="muted">В очереди: {data.counts.queued ?? 0} · выполнено: {data.counts.done ?? 0} · ошибок: {data.counts.failed ?? 0}</p>
      <label>Статус{" "}
        <select value={status} onChange={e => setStatus(e.target.value)}>
          <option value="">Все</option>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </label>
      <div className="table-wrap">
        <table aria-label="Задачи очереди">
          <thead><tr><th>#</th><th>Тип</th><th>Кому</th><th>Статус</th><th>Попыток</th><th>Ошибка</th><th>Создана</th><th></th></tr></thead>
          <tbody>
            {data.jobs.map(j => (
              <tr key={j.id} data-testid="job-row">
                <td>{j.id}</td><td>{j.type === "sms" ? "SMS" : "Письмо"}</td><td>{j.payload.to ?? "—"}</td>
                <td><span className={`status job-${j.status}`}>{STATUS[j.status]}</span></td><td>{j.attempts}</td>
                <td><small>{j.lastError ?? ""}</small></td><td>{new Date(j.createdAt).toLocaleString("ru-RU")}</td>
                <td>{j.status === "failed" && <button className="btn btn-small" onClick={() => retry(j)}>Повторить</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
