// Песочница: элементы, на которых обычно спотыкаются автотесты.
// Каждый блок — отдельное упражнение (см. темы курса).
import { useEffect, useRef, useState, type DragEvent } from "react";
import { Link } from "react-router";

function Dialogs() {
  const [result, setResult] = useState("");
  return (
    <div className="card">
      <h2>1. Системные окна браузера</h2>
      <div className="row wrap">
        <button className="btn" onClick={() => { alert("Это alert"); setResult("alert закрыт"); }}>Показать alert</button>
        <button className="btn" onClick={() => setResult(confirm("Удалить запись?") ? "Удалено" : "Удаление отменено")}>Удалить (confirm)</button>
        <button className="btn" onClick={() => { const n = prompt("Как вас зовут?"); setResult(n ? `Привет, ${n}!` : "Имя не введено"); }}>Спросить имя (prompt)</button>
      </div>
      <p data-testid="dialog-result">{result}</p>
    </div>
  );
}

function NewTab() {
  return (
    <div className="card">
      <h2>2. Новая вкладка</h2>
      <Link to="/rules" target="_blank">Открыть правила клиники в новой вкладке</Link>
    </div>
  );
}

function Frame() {
  const html = `<!doctype html><html lang="ru"><body style="font-family:sans-serif">
    <form onsubmit="event.preventDefault(); document.getElementById('done').textContent = 'Подписка оформлена: ' + document.getElementById('mail').value">
      <label>Email для новостей <input id="mail" type="email"></label>
      <button>Подписаться</button>
    </form><p id="done"></p></body></html>`;
  return (
    <div className="card">
      <h2>3. Iframe (страница внутри страницы)</h2>
      <iframe title="Подписка на новости" srcDoc={html} className="frame" />
    </div>
  );
}

function DragDrop() {
  const [items, setItems] = useState(["Анализ крови", "ЭКГ", "Приём терапевта", "УЗИ"]);
  const dragged = useRef<number | null>(null);
  const onDrop = (e: DragEvent, to: number) => {
    e.preventDefault();
    const from = dragged.current;
    if (from === null || from === to) return;
    const next = [...items];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setItems(next);
  };
  return (
    <div className="card">
      <h2>4. Перетаскивание (drag and drop)</h2>
      <p className="muted">Расставьте обследования в нужном порядке</p>
      <ol className="dnd" aria-label="Порядок обследований">
        {items.map((it, i) => (
          <li key={it} draggable onDragStart={() => (dragged.current = i)} onDragOver={e => e.preventDefault()} onDrop={e => onDrop(e, i)}>☰ {it}</li>
        ))}
      </ol>
      <p data-testid="dnd-order">Порядок: {items.join(" → ")}</p>
    </div>
  );
}

function Hover() {
  const [show, setShow] = useState(false);
  return (
    <div className="card">
      <h2>5. Подсказка при наведении</h2>
      <span className="tip-anchor" onMouseEnter={() => setShow(true)} onMouseLeave={() => setShow(false)} tabIndex={0}
        onFocus={() => setShow(true)} onBlur={() => setShow(false)}>ℹ️ Что такое ОМС?</span>
      {show && <span role="tooltip" className="tooltip">Обязательное медицинское страхование</span>}
    </div>
  );
}

function SlowLoad() {
  const [state, setState] = useState<"idle" | "loading" | "done">("idle");
  const load = () => {
    setState("loading");
    setTimeout(() => setState("done"), 1000 + Math.random() * 3000); // от 1 до 4 секунд — каждый раз по-разному
  };
  return (
    <div className="card">
      <h2>6. Медленная загрузка</h2>
      <button className="btn" onClick={load} disabled={state === "loading"}>Загрузить результаты анализов</button>
      {state === "loading" && <div className="spinner" role="progressbar" aria-label="Загрузка" />}
      {state === "done" && (
        <table aria-label="Результаты анализов">
          <thead><tr><th>Показатель</th><th>Значение</th><th>Норма</th></tr></thead>
          <tbody>
            <tr><td>Гемоглобин</td><td>135 г/л</td><td>120–160</td></tr>
            <tr><td>Лейкоциты</td><td>6,2 ×10⁹/л</td><td>4–9</td></tr>
            <tr><td>Глюкоза</td><td>6,8 ммоль/л</td><td>3,3–5,5</td></tr>
          </tbody>
        </table>
      )}
    </div>
  );
}

