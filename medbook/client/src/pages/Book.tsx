import { useEffect, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router";
import { api, ApiError, type Doctor } from "../api";
import { useToast } from "../components/Toast";
import { useConfig } from "../config";

const todayStr = () => {
  const d = new Date(), p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

export function Book() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { flags } = useConfig();
  const [doctor, setDoctor] = useState<Doctor | null>(null);
  const [date, setDate] = useState("");
  const [slots, setSlots] = useState<{ time: string; free: boolean }[] | null>(null);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [time, setTime] = useState("");
  const [reason, setReason] = useState("");
  const [sms, setSms] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);

  useEffect(() => { api<Doctor>(`/api/doctors/${id}`).then(setDoctor); }, [id]);

  // Выбрали дату → грузим свободное время (сервер отвечает медленно)
  useEffect(() => {
    if (!date) return;
    setTime(""); setSlots(null); setLoadingSlots(true);
    api<{ slots: { time: string; free: boolean }[] }>(`/api/doctors/${id}/slots?date=${date}`)
      .then(r => setSlots(r.slots)).finally(() => setLoadingSlots(false));
  }, [date, id]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const found: Record<string, string> = {};
    if (!date) found.date = "Выберите дату";
    if (!time) found.time = "Выберите время";
    if (reason.trim().length < 3) found.reason = "Опишите причину (минимум 3 символа)";
    setErrors(found);
    if (Object.keys(found).length) return;
    setSending(true);
    try {
      await api("/api/appointments", { body: { doctorId: Number(id), date, time, reason, sms: flags.smsNotifications && sms } });
      toast("Вы записаны! Ждём вас на приёме");
      navigate("/appointments");
    } catch (err) {
      if (err instanceof ApiError) { setErrors(err.fields); toast(err.message, "error"); }
    } finally {
      setSending(false);
    }
  }

  if (!doctor) return <div className="spinner" role="progressbar" aria-label="Загрузка" />;
  return (
    <section className="card narrow">
      <h1>Запись к целителю</h1>
      <p><b>{doctor.name}</b> · {doctor.specialty} · {doctor.price} BYN</p>
      <form onSubmit={onSubmit} noValidate>
        <label>Дата приёма
          <input type="date" value={date} min={todayStr()} onChange={e => setDate(e.target.value)} />
          {errors.date && <small className="field-error">{errors.date}</small>}
        </label>

        <fieldset>
          <legend>Время</legend>
          {!date && <p className="muted">Сначала выберите дату</p>}
          {loadingSlots && <p className="muted" role="status">Загружаем свободное время…</p>}
          {slots && !slots.length && <p className="empty">В этот день целитель не принимает</p>}
          <div className="slots">
            {slots?.map(s => (
              <label key={s.time} className={`slot ${s.free ? "" : "busy"}`}>
                <input type="radio" name="time" value={s.time} disabled={!s.free} checked={time === s.time} onChange={() => setTime(s.time)} />
                {s.time}
              </label>
            ))}
          </div>
          {errors.time && <small className="field-error">{errors.time}</small>}
        </fieldset>

        <label>Причина обращения
          <textarea value={reason} maxLength={200} rows={3} onChange={e => setReason(e.target.value)} />
          <small className="muted" aria-live="polite">{reason.length} / 200</small>
          {errors.reason && <small className="field-error">{errors.reason}</small>}
        </label>

        {/* Фича smsNotifications выключена — галочки нет */}
        {flags.smsNotifications && (
          <label className="check">
            <input type="checkbox" checked={sms} onChange={e => setSms(e.target.checked)} /> Прислать SMS-подтверждение
          </label>
        )}

        <button className="btn btn-main" disabled={sending}>{sending ? "Записываем…" : "Записаться"}</button>
      </form>
    </section>
  );
}
