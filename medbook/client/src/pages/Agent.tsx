// /assistant/agent — ИИ-агент (тема 27): помощник сам выполняет действия через инструменты.
// Под каждым ответом — раскрывающийся блок «Что сделал агент»: план и шаги (инструмент, аргументы, результат).
// Перед записью и отменой агент спрашивает «Подтвердить?» — кнопки «Подтвердить» и «Не надо».
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError } from "../api";
import { ModeSwitch } from "./Assistant";

type AgentStep = { n: number; tool: string; args: Record<string, unknown>; ok: boolean; error: string | null; summary: string; warning: string | null };
type AgentReply = {
  reply: string; status: "done" | "needs_confirmation" | "clarify" | "refused" | "step_limit";
  plan: string[]; steps: AgentStep[]; maxSteps: number;
  pending: { id: string; question: string } | null;
};
type Msg = { from: "user"; text: string } | { from: "agent"; text: string; data?: AgentReply };

export function Agent() {
  const [messages, setMessages] = useState<Msg[]>([
    { from: "agent", text: "Здравствуйте! Я ИИ-агент Лечебницы «Мандрагора». Могу сам найти целителя, показать свободное время, записать вас на приём, отменить запись и показать ваши записи. Перед записью и отменой всегда спрошу подтверждение." },
  ]);
  const [text, setText] = useState("");
  const [thinking, setThinking] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => bottom.current?.scrollIntoView({ behavior: "smooth" }), [messages, thinking]);

  async function send(message: string) {
    if (!message || thinking) return;
    setMessages(m => [...m, { from: "user", text: message }]);
    setText("");
    setThinking(true);
    try {
      const r = await api<AgentReply>("/api/assistant/agent", { body: { message } });
      setMessages(m => [...m, { from: "agent", text: r.reply, data: r }]);
    } catch (err) {
      setMessages(m => [...m, { from: "agent", text: "⚠️ " + (err instanceof ApiError ? err.message : "Нет связи с сервером") }]);
    } finally {
      setThinking(false);
    }
  }
  const onSubmit = (e: FormEvent) => { e.preventDefault(); void send(text.trim()); };

  return (
    <section className="chat">
      <h1>ИИ-агент</h1>
      <ModeSwitch />
      <p className="muted">Сам выполняет действия от вашего имени: ищет целителей, смотрит свободное время, записывает и отменяет записи.</p>
      <div className="messages" role="log" aria-label="Переписка с агентом">
        {messages.map((m, i) => m.from === "user"
          ? <div key={i} className="msg msg-user" data-testid="user-message">{m.text}</div>
          : (
            <div key={i} className="msg msg-bot" data-testid="agent-message" data-status={m.data?.status}>
              {m.text}
              {m.data?.pending && i === messages.length - 1 && !thinking && (
                <div className="agent-confirm">
                  <button type="button" className="btn btn-main btn-small" onClick={() => send("да")}>Подтвердить</button>
                  <button type="button" className="btn btn-small" onClick={() => send("нет")}>Не надо</button>
                </div>
              )}
              {m.data && (m.data.steps.length > 0 || m.data.plan.length > 0) && (
                <details className="agent-steps">
                  <summary>Что сделал агент · шагов: {m.data.steps.length} из {m.data.maxSteps}</summary>
                  {m.data.plan.length > 0 && <><b>План:</b><ol aria-label="План агента">{m.data.plan.map((p, j) => <li key={j}>{p}</li>)}</ol></>}
                  {m.data.steps.length > 0 && <><b>Шаги:</b>
                    <ol aria-label="Шаги агента">
                      {m.data.steps.map(s => (
                        <li key={s.n} data-testid="agent-step" data-tool={s.tool}>
                          <code>{s.tool}({JSON.stringify(s.args)})</code> → {s.ok ? "✅" : "❌"} {s.summary}
                          {s.warning && <div className="agent-warning">⚠️ {s.warning}</div>}
                        </li>
                      ))}
                    </ol></>}
                </details>
              )}
            </div>
          ))}
        {thinking && <div className="msg msg-bot typing" aria-label="Агент работает">…</div>}
        <div ref={bottom} />
      </div>
      <form className="row" onSubmit={onSubmit}>
        <input aria-label="Задание для агента" placeholder="Например: запиши меня к нервоведу на завтра" value={text} maxLength={500} onChange={e => setText(e.target.value)} />
        <button className="btn btn-main" disabled={thinking || !text.trim()}>Отправить</button>
      </form>
    </section>
  );
}
