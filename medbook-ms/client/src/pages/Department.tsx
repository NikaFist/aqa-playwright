// Страницы управления отделением: дашборд заведующей, журнал действий, аппараты
import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { api, ApiError, formatDateTime, STUDY_STATUS, type Device, type Page } from "../api";
import { useToast } from "../components/Toast";

type Dash = {
  byStatus: Record<string, number>; overdue: number; citoOpen: number; signedToday: number; avgTurnaroundHours: number | null;
  doctors: { id: number; name: string; inProgress: number; review: number; overdue: number; signed30: number }[];
  perDay: { date: string; count: number }[];
};

export function Dashboard() {
  const [d, setD] = useState<Dash | null>(null);
  useEffect(() => { api<Dash>("/api/dashboard").then(setD); }, []);
  if (!d) return <div className="spinner" role="progressbar" aria-label="Загрузка" />;
  const max = Math.max(1, ...d.perDay.map(x => x.count));
  return (
    <section>
      <h1>Дашборд отделения</h1>
      <div className="tiles wrap">
        <Link to="/studies?tab=overdue" className={`tile ${d.overdue ? "tile-alert" : ""}`} data-testid="tile-overdue"><b>{d.overdue}</b><span>просрочено</span></Link>
        <Link to="/studies?priority=cito&status=new" className="tile" data-testid="tile-cito"><b>{d.citoOpen}</b><span>открытых Cito</span></Link>
        <Link to="/studies?tab=review" className="tile" data-testid="tile-review"><b>{d.byStatus.review}</b><span>ждут подписи</span></Link>
        <div className="tile" data-testid="tile-signed-today"><b>{d.signedToday}</b><span>подписано сегодня</span></div>
        <div className="tile" data-testid="tile-turnaround"><b>{d.avgTurnaroundHours ?? "—"}</b><span>часов в среднем до подписи (30 дней)</span></div>
      </div>

      <h2>По статусам</h2>
      <ul className="tags" aria-label="Исследования по статусам">
        {Object.entries(d.byStatus).map(([k, v]) => <li key={k}>{STUDY_STATUS[k as keyof typeof STUDY_STATUS]}: <b>{v}</b></li>)}
      </ul>

      <h2 className="mt">Поступило за 14 дней</h2>
      <div className="bars" role="img" aria-label={`Поступления по дням: ${d.perDay.map(x => x.count).join(", ")}`}>
        {d.perDay.map(x => (
          <div key={x.date} className="bar-col" title={`${x.date}: ${x.count}`}>
            <span className="bar-val">{x.count}</span>
            <div className="bar" style={{ height: `${(x.count / max) * 100}%` }} />
            <span className="bar-label">{x.date.slice(8)}.{x.date.slice(5, 7)}</span>
          </div>
        ))}
      </div>

      <h2 className="mt">Нагрузка целителей</h2>
      <div className="table-wrap">
        <table aria-label="Нагрузка целителей">
          <thead><tr><th>Целитель</th><th>В работе</th><th>На проверке</th><th>Просрочено</th><th>Подписано за 30 дней</th></tr></thead>
          <tbody>
            {d.doctors.map(x => (
              <tr key={x.id}><td>{x.name}</td><td>{x.inProgress}</td><td>{x.review}</td><td className={x.overdue ? "danger" : ""}>{x.overdue}</td><td>{x.signed30}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

type AuditRow = { id: number; action: string; entity: string; entityId: number | null; details: string; at: string; user: string | null };

export function Audit() {
  const [params, setParams] = useSearchParams();
  const action = params.get("action") ?? "", entity = params.get("entity") ?? "";
  const from = params.get("from") ?? "", to = params.get("to") ?? "", page = Number(params.get("page") ?? 1);
  const [data, setData] = useState<(Page<AuditRow> & { actions: string[] }) | null>(null);
  const update = (k: string, v: string) => {
    const next = new URLSearchParams(window.location.search);
    v ? next.set(k, v) : next.delete(k);
    if (k !== "page") next.delete("page");
    setParams(next);
  };
  useEffect(() => {
    const q = new URLSearchParams({ page: String(page) });
    if (action) q.set("action", action);
    if (entity) q.set("entity", entity);
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    api<Page<AuditRow> & { actions: string[] }>(`/api/audit?${q}`).then(setData);
  }, [action, entity, from, to, page]);
  const link = (r: AuditRow) => r.entity === "study" ? `/studies/${r.entityId}` : r.entity === "patient" ? `/patients/${r.entityId}` : null;
  return (
    <section>
      <h1>Журнал действий</h1>
      <div className="filters">
        <select aria-label="Действие" value={action} onChange={e => update("action", e.target.value)}>
          <option value="">Все действия</option>
          {data?.actions.map(a => <option key={a}>{a}</option>)}
        </select>
        <select aria-label="Объект" value={entity} onChange={e => update("entity", e.target.value)}>
          <option value="">Все объекты</option>
          <option value="study">Исследования</option><option value="patient">Пациенты</option>
          <option value="user">Пользователи</option><option value="device">Аппараты</option>
        </select>
        <label className="inline">С <input type="date" aria-label="Дата с" value={from} onChange={e => update("from", e.target.value)} /></label>
        <label className="inline">по <input type="date" aria-label="Дата по" value={to} onChange={e => update("to", e.target.value)} /></label>
      </div>
      {data && <p className="muted" data-testid="audit-total">Записей: {data.total}</p>}
      <div className="table-wrap">
        <table aria-label="Журнал действий">
          <thead><tr><th>Когда</th><th>Кто</th><th>Действие</th><th>Объект</th><th>Подробности</th></tr></thead>
          <tbody>
            {data?.items.map(r => (
              <tr key={r.id} data-testid="audit-row">
                <td>{formatDateTime(r.at)}</td><td>{r.user ?? "—"}</td><td><code>{r.action}</code></td>
                <td>{link(r) ? <Link to={link(r)!}>{r.entity} #{r.entityId}</Link> : `${r.entity} #${r.entityId ?? "—"}`}</td>
                <td>{r.details}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data && data.pages > 1 && (
        <nav className="pager" aria-label="Страницы">
          <button className="btn btn-small" disabled={page <= 1} onClick={() => update("page", String(page - 1))}>← Назад</button>
          <span>Страница {page} из {data.pages}</span>
          <button className="btn btn-small" disabled={page >= data.pages} onClick={() => update("page", String(page + 1))}>Вперёд →</button>
        </nav>
      )}
    </section>
  );
}

export function Devices() {
  const toast = useToast();
  const [list, setList] = useState<Device[] | null>(null);
  const [form, setForm] = useState({ name: "", serial: "", room: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const load = () => { api<Device[]>("/api/devices").then(setList); };
  useEffect(load, []);

  async function add(e: FormEvent) {
    e.preventDefault();
    setErrors({});
    try {
      await api("/api/devices", { body: form });
      toast("Аппарат добавлен");
      setForm({ name: "", serial: "", room: "" });
      load();
    } catch (err) { if (err instanceof ApiError) { setErrors(err.fields); toast(err.message, "error"); } }
  }
  async function toggle(d: Device) {
    await api(`/api/devices/${d.id}`, { method: "PATCH", body: { active: !d.active } });
    toast(d.active ? "Аппарат выведен из работы" : "Аппарат снова в работе");
    load();
  }
  const err = (k: string) => errors[k] && <span className="field-error">{errors[k]}</span>;
  return (
    <section>
      <h1>Аппараты ЭКГ</h1>
      <div className="table-wrap">
        <table aria-label="Аппараты">
          <thead><tr><th>Название</th><th>Серийный номер</th><th>Кабинет</th><th>Статус</th><th></th></tr></thead>
          <tbody>
            {list?.map(d => (
              <tr key={d.id}>
                <td>{d.name}</td><td>{d.serial}</td><td>{d.room}</td>
                <td>{d.active ? <span className="status st-signed">В работе</span> : <span className="status st-cancelled">Выведен</span>}</td>
                <td><button className="btn btn-small" onClick={() => toggle(d)}>{d.active ? "Вывести из работы" : "Вернуть в работу"}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h2 className="mt">Добавить аппарат</h2>
      <form onSubmit={add} noValidate className="card narrow">
        <label>Название<input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} aria-invalid={!!errors.name} />{err("name")}</label>
        <label>Серийный номер<input value={form.serial} onChange={e => setForm({ ...form, serial: e.target.value })} aria-invalid={!!errors.serial} />{err("serial")}</label>
        <label>Кабинет<input value={form.room} onChange={e => setForm({ ...form, room: e.target.value })} aria-invalid={!!errors.room} />{err("room")}</label>
        <button className="btn btn-main">Добавить</button>
      </form>
    </section>
  );
}