function EnableAfterCheck() {
  const [agree, setAgree] = useState(false);
  const [sent, setSent] = useState(false);
  return (
    <div className="card">
      <h2>7. Кнопка, которая включается не сразу</h2>
      <label className="check"><input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} /> Согласна на обработку персональных данных</label>
      <button className="btn btn-main" disabled={!agree} onClick={() => setSent(true)}>Отправить согласие</button>
      {sent && <p role="status">Согласие отправлено</p>}
    </div>
  );
}

// Свой HTML-элемент с теневым DOM (Shadow DOM): его внутренности скрыты от обычного поиска
class MbCounter extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = `<style>button{font:inherit;padding:6px 12px}</style>
      <button type="button">Пульс +1</button> <span>Пульс: <b id="v">60</b></span>`;
    let v = 60;
    root.querySelector("button")!.addEventListener("click", () => { root.getElementById("v")!.textContent = String(++v); });
  }
}
if (!customElements.get("mb-counter")) customElements.define("mb-counter", MbCounter);

function Shadow() {
  return (
    <div className="card">
      <h2>8. Shadow DOM</h2>
      {/* @ts-expect-error свой элемент, TypeScript его не знает */}
      <mb-counter />
    </div>
  );
}

function Disappearing() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!shown) return;
    const t = setTimeout(() => setShown(false), 3000);
    return () => clearTimeout(t);
  }, [shown]);
  return (
    <div className="card">
      <h2>9. Сообщение, которое исчезает</h2>
      <button className="btn" onClick={() => setShown(true)}>Сохранить черновик</button>
      {shown && <p className="note ok" data-testid="flash">Черновик сохранён</p>}
    </div>
  );
}

function Keyboard() {
  const [tags, setTags] = useState<string[]>([]);
  const [value, setValue] = useState("");
  return (
    <div className="card">
      <h2>10. Клавиатура</h2>
      <label>Симптомы (Enter — добавить, Escape — очистить всё)
        <input value={value} onChange={e => setValue(e.target.value)} onKeyDown={e => {
          if (e.key === "Enter" && value.trim()) { e.preventDefault(); setTags([...tags, value.trim()]); setValue(""); }
          if (e.key === "Escape") { setTags([]); setValue(""); }
        }} />
      </label>
      <ul className="tags" aria-label="Симптомы">{tags.map((t, i) => <li key={i}>{t}</li>)}</ul>
    </div>
  );
}

function RandomIds() {
  const [id] = useState(() => "btn-" + Math.random().toString(36).slice(2, 8));
  const [clicks, setClicks] = useState(0);
  return (
    <div className="card">
      <h2>11. Меняющийся id</h2>
      <p className="muted">У этой кнопки id другой при каждом открытии страницы: <code>{id}</code></p>
      <button id={id} className="btn" onClick={() => setClicks(c => c + 1)}>Нажми меня</button>
      <p>Нажатий: <span data-testid="clicks">{clicks}</span></p>
    </div>
  );
}

function ManyFiles() {
  const [names, setNames] = useState<string[]>([]);
  return (
    <div className="card">
      <h2>12. Загрузка нескольких файлов</h2>
      <label>Прикрепите документы
        <input type="file" multiple onChange={e => setNames(Array.from(e.target.files ?? []).map(f => `${f.name} (${f.size} байт)`))} />
      </label>
      <ul aria-label="Выбранные файлы">{names.map(n => <li key={n}>{n}</li>)}</ul>
    </div>
  );
}

export function Playground() {
  return (
    <section className="stack">
      <h1>Песочница</h1>
      <p className="muted">Здесь собраны элементы, на которых часто спотыкаются автотесты. Каждый блок — упражнение.</p>
      <Dialogs /><NewTab /><Frame /><DragDrop /><Hover /><SlowLoad />
      <EnableAfterCheck /><Shadow /><Disappearing /><Keyboard /><RandomIds /><ManyFiles />
    </section>
  );
}
