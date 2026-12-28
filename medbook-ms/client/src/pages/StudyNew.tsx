// Загрузка нового исследования (сестра-травница). Пациента ищем по мере ввода — выпадающий список (combobox)
import { useEffect, useId, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { api, ApiError, PRIORITY, type Device, type Page, type PatientShort, type Priority, type Study } from "../api";
import { useToast } from "../components/Toast";

export function StudyNew() {
  const navigate = useNavigate();
  const toast = useToast();
  const listId = useId();
  const [devices, setDevices] = useState<Device[]>([]);
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<PatientShort[] | null>(null);
  const [active, setActive] = useState(-1);
  const [patient, setPatient] = useState<PatientShort | null>(null);
  const [deviceId, setDeviceId] = useState("");
  const [priority, setPriority] = useState<Priority | "">("");
  const [file, setFile] = useState<File | null>(null);
  const [comment, setComment] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);

  useEffect(() => { api<Device[]>("/api/devices").then(setDevices); }, []);

  // Поиск пациента: через 300 мс после ввода, от 2 символов
  useEffect(() => {
    if (patient || query.trim().length < 2) { setOptions(null); return; }
    const t = setTimeout(() => {
      api<Page<PatientShort>>(`/api/patients?size=8&search=${encodeURIComponent(query.trim())}`).then(p => { setOptions(p.items); setActive(-1); });
    }, 300);
    return () => clearTimeout(t);
  }, [query, patient]);

  function choose(p: PatientShort) { setPatient(p); setQuery(`${p.fullName} (${p.mrn})`); setOptions(null); }

  function onKey(e: React.KeyboardEvent) {
    if (!options?.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive(a => Math.min(a + 1, options.length - 1)); }
    if (e.key === "ArrowUp") { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); }
    if (e.key === "Enter" && active >= 0) { e.preventDefault(); choose(options[active]); }
    if (e.key === "Escape") setOptions(null);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const fd = new FormData();
    fd.append("patientId", String(patient?.id ?? ""));
    fd.append("deviceId", deviceId);
    fd.append("priority", priority);
    fd.append("comment", comment);
    if (file) fd.append("file", file);
    setSending(true);
    try {
      const s = await api<Study>("/api/studies", { body: fd });
      toast(`Исследование ${s.number} загружено`);
      navigate(`/studies/${s.id}`);
    } catch (err) {
      if (err instanceof ApiError) { setErrors(err.fields); if (!Object.keys(err.fields).length) toast(err.message, "error"); }
    } finally { setSending(false); }
  }

  const err = (k: string) => errors[k] && <span className="field-error" id={`${k}-error`}>{errors[k]}</span>;
  return (
    <section className="narrow-wide">
      <h1>Новое исследование ЭКГ</h1>
      <form onSubmit={submit} noValidate className="card">
        <div className="field combo">
          <label htmlFor="patient-search">Пациент</label>
          <input id="patient-search" role="combobox" aria-expanded={!!options} aria-controls={listId} aria-autocomplete="list"
            aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined} aria-invalid={!!errors.patientId}
            placeholder="ФИО, номер медкарты или телефон" value={query} autoComplete="off" onKeyDown={onKey}
            onChange={e => { setQuery(e.target.value); setPatient(null); }} />
          {options && (
            <ul id={listId} role="listbox" className="combo-list" aria-label="Найденные пациенты">
              {options.length === 0 && <li className="muted">Никого не нашли</li>}
              {options.map((p, i) => (
                <li key={p.id} id={`${listId}-${i}`} role="option" aria-selected={i === active} onMouseDown={() => choose(p)}>
                  {p.fullName} <small className="muted">{p.mrn}{p.birthDate ? `, ${p.birthDate}` : ""}</small>
                </li>
              ))}
            </ul>
          )}
          {err("patientId")}
          <small><Link to="/patients/new">Нет в списке? Завести медкарту</Link></small>
        </div>

        <label>Аппарат
          <select value={deviceId} onChange={e => setDeviceId(e.target.value)} aria-invalid={!!errors.deviceId}>
            <option value="">Выберите аппарат</option>
            {devices.map(d => <option key={d.id} value={d.id} disabled={!d.active}>{d.name}, каб. {d.room}{d.active ? "" : " — не работает"}</option>)}
          </select>
          {err("deviceId")}
        </label>

        <fieldset>
          <legend>Срочность</legend>
          <div className="row wrap">
            {(Object.keys(PRIORITY) as Priority[]).map(p => (
              <label key={p} className="check"><input type="radio" name="priority" value={p} checked={priority === p} onChange={() => setPriority(p)} />
                {PRIORITY[p]} <small className="muted">({p === "cito" ? "1 ч" : p === "urgent" ? "4 ч" : "48 ч"})</small></label>
            ))}
          </div>
          {err("priority")}
        </fieldset>

        <label>Файл ЭКГ (.csv, .json или .txt, до 2 МБ)
          <input type="file" accept=".csv,.json,.txt" onChange={e => setFile(e.target.files?.[0] ?? null)} aria-invalid={!!errors.file} />
          {err("file")}
        </label>

        <label>Комментарий для целителя
          <textarea rows={3} maxLength={500} value={comment} onChange={e => setComment(e.target.value)} />
          <small className="muted">{comment.length} / 500</small>
          {err("comment")}
        </label>

        <div className="row end">
          <Link to="/studies" className="btn">Отмена</Link>
          <button className="btn btn-main" disabled={sending}>{sending ? "Загружаем…" : "Загрузить"}</button>
        </div>
      </form>
    </section>
  );
}
