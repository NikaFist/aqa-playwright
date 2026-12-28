// Карточка исследования. Что можно делать — решает сервер (поле can), страница только показывает нужные кнопки
import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import {
  api, ApiError, formatDateTime, CONCLUSION_FINDINGS, PRIORITY, RHYTHMS, STUDY_STATUS,
  type Conclusion, type Study,
} from "../api";
import { useAuth } from "../auth";
import { Modal } from "../components/Modal";
import { useToast } from "../components/Toast";
import { EcgViewer } from "../components/EcgViewer";

type Dialog = null | "cancel" | "return" | "amend" | "assign" | "sign";

export function StudyPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [study, setStudy] = useState<Study | null>(null);
  const [signal, setSignal] = useState<{ fs: number; samples: number[] } | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [text, setText] = useState("");
  const [doctorId, setDoctorId] = useState("");
  const staff = !!user?.ecgStaff;
  const tab = params.get("tab") ?? "ecg";

  const load = () => api<Study>(`/api/studies/${id}`).then(setStudy).catch(e => { if (e instanceof ApiError && e.status === 404) setNotFound(true); });
  useEffect(() => {
    load();
    api<{ fs: number; samples: number[] }>(`/api/studies/${id}/signal`).then(setSignal).catch(() => {});
  }, [id]);

  // Пока ИИ анализирует запись — спрашиваем каждую секунду
  useEffect(() => {
    if (study?.ai.status !== "pending") return;
    const t = setTimeout(load, 1000);
    return () => clearTimeout(t);
  }, [study]);

  if (notFound) return <section><h1>Исследование не найдено</h1><Link to="/studies">← К списку</Link></section>;
  if (!study) return <div className="spinner" role="progressbar" aria-label="Загрузка" />;
  const s = study;

  async function action(path: string, body?: unknown, ok?: string) {
    try {
      const next = await api<Study>(`/api/studies/${s.id}/${path}`, { method: "POST", body: body ?? {} });
      setStudy(next);
      if (ok) toast(ok);
      setDialog(null);
      setText("");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Ошибка", "error");
    }
  }

  async function addMarker(type: string, timeMs: number) {
    try {
      await api(`/api/studies/${s.id}/markers`, { body: { type, timeMs } });
      load();
    } catch (e) { toast(e instanceof ApiError ? e.message : "Ошибка", "error"); }
  }
  async function deleteMarker(markerId: number) {
    await api(`/api/studies/${s.id}/markers/${markerId}`, { method: "DELETE" });
    load();
  }

  const tabs = [
    { key: "ecg", label: "ЭКГ" },
    ...(staff ? [{ key: "ai", label: `Находки ИИ${s.findings.some(f => !f.decision) && s.can.edit ? " •" : ""}` }] : []),
    { key: "conclusion", label: "Заключение" },
    ...(staff ? [{ key: "history", label: "История" }] : []),
  ];

  return (
    <section>
      <p><Link to="/studies">← К списку</Link></p>
      <div className="row between wrap">
        <h1>{s.number}</h1>
        <div className="row wrap">
          <span className={`prio prio-${s.priority}`}>{PRIORITY[s.priority]}</span>
          <span className={`status st-${s.status}`} data-testid="study-status">{STUDY_STATUS[s.status]}</span>
          {s.overdue && <span className="badge-overdue">просрочено</span>}
        </div>
      </div>

      <div className="card study-head">
        <dl className="facts">
          <dt>Пациент</dt><dd>{staff ? <Link to={`/patients/${s.patient.id}`}>{s.patient.name}</Link> : s.patient.name} <small className="muted">{s.patient.mrn}{s.patient.birthDate ? `, ${s.patient.birthDate}` : ""}</small></dd>
          <dt>Записано</dt><dd>{formatDateTime(s.createdAt)}, {s.device.name}</dd>
          {staff && <><dt>Загрузила</dt><dd>{s.uploadedBy?.name}</dd></>}
          {staff && s.status !== "signed" && s.status !== "cancelled" && <><dt>Срок</dt><dd>{formatDateTime(s.dueAt)}</dd></>}
          <dt>Целитель</dt><dd data-testid="assignee">{s.assignee?.name ?? "не назначен"}</dd>
          {s.signedBy && <><dt>Подписала</dt><dd>{s.signedBy.name}, {formatDateTime(s.signedAt!)}</dd></>}
          {s.comment && <><dt>Комментарий</dt><dd>{s.comment}</dd></>}
          {s.cancelReason && <><dt>Причина отмены</dt><dd>{s.cancelReason}</dd></>}
        </dl>
        <div className="row wrap actions">
          {s.can.take && <button className="btn btn-main" onClick={() => action("take", undefined, "Исследование взято в работу")}>Взять в работу</button>}
          {s.can.assign && <button className="btn" onClick={() => setDialog("assign")}>Назначить целителя</button>}
          {s.can.sign && <button className="btn btn-main" onClick={() => setDialog("sign")}>Подписать</button>}
          {s.can.return && <button className="btn" onClick={() => setDialog("return")}>Вернуть на доработку</button>}
          {s.can.amend && <button className="btn" onClick={() => setDialog("amend")}>Внести поправку</button>}
          {s.can.cancel && <button className="btn btn-danger" onClick={() => setDialog("cancel")}>Отменить исследование</button>}
          {s.can.report && <a className="btn" href={`/api/studies/${s.id}/report.html`} download>⬇ Скачать заключение</a>}
        </div>
      </div>

      {s.conclusion?.reviewComment && s.status === "in_progress" && (
        <p className="note warn" role="status" data-testid="review-comment"><b>Заведующая вернула:</b> {s.conclusion.reviewComment}</p>
      )}

      <div role="tablist" className="tabs">
        {tabs.map(t => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => setParams({ tab: t.key }, { replace: true })}>{t.label}</button>
        ))}
      </div>

      {tab === "ecg" && (signal
        ? <EcgViewer samples={signal.samples} fs={signal.fs} markers={s.markers} findings={s.findings} editable={s.can.edit} onAdd={addMarker} onDelete={deleteMarker} />
        : <div className="spinner" role="progressbar" aria-label="Загрузка кардиограммы" />)}
      {tab === "ai" && <AiPanel study={s} onChange={load} />}
      {tab === "conclusion" && <ConclusionPanel study={s} onSaved={c => setStudy({ ...s, conclusion: c })} onSubmitted={setStudy} />}
      {tab === "history" && <HistoryPanel id={s.id} key={s.status} />}

      {dialog === "sign" && (
        <Modal title="Подписать заключение?" confirmText="Подписать" onConfirm={() => action("sign", undefined, "Заключение подписано")} onClose={() => setDialog(null)}>
          <p>После подписи пациент увидит заключение. Изменить его можно будет только через поправку.</p>
        </Modal>
      )}
      {(dialog === "cancel" || dialog === "return" || dialog === "amend") && (
        <Modal
          title={{ cancel: "Отменить исследование?", return: "Вернуть на доработку", amend: "Поправка к подписанному заключению" }[dialog]}
          confirmText={{ cancel: "Отменить исследование", return: "Вернуть", amend: "Начать поправку" }[dialog]}
          danger={dialog === "cancel"} confirmDisabled={text.trim().length < 5}
          onConfirm={() => action(dialog, dialog === "return" ? { comment: text } : { reason: text },
            { cancel: "Исследование отменено", return: "Возвращено целителю", amend: "Исследование снова в работе" }[dialog])}
          onClose={() => { setDialog(null); setText(""); }}>
          <label>{dialog === "return" ? "Что исправить" : "Причина"}
            <textarea rows={3} value={text} onChange={e => setText(e.target.value)} autoFocus />
          </label>
          <small className="muted">Минимум 5 символов</small>
        </Modal>
      )}
      {dialog === "assign" && <AssignDialog current={s.assignee?.id} value={doctorId} onChange={setDoctorId}
        onConfirm={() => action("assign", { doctorId: Number(doctorId) }, "Целитель назначен")} onClose={() => setDialog(null)} />}
    </section>
  );
}

