import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useConfig } from "../config";
import { onServerEvent } from "../realtime";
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
  const { flags } = useConfig();
  // SMS ушла или оплата подтвердилась — сервер сообщает по WebSocket, перечитываем список
  useEffect(() => {
    const offs = [onServerEvent("sms", () => api<Appointment[]>(`/api/appointments${tab ? `?status=${tab}` : ""}`).then(setRows)),
                  onServerEvent("payment", () => api<Appointment[]>(`/api/appointments${tab ? `?status=${tab}` : ""}`).then(setRows))];
    return () => offs.forEach(f => f());
  }, [tab]);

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
          <table className="cards" aria-label="Записи">
            <thead>
              <tr><th>Дата</th><th>Время</th><th>{isDoctor ? "Пациент" : "Целитель"}</th><th>Причина</th><th>Статус</th><th>Оплата</th><th></th></tr>
            </thead>
            <tbody>
              {rows.map(a => (
                <tr key={a.id} data-testid="appointment-row">
                  <td data-label="Дата">{formatDate(a.date)}</td>
                  <td data-label="Время">{a.time}</td>
                  <td data-label={isDoctor ? "Пациент" : "Целитель"}>{isDoctor ? a.patient.name : <>{a.doctor.name}<br /><small className="muted">{a.doctor.specialty}</small></>}</td>
                  <td data-label="Причина">{a.reason}</td>
                  <td data-label="Статус">
                    <span className={`status status-${a.status}`}>{STATUS_NAMES[a.status]}</span>
                    {a.smsStatus && <><br /><small className="muted" data-testid="sms-status">SMS: {SMS_NAMES[a.smsStatus]}</small></>}
                  </td>
                  <td data-label="Оплата" data-testid="payment-cell">
                    {a.price} BYN<br />
                    <small className={a.payment?.status === "paid" ? "paid" : "muted"}>{a.payment ? PAY_NAMES[a.payment.status] : "не оплачено"}</small>
                  </td>
                  <td className="actions">
                    {a.status === "booked" && !isDoctor && flags.onlinePayments && a.payment?.status !== "paid" && (
                      <Link className="btn btn-small btn-main" to={`/appointments/${a.id}/pay`}>Оплатить</Link>
                    )}{" "}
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

const SMS_NAMES = { queued: "отправляется", sent: "отправлена", failed: "не отправлена" } as const;
const PAY_NAMES = { pending: "ожидает подтверждения", paid: "оплачено", failed: "ошибка оплаты" } as const;
