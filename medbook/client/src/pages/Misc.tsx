import { Link } from "react-router";

export function Rules() {
  return (
    <section className="card">
      <h1>Правила лечебницы</h1>
      <ol>
        <li>Отменить запись можно не позднее чем за сутки.</li>
        <li>Опоздание больше 15 минут — приём переносится.</li>
        <li>Персональные данные обрабатываются только для записи к целителю.</li>
      </ol>
    </section>
  );
}

export function Forbidden() {
  return (
    <section>
      <h1>403 — нет доступа</h1>
      <p>У вашей роли нет прав на эту страницу.</p>
      <Link to="/">На главную</Link>
    </section>
  );
}

export function NotFound() {
  return (
    <section>
      <h1>404 — страница не найдена</h1>
      <Link to="/">На главную</Link>
    </section>
  );
}
