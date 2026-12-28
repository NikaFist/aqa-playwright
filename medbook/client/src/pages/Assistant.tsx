import { useEffect, useRef, useState, type FormEvent } from "react";
import { NavLink } from "react-router";
import { api, ApiError } from "../api";

// Переключатель режима: чат (отвечает) или агент (действует) — тема 27
export function ModeSwitch() {
  return (
    <nav className="mode-switch" aria-label="Режим помощника">
      <NavLink to="/assistant" end>💬 Чат</NavLink>
      <NavLink to="/assistant/agent">🤖 Агент</NavLink>
    </nav>
  );
}

type Msg = { from: "user" | "bot"; text: string };

export function Assistant() {
  const [messages, setMessages] = useState<Msg[]>([
    { from: "bot", text: "Здравствуйте! Я помощник Лечебницы «Мандрагора». Опишите, что вас беспокоит, — подскажу, к какому целителю записаться." },
  ]);
  const [text, setText] = useState("");
  const [thinking, setThinking] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => bottom.current?.scrollIntoView({ behavior: "smooth" }), [messages, thinking]);

  async function send(e: FormEvent) {
    e.preventDefault();
    const message = text.trim();
    if (!message || thinking) return;
    setMessages(m => [...m, { from: "user", text: message }]);
    setText("");
    setThinking(true);
    try {
      const r = await api<{ reply: string }>("/api/assistant/chat", { body: { message } });
      setMessages(m => [...m, { from: "bot", text: r.reply }]);
    } catch (err) {
      setMessages(m => [...m, { from: "bot", text: "⚠️ " + (err instanceof ApiError ? err.message : "Нет связи с сервером") }]);
    } finally {
      setThinking(false);
    }
  }

  return (
    <section className="chat">
      <h1>ИИ-помощник</h1>
      <ModeSwitch />
      <p className="muted">Подскажет, к какому целителю записаться. Не ставит диагноз и не назначает лечение.</p>
      <div className="messages" role="log" aria-label="Переписка">
        {messages.map((m, i) => (
          <div key={i} className={`msg msg-${m.from}`} data-testid={m.from === "bot" ? "bot-message" : "user-message"}>{m.text}</div>
        ))}
        {thinking && <div className="msg msg-bot typing" aria-label="Помощник печатает">…</div>}
        <div ref={bottom} />
      </div>
      <form className="row" onSubmit={send}>
        <input aria-label="Сообщение" placeholder="Например: часто болит голова" value={text} maxLength={500} onChange={e => setText(e.target.value)} />
        <button className="btn btn-main" disabled={thinking || !text.trim()}>Отправить</button>
      </form>
    </section>
  );
}
