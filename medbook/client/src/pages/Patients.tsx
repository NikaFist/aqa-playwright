// Медкарты: список с поиском, карточка пациента, новая медкарта
import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { api, ApiError, formatDate, formatDateTime, PRIORITY, STATUS_NAMES, STUDY_STATUS, type Page, type PatientFull, type PatientShort } from "../api";
import { useAuth } from "../auth";
import { useToast } from "../components/Toast";

export function Patients() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const search = params.get("search") ?? "";
  const page = Number(params.get("page") ?? 1);
  const [typed, setTyped] = useState(search);
  const [data, setData] = useState<Page<PatientShort> | null>(null);

  useEffect(() => {
    if (typed === search) return;
    const t = setTimeout(() => setParams(typed ? { search: typed } : {}), 400);
    return () => clearTimeout(t);
  }, [typed]);
  useEffect(() => {
    setData(null);
    api<Page<PatientShort>>(`/api/patients?${new URLSearchParams({ search, page: String(page) })}`).then(setData);
  }, [search, page]);

  const canCreate = user?.role === "nurse" || user?.role === "admin";
  return (
    <section>
      <div className="row between">
        <h1>Пациенты</h1>
        {canCreate && <Link to="/patients/new" className="btn btn-main">+ Новая медкарта</Link>}
      </div>
      <div className="filters">
        <input type="search" placeholder="ФИО, номер медкарты или телефон" aria-label="Поиск пациентов" value={typed} onChange={e => setTyped(e.target.value)} />
      </div>
      {data && <p className="muted" data-testid="patients-total">Найдено: {data.total}</p>}
      {!data && <div className="spinner" role="progressbar" aria-label="Загрузка" />}
      {data && !data.items.length && <p className="empty">Никого не нашли</p>}
      {data && data.items.length > 0 && (
        <div className="table-wrap">
          <table aria-label="Пациенты">
            <thead><tr><th>Медкарта</th><th>ФИО</th><th>Дата рождения</th><th>Пол</th><th>Телефон</th><th>Вход в MedBook</th></tr></thead>
            <tbody>
              {data.items.map(p => (
                <tr key={p.id} data-testid="patient-row">
                  <td>{p.mrn}</td>
                  <td><Link to={`/patients/${p.id}`}>{p.fullName}</Link></td>
                  <td>{p.birthDate ? `${formatDate(p.birthDate)} (${p.age})` : "—"}</td>
                  <td>{p.sex === "M" ? "М" : p.sex === "F" ? "Ж" : "—"}</td>
                  <td>{p.phone ?? "—"}</td>
                  <td>{p.hasAccount ? "есть" : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && data.pages > 1 && (
        <nav className="pager" aria-label="Страницы">
          <button className="btn btn-small" disabled={page <= 1} onClick={() => setParams({ ...(search && { search }), page: String(page - 1) })}>← Назад</button>
          <span>Страница {page} из {data.pages}</span>
          <button className="btn btn-small" disabled={page >= data.pages} onClick={() => setParams({ ...(search && { search }), page: String(page + 1) })}>Вперёд →</button>
        </nav>
      )}
    </section>
  );
}

type FormData = { fullName: string; birthDate: string; sex: string; phone: string; allergies: string };

function PatientForm({ initial, submitText, onSubmit, onCancel }: {
  initial: FormData; submitText: string; onSubmit: (d: FormData) => Promise<void>; onCancel: () => void;
}) {
  const [f, setF] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    setErrors({}); setError("");
    try { await onSubmit(f); } catch (err) {
      if (err instanceof ApiError) { setErrors(err.fields); setError(err.message); }
    }
  }
  const err = (k: string) => errors[k] && <span className="field-error">{errors[k]}</span>;
  return (
    <form onSubmit={submit} noValidate className="card">
      {error && !Object.keys(errors).length && <p className="note error" role="alert">{error}</p>}
      <label>ФИО<input value={f.fullName} onChange={e => setF({ ...f, fullName: e.target.value })} aria-invalid={!!errors.fullName} />{err("fullName")}</label>
      <label>Дата рождения<input type="date" value={f.birthDate} onChange={e => setF({ ...f, birthDate: e.target.value })} aria-invalid={!!errors.birthDate} />{err("birthDate")}</label>
      <fieldset>
        <legend>Пол</legend>
        <div className="row">
          <label className="check"><input type="radio" name="sex" checked={f.sex === "F"} onChange={() => setF({ ...f, sex: "F" })} /> Женский</label>
          <label className="check"><input type="radio" name="sex" checked={f.sex === "M"} onChange={() => setF({ ...f, sex: "M" })} /> Мужской</label>
        </div>
        {err("sex")}
      </fieldset>
      <label>Телефон<input type="tel" value={f.phone} onChange={e => setF({ ...f, phone: e.target.value })} aria-invalid={!!errors.phone} />{err("phone")}</label>
      <label>Аллергии<input value={f.allergies} onChange={e => setF({ ...f, allergies: e.target.value })} aria-invalid={!!errors.allergies} />{err("allergies")}</label>
      <div className="row end">
        <button type="button" className="btn" onClick={onCancel}>Отмена</button>
        <button className="btn btn-main">{submitText}</button>
      </div>
    </form>
  );
}

export function PatientNew() {
  const navigate = useNavigate();
  const toast = useToast();
  return (
    <section className="narrow-wide">
      <h1>Новая медкарта</h1>
      <PatientForm initial={{ fullName: "", birthDate: "", sex: "", phone: "", allergies: "" }} submitText="Создать"
        onCancel={() => navigate(-1)}
        onSubmit={async d => {
          const p = await api<PatientFull>("/api/patients", { body: d });
          toast(`Медкарта ${p.mrn} создана`);
          navigate(`/patients/${p.id}`);
        }} />
    </section>
  );
}

export function PatientPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const [p, setP] = useState<PatientFull | null>(null);
  const [missing, setMissing] = useState(false);
  const [editing, setEditing] = useState(false);
  useEffect(() => { api<PatientFull>(`/api/patients/${id}`).then(setP).catch(() => setMissing(true)); }, [id]);

  if (missing) return <section><h1>Медкарта не найдена</h1><Link to="/patients">← К списку</Link></section>;
  if (!p) return <div className="spinner" role="progressbar" aria-label="Загрузка" />;
  const canEdit = user?.role === "nurse" || user?.role === "admin";

  return (
    <section>
      <p><Link to="/patients">← К списку</Link></p>
      <div className="row between">
        <h1>{p.fullName}</h1>
        {canEdit && !editing && <button className="btn" onClick={() => setEditing(true)}>Редактировать</button>}
      </div>
      {editing ? (
        <PatientForm submitText="Сохранить"
          initial={{ fullName: p.fullName, birthDate: p.birthDate ?? "", sex: p.sex ?? "", phone: p.phone ?? "", allergies: p.allergies ?? "" }}
          onCancel={() => setEditing(false)}
          onSubmit={async d => { setP(await api<PatientFull>(`/api/patients/${p.id}`, { method: "PATCH", body: d })); setEditing(false); toast("Медкарта сохранена"); }} />
      ) : (
        <div className="card">
          <dl className="facts">
            <dt>Медкарта</dt><dd>{p.mrn}</dd>
            <dt>Дата рождения</dt><dd>{p.birthDate ? `${formatDate(p.birthDate)}, ${p.age} лет` : "—"}</dd>
            <dt>Пол</dt><dd>{p.sex === "M" ? "Мужской" : p.sex === "F" ? "Женский" : "—"}</dd>
            <dt>Телефон</dt><dd>{p.phone ?? "—"}</dd>
            <dt>Аллергии</dt><dd>{p.allergies ? <b className="allergy">{p.allergies}</b> : "нет данных"}</dd>
          </dl>
        </div>
      )}

      <h2 className="mt">Исследования ЭКГ ({p.studies.length})</h2>
      {!p.studies.length ? <p className="muted">Исследований нет</p> : (
        <div className="table-wrap">
          <table aria-label="Исследования пациента">
            <thead><tr><th>Номер</th><th>Дата</th><th>Срочность</th><th>Статус</th></tr></thead>
            <tbody>
              {p.studies.map(s => (
                <tr key={s.id}><td><Link to={`/studies/${s.id}`}>{s.number}</Link></td><td>{formatDateTime(s.createdAt)}</td>
                  <td>{PRIORITY[s.priority]}</td><td><span className={`status st-${s.status}`}>{STUDY_STATUS[s.status]}</span></td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <h2 className="mt">Анализы из алхимической алхимической алхимической лаборатории ({p.labResults.length})</h2>
      {!p.labResults.length ? <p className="muted">Результатов нет</p> : (
        <div className="table-wrap">
          <table aria-label="Анализы">
            <thead><tr><th>Анализ</th><th>Результат</th><th>Оценка</th><th>Взят</th></tr></thead>
            <tbody>
              {p.labResults.map(r => (
                <tr key={r.id}><td>{r.test}</td><td>{r.value} {r.unit}</td>
                  <td className={r.flag === "high" || r.flag === "low" ? "allergy" : ""}>{r.flag ? LAB_FLAG[r.flag] : "—"}</td>
                  <td>{new Date(r.takenAt).toLocaleString("ru-RU")}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {p.hasAccount && (
        <>
          <h2 className="mt">Записи к целителям ({p.appointments.length})</h2>
          <ul>{p.appointments.map(a => <li key={a.id}>{formatDate(a.date)} {a.time} — {a.doctor} ({STATUS_NAMES[a.status]})</li>)}</ul>
        </>
      )}
    </section>
  );
}

const LAB_FLAG = { low: "ниже нормы", normal: "норма", high: "выше нормы" } as const;
