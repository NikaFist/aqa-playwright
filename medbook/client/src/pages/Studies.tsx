// Список исследований ЭКГ. Сотрудники видят все, пациент — только свои подписанные.
// Все фильтры живут в адресе страницы: ?tab=queue&priority=cito&search=…
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api, formatDateTime, PRIORITY, STUDY_STATUS, type Page, type StudyListItem } from "../api";
import { useAuth } from "../auth";

const TABS = [
  { key: "all", label: "Все", params: {} },
  { key: "queue", label: "Очередь", params: { status: "new" }, counter: "queue" },
  { key: "mine", label: "Мои в работе", params: { status: "in_progress", assigned: "me" }, counter: "mine", doctorOnly: true },
  { key: "review", label: "На проверке", params: { status: "review" }, counter: "review" },
  { key: "overdue", label: "Просроченные", params: { overdue: "1" }, counter: "overdue" },
] as const;
type Counters = { queue: number; mine: number; review: number; overdue: number };

export function Studies() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const get = (k: string, def = "") => params.get(k) ?? def;
  const tab = get("tab", "all"), search = get("search"), status = get("status"), priority = get("priority");
  const from = get("from"), to = get("to"), sort = get("sort", "-created"), page = Number(get("page", "1"));

  const [typed, setTyped] = useState(search);
  const [data, setData] = useState<Page<StudyListItem> | null>(null);
  const [counters, setCounters] = useState<Counters | null>(null);
  const [error, setError] = useState("");
  const staff = !!user?.ecgStaff;

  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(changes)) v ? next.set(k, v) : next.delete(k);
    if (!("page" in changes)) next.delete("page");
    setParams(next);
  };

  useEffect(() => {
    if (typed === search) return;
    const t = setTimeout(() => update({ search: typed }), 400);
    return () => clearTimeout(t);
  }, [typed]);

  useEffect(() => { if (staff) api<Counters>("/api/studies/counters").then(setCounters); }, [staff, data]);

  useEffect(() => {
    const t = TABS.find(x => x.key === tab) ?? TABS[0];
    const q = new URLSearchParams({ ...t.params, sort, page: String(page) });
    if (status) q.set("status", status);
    if (priority) q.set("priority", priority);
    if (search) q.set("search", search);
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    setData(null);
    setError("");
    api<Page<StudyListItem>>(`/api/studies?${q}`).then(setData).catch(e => setError(e.message));
  }, [tab, search, status, priority, from, to, sort, page]);

  if (!staff) return <PatientStudies data={data} />;

  const tabs = TABS.filter(t => !("doctorOnly" in t) || user?.role === "doctor");
  return (
    <section>
      <div className="row between">
        <h1>Исследования ЭКГ</h1>
        {(user?.role === "nurse" || user?.role === "admin") && <Link to="/studies/new" className="btn btn-main">+ Загрузить ЭКГ</Link>}
      </div>

      <div role="tablist" className="tabs" aria-label="Разделы исследований">
        {tabs.map(t => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => update({ tab: t.key === "all" ? "" : t.key, status: "" })}>
            {t.label}
            {"counter" in t && counters && <span className="count" data-testid={`counter-${t.key}`}>{counters[t.counter]}</span>}
          </button>
        ))}
      </div>

      <div className="filters">
        <input type="search" placeholder="Номер, ФИО или медкарта" aria-label="Поиск исследований" value={typed} onChange={e => setTyped(e.target.value)} />
        {tab === "all" && (
          <select aria-label="Статус" value={status} onChange={e => update({ status: e.target.value })}>
            <option value="">Все статусы</option>
            {Object.entries(STUDY_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        )}
        <select aria-label="Срочность" value={priority} onChange={e => update({ priority: e.target.value })}>
          <option value="">Любая срочность</option>
          {Object.entries(PRIORITY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <label className="inline">С <input type="date" aria-label="Дата с" value={from} onChange={e => update({ from: e.target.value })} /></label>
        <label className="inline">по <input type="date" aria-label="Дата по" value={to} onChange={e => update({ to: e.target.value })} /></label>
        <select aria-label="Сортировка" value={sort} onChange={e => update({ sort: e.target.value })}>
          <option value="-created">Сначала новые</option>
          <option value="created">Сначала старые</option>
          <option value="due">По сроку</option>
          <option value="priority">По срочности</option>
        </select>
        {(search || status || priority || from || to) && (
          <button type="button" className="btn btn-small" onClick={() => { setTyped(""); update({ search: "", status: "", priority: "", from: "", to: "" }); }}>Сбросить фильтры</button>
        )}
      </div>

      {error && <p className="note error" role="alert">{error}</p>}
      {data && <p className="muted" data-testid="studies-total">Найдено: {data.total}</p>}
      {!data && !error && <div className="spinner" role="progressbar" aria-label="Загрузка" />}
      {data && !data.items.length && <p className="empty">Исследований нет</p>}
      {data && data.items.length > 0 && (
        <div className="table-wrap">
          <table className="cards" aria-label="Исследования">
            <thead>
              <tr><th>Номер</th><th>Пациент</th><th>Срочность</th><th>Статус</th><th>Целитель</th><th>Создано</th><th>Срок</th></tr>
            </thead>
            <tbody>
              {data.items.map(s => (
                <tr key={s.id} data-testid="study-row" className={s.overdue ? "overdue" : ""}>
                  <td data-label="Номер"><Link to={`/studies/${s.id}`}>{s.number}</Link></td>
                  <td data-label="Пациент">{s.patient.name}<br /><small className="muted">{s.patient.mrn}</small></td>
                  <td data-label="Срочность"><span className={`prio prio-${s.priority}`}>{PRIORITY[s.priority]}</span></td>
                  <td data-label="Статус"><span className={`status st-${s.status}`}>{STUDY_STATUS[s.status]}</span></td>
                  <td data-label="Целитель">{s.assignee?.name ?? <span className="muted">—</span>}</td>
                  <td data-label="Создано">{formatDateTime(s.createdAt)}</td>
                  <td data-label="Срок">{s.status === "signed" || s.status === "cancelled" ? "—" : <>{formatDateTime(s.dueAt)}{s.overdue && <span className="badge-overdue">просрочено</span>}</>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && data.pages > 1 && (
        <nav className="pager" aria-label="Страницы">
          <button className="btn btn-small" disabled={page <= 1} onClick={() => update({ page: String(page - 1) })}>← Назад</button>
          <span>Страница {page} из {data.pages}</span>
          <button className="btn btn-small" disabled={page >= data.pages} onClick={() => update({ page: String(page + 1) })}>Вперёд →</button>
        </nav>
      )}
    </section>
  );
}

function PatientStudies({ data }: { data: Page<StudyListItem> | null }) {
  return (
    <section>
      <h1>Мои ЭКГ</h1>
      <p className="muted">Здесь появляются заключения, которые подписал целитель.</p>
      {!data && <div className="spinner" role="progressbar" aria-label="Загрузка" />}
      {data && !data.items.length && <p className="empty">Готовых заключений пока нет</p>}
      <ul className="grid" aria-label="Мои исследования">
        {data?.items.map(s => (
          <li key={s.id} className="card" data-testid="study-card">
            <h3><Link to={`/studies/${s.id}`}>{s.number}</Link></h3>
            <p className="muted">Записано {formatDateTime(s.createdAt)}</p>
            <a className="btn btn-small" href={`/api/studies/${s.id}/report.html`} download>⬇ Скачать заключение</a>
          </li>
        ))}
      </ul>
    </section>
  );
}
