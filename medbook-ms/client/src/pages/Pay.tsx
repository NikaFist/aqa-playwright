// Оплата приёма. Форма карты — в iframe с сайта провайдера PayDemo (другой порт = другой «сайт»).
// MedBook узнаёт результат двумя путями:
// 1) виджет шлёт сообщение странице (postMessage) — «пользователь нажал, банк ответил»;
// 2) провайдер шлёт вебхук серверу MedBook, и только после него оплата считается подтверждённой.
//    Об этом сервер сообщает по WebSocket, а страница ещё и переспрашивает раз в 2 секунды.
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { api, ApiError, type Payment } from "../api";
import { onServerEvent } from "../realtime";

export function Pay() {
  const { id } = useParams();
  const [widgetUrl, setWidgetUrl] = useState("");
  const [amount, setAmount] = useState(0);
  const [payment, setPayment] = useState<Payment | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");

  const start = () => {
    setError(""); setSubmitted(false); setPayment(null); setWidgetUrl("");
    api<{ widgetUrl: string; amount: number }>(`/api/appointments/${id}/pay`, { method: "POST" })
      .then(r => { setWidgetUrl(r.widgetUrl); setAmount(r.amount); })
      .catch(e => setError(e instanceof ApiError ? e.message : "Нет связи с сервером"));
  };
  useEffect(start, [id]);

  const check = (refresh = false) =>
    api<{ payment: Payment | null }>(`/api/appointments/${id}/payment${refresh ? "?refresh=1" : ""}`).then(r => setPayment(r.payment)).catch(() => {});

  // Сообщение из iframe: проверяем, что оно ИМЕННО от провайдера (origin), — чужим сообщениям не верим
  useEffect(() => {
    if (!widgetUrl) return;
    const origin = new URL(widgetUrl).origin;
    const onMessage = (e: MessageEvent) => { if (e.origin === origin && e.data?.source === "paydemo") setSubmitted(true); };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [widgetUrl]);

  // Ждём подтверждения: WebSocket + переспрос раз в 2 секунды
  useEffect(() => {
    if (!submitted || payment?.status === "paid" || payment?.status === "failed") return;
    const off = onServerEvent("payment", e => { if (e.appointmentId === Number(id)) check(); });
    const t = setInterval(() => check(), 2000);
    check();
    return () => { off(); clearInterval(t); };
  }, [submitted, payment?.status]);

  return (
    <section className="card narrow">
      <h1>Оплата приёма</h1>
      <p><Link to="/appointments">← Мои записи</Link></p>
      {error && <p role="alert" className="note error">{error}</p>}
      {payment?.status === "paid" ? (
        <p role="status" className="note ok">Оплата {payment.amount} BYN получена. Чек отправлен на почту.</p>
      ) : payment?.status === "failed" ? (
        <>
          <p role="alert" className="note error">Оплата не прошла: {payment.error}</p>
          <button className="btn btn-main" onClick={start}>Попробовать снова</button>
        </>
      ) : (
        <>
          {widgetUrl && <p>К оплате: <b>{amount} BYN</b></p>}
          {widgetUrl && <iframe className="pay-frame" title="Оплата картой PayDemo" src={widgetUrl} />}
          {submitted && (
            <div role="status" className="note">
              Ждём подтверждения от платёжной системы…{" "}
              <button type="button" className="btn btn-small" onClick={() => check(true)}>Проверить сейчас</button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