function AssignDialog({ current, value, onChange, onConfirm, onClose }: { current?: number; value: string; onChange: (v: string) => void; onConfirm: () => void; onClose: () => void }) {
  const [doctors, setDoctors] = useState<{ id: number; name: string }[]>([]);
  useEffect(() => { api<{ doctors: { id: number; name: string }[] }>("/api/dashboard").then(d => setDoctors(d.doctors)); }, []);
  return (
    <Modal title="Назначить целителя" confirmText="Назначить" confirmDisabled={!value} onConfirm={onConfirm} onClose={onClose}>
      <label>Сердцевед
        <select value={value} onChange={e => onChange(e.target.value)}>
          <option value="">Выберите целителя</option>
          {doctors.map(d => <option key={d.id} value={d.id} disabled={d.id === current}>{d.name}{d.id === current ? " (сейчас)" : ""}</option>)}
        </select>
      </label>
    </Modal>
  );
}

// ---------- Находки ИИ ----------
function AiPanel({ study, onChange }: { study: Study; onChange: () => void }) {
  const toast = useToast();
  if (study.ai.status === "pending") return <p className="note" role="status"><span className="spinner-inline" /> ИИ анализирует запись…</p>;
  if (study.ai.status === "failed") return <p className="note error" role="alert">ИИ не смог распознать запись. Опишите вручную.</p>;
  async function decide(fid: number, decision: "accepted" | "rejected") {
    try {
      await api(`/api/studies/${study.id}/findings/${fid}`, { body: { decision } });
      onChange();
    } catch (e) { toast(e instanceof ApiError ? e.message : "Ошибка", "error"); }
  }
  return (
    <div>
      <p className="muted">ИИ — подсказка, а не диагноз. Каждую находку целитель принимает или отклоняет. ЧСС по оценке ИИ: <b data-testid="ai-hr">{study.ai.hr}</b> уд/мин</p>
      <div className="table-wrap">
        <table aria-label="Находки ИИ">
          <thead><tr><th>Находка</th><th>Уверенность</th><th>Участок</th><th>Решение</th></tr></thead>
          <tbody>
            {study.findings.map(f => (
              <tr key={f.id} data-testid="finding-row">
                <td>{f.label}</td>
                <td><meter min={0} max={1} value={f.confidence} aria-label={`Уверенность ${Math.round(f.confidence * 100)}%`} /> {Math.round(f.confidence * 100)}%</td>
                <td>{f.startMs !== null ? `${(f.startMs / 1000).toFixed(1)}–${(f.endMs! / 1000).toFixed(1)} с` : "вся запись"}</td>
                <td>
                  {study.can.edit ? (
                    <div className="row" role="group" aria-label={`Решение: ${f.label}`}>
                      <button className="btn btn-small" aria-pressed={f.decision === "accepted"} onClick={() => decide(f.id, "accepted")}>✓ Принять</button>
                      <button className="btn btn-small" aria-pressed={f.decision === "rejected"} onClick={() => decide(f.id, "rejected")}>✕ Отклонить</button>
                    </div>
                  ) : f.decision === "accepted" ? "Принята" : f.decision === "rejected" ? "Отклонена" : <span className="muted">не разобрана</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------- Заключение ----------
type Form = { rhythm: string; hr: string; pr: string; qrs: string; qt: string; findings: string[]; text: string };
const toForm = (c: Conclusion | null): Form => ({
  rhythm: c?.rhythm ?? "", hr: c?.hr?.toString() ?? "", pr: c?.pr?.toString() ?? "", qrs: c?.qrs?.toString() ?? "",
  qt: c?.qt?.toString() ?? "", findings: c?.findings ?? [], text: c?.text ?? "",
});

function ConclusionPanel({ study, onSaved, onSubmitted }: { study: Study; onSaved: (c: Conclusion) => void; onSubmitted: (s: Study) => void }) {
  const toast = useToast();
  const c = study.conclusion;
  const [form, setForm] = useState<Form>(toForm(c));
  const [version, setVersion] = useState(c?.version ?? 0);
  const [dirty, setDirty] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problems, setProblems] = useState<string[]>([]);
  const [conflict, setConflict] = useState<Conclusion | null>(null);
  const [saving, setSaving] = useState(false);

  if (!study.can.edit) {
    if (!c) return <p className="empty">Заключения пока нет</p>;
    return (
      <div className="card">
        <dl className="facts" data-testid="conclusion-view">
          <dt>Ритм</dt><dd>{RHYTHMS[c.rhythm ?? ""] ?? "—"}</dd>
          <dt>ЧСС</dt><dd>{c.hr ?? "—"} уд/мин</dd>
          <dt>PR / QRS / QT</dt><dd>{c.pr ?? "—"} / {c.qrs ?? "—"} / {c.qt ?? "—"} мс</dd>
          <dt>Находки</dt><dd>{c.findings.map(f => CONCLUSION_FINDINGS[f] ?? f).join(", ") || "—"}</dd>
          <dt>Заключение</dt><dd>{c.text || "—"}</dd>
          <dt>Автор</dt><dd>{c.author?.name}, {formatDateTime(c.updatedAt)}</dd>
        </dl>
      </div>
    );
  }

  const set = (patch: Partial<Form>) => { setForm(f => ({ ...f, ...patch })); setDirty(true); };
  const toggle = (code: string) => set({ findings: form.findings.includes(code) ? form.findings.filter(x => x !== code) : [...form.findings, code] });
  const num = (v: string) => (v.trim() === "" ? null : Number(v));

  async function save(e?: FormEvent) {
    e?.preventDefault();
    setSaving(true);
    setErrors({});
    try {
      const saved = await api<Conclusion>(`/api/studies/${study.id}/conclusion`, {
        method: "PUT",
        body: { version, rhythm: form.rhythm || null, hr: num(form.hr), pr: num(form.pr), qrs: num(form.qrs), qt: num(form.qt), findings: form.findings, text: form.text },
      });
      setVersion(saved.version);
      setDirty(false);
      onSaved(saved);
      toast("Черновик сохранён");
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const data = await api<Study>(`/api/studies/${study.id}`);
        setConflict(data.conclusion);
      } else if (err instanceof ApiError) {
        setErrors(err.fields);
        toast(err.message, "error");
      }
      return false;
    } finally { setSaving(false); }
  }

  async function submit() {
    if (dirty && !(await save())) return;
    try {
      const next = await api<Study>(`/api/studies/${study.id}/submit`, { method: "POST" });
      toast("Отправлено на проверку");
      onSubmitted(next);
    } catch (err) {
      if (err instanceof ApiError) setProblems((err.data.problems as string[] | undefined) ?? [err.message]);
    }
  }

  function takeTheirs() {
    if (!conflict) return;
    setForm(toForm(conflict));
    setVersion(conflict.version);
    setDirty(false);
    setConflict(null);
  }

  const err = (k: string) => errors[k] && <span className="field-error">{errors[k]}</span>;
  const numField = (k: "hr" | "pr" | "qrs" | "qt", label: string, unit: string) => (
    <label>{label}
      <span className="with-unit"><input type="number" inputMode="numeric" value={form[k]} onChange={e => set({ [k]: e.target.value })} aria-invalid={!!errors[k]} /> {unit}</span>
      {err(k)}
    </label>
  );

  return (
    <form className="card conclusion" onSubmit={save} noValidate>
      {conflict && (
        <div className="note error" role="alert">
          <p><b>Заключение изменил другой пользователь</b> ({conflict.author?.name}, {formatDateTime(conflict.updatedAt)}). Ваши изменения не сохранены.</p>
          <button type="button" className="btn btn-small" onClick={takeTheirs}>Загрузить свежую версию</button>
        </div>
      )}
      <label>Ритм
        <select value={form.rhythm} onChange={e => set({ rhythm: e.target.value })} aria-invalid={!!errors.rhythm}>
          <option value="">Выберите ритм</option>
          {Object.entries(RHYTHMS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        {err("rhythm")}
      </label>
      <div className="grid-4">
        {numField("hr", "ЧСС", "уд/мин")}
        {numField("pr", "PR", "мс")}
        {numField("qrs", "QRS", "мс")}
        {numField("qt", "QT", "мс")}
      </div>
      <fieldset>
        <legend>Находки</legend>
        <div className="checks">
          {Object.entries(CONCLUSION_FINDINGS).map(([k, v]) => (
            <label key={k} className="check"><input type="checkbox" checked={form.findings.includes(k)} onChange={() => toggle(k)} /> {v}</label>
          ))}
        </div>
        {err("findings")}
      </fieldset>
      <label>Текст заключения
        <textarea rows={5} value={form.text} onChange={e => set({ text: e.target.value })} aria-invalid={!!errors.text} />
        <small className="muted">{form.text.length} / 2000</small>
        {err("text")}
      </label>
      {problems.length > 0 && (
        <div className="note error" role="alert">
          <b>Нельзя отправить на проверку:</b>
          <ul data-testid="submit-problems">{problems.map(p => <li key={p}>{p}</li>)}</ul>
        </div>
      )}
      <div className="row between wrap">
        <span className="muted" data-testid="save-state">{dirty ? "Есть несохранённые изменения" : version ? `Сохранено, версия ${version}` : "Ещё не сохранялось"}</span>
        <div className="row">
          <button className="btn" disabled={saving || !dirty}>Сохранить черновик</button>
          {study.can.submit && <button type="button" className="btn btn-main" onClick={submit} disabled={saving}>Отправить на проверку</button>}
        </div>
      </div>
    </form>
  );
}

// ---------- История ----------
type History = {
  events: { id: number; action: string; details: string; at: string; user: string | null }[];
  versions: { number: number; signedBy: string; signedAt: string; amendReason: string | null; conclusion: Conclusion }[];
};
const ACTIONS: Record<string, string> = {
  "study.create": "Загружено", "study.take": "Взято в работу", "study.assign": "Назначен целитель", "study.submit": "Отправлено на проверку",
  "study.return": "Возвращено на доработку", "study.sign": "Подписано", "study.amend": "Поправка", "study.cancel": "Отменено", "study.report": "Скачан отчёт",
};

function HistoryPanel({ id }: { id: number }) {
  const [h, setH] = useState<History | null>(null);
  useEffect(() => { api<History>(`/api/studies/${id}/history`).then(setH); }, [id]);
  if (!h) return <div className="spinner" role="progressbar" aria-label="Загрузка" />;
  return (
    <div className="stack">
      <ol className="timeline" aria-label="События">
        {h.events.map(e => (
          <li key={e.id}><b>{ACTIONS[e.action] ?? e.action}</b> — {e.user ?? "система"}, {formatDateTime(e.at)}{e.details && <><br /><small className="muted">{e.details}</small></>}</li>
        ))}
      </ol>
      {h.versions.length > 0 && (
        <div>
          <h3>Подписанные версии</h3>
          {h.versions.map(v => (
            <details key={v.number} className="card">
              <summary>Версия {v.number}: {v.signedBy}, {formatDateTime(v.signedAt)}{v.amendReason && ` — поправка: ${v.amendReason}`}</summary>
              <p>{RHYTHMS[v.conclusion.rhythm ?? ""] ?? "—"}, ЧСС {v.conclusion.hr}. {v.conclusion.text}</p>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}
