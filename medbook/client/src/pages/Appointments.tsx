import { useEffect, useState } from "react";
import { api, ApiError, formatDate, STATUS_NAMES, type Appointment } from "../api";
import { useAuth } from "../auth";
import { Modal } from "../components/Modal";
import { useToast } from "../components/Toast";

const TABS = [
  { key: "upcoming", label: "Предстоящие" },
  { key: "past", label: "Прошедшие" },
  { key: "cancelled", label: "Отменённые" },
  { key: "", label: "Все" },
];

export function Appointments() {
  const { user } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState("upcoming");
  const [rows, setRows] = useState<Appointment[] | null>(null);
  const [toCancel, setToCancel] = useState<Appointment | null>(null);

  const load = () => {
    setRows(null);
    api<Appointment[]>(`/api/appointments${tab ? `?status=${tab}` : ""}`).then(setRows);
  };
  useEffect(load, [tab]);

  async function cancel() {
    if (!toCancel) return;
    try {
      await api(`/api/appointments/${toCancel.id}/cancel`, { method: "POST" });
      toast("Запись отменена");
      load();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Ошибка", "error");
    }
    setToCancel(null);
  }

  async function complete(a: Appointment) {
    await api(`/api/appointments/${a.id}/complete`, { method: "POST" });
    toast("Приём отмечен как состоявшийся");
    load();
  }

  const isDoctor = user?.role === "doctor";
  return (
    <section>
      <div className="row between">
        <h1>{isDoctor ? "Мои пациенты" : "Мои записи"}</h1>
        <a href="/api/appointments/export.csv" className="btn btn-small" download>⬇ Скачать CSV</a>
      </div>
      <div role="tablist" className="tabs">
        {TABS.map(t => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}>{t.label}</button>
        ))}
      </div>
      {!rows && <div className="spinner" role="progressbar" aria-label="Загрузка" />}
      {rows && !rows.length && <p className="empty">Записей нет</p>}
      {rows && rows.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Дата</th><th>Время</th><th>{isDoctor ? "Пациент" : "Врач"}</th><th>Причина</th><th>Статус</th><th></th></tr>
            </thead>
            <tbody>
              {rows.map(a => (
                <tr key={a.id} data-testid="appointment-row">
                  <td>{formatDate(a.date)}</td>
                  <td>{a.time}</td>
                  <td>{isDoctor ? a.patient.name : <>{a.doctor.name}<br /><small className="muted">{a.doctor.specialty}</small></>}</td>
                  <td>{a.reason}</td>
                  <td><span className={`status status-${a.status}`}>{STATUS_NAMES[a.status]}</span></td>
                  <td>
                    {a.status === "booked" && !isDoctor && (
                      <button className="btn btn-small btn-danger" onClick={() => setToCancel(a)}>Отменить</button>
                    )}
                    {a.status === "booked" && isDoctor && (
                      <button className="btn btn-small" onClick={() => complete(a)}>Приём состоялся</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {toCancel && (
        <Modal title="Отменить запись?" confirmText="Да, отменить" danger onConfirm={cancel} onClose={() => setToCancel(null)}>
          <p>{toCancel.doctor.name}, {formatDate(toCancel.date)} в {toCancel.time}</p>
        </Modal>
      )}
    </section>
  );
}
