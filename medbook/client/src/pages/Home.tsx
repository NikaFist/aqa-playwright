import { useEffect, useState } from "react";
import { Link } from "react-router";
import { api } from "../api";
import { useAuth } from "../auth";

export function Home() {
  const { user } = useAuth();
  const [summary, setSummary] = useState<{ upcoming: number; total: number } | null>(null);
  useEffect(() => {
    if (user) api<{ upcoming: number; total: number }>("/api/appointments/summary").then(setSummary);
  }, [user]);

  if (!user) {
    return (
      <section className="hero">
        <h1>Запись к врачу за минуту</h1>
        <p>23 врача, 8 специальностей. Выберите врача и удобное время.</p>
        <div className="row">
          <Link to="/doctors" className="btn btn-main">Найти врача</Link>
          <Link to="/login" className="btn">Войти</Link>
        </div>
      </section>
    );
  }
  return (
    <section>
      <h1>Здравствуйте, {user.name}!</h1>
      <div className="tiles">
        <div className="tile" data-testid="upcoming-count">
          <b>{summary?.upcoming ?? "…"}</b><span>предстоящих записей</span>
        </div>
        <div className="tile">
          <b>{summary?.total ?? "…"}</b><span>записей всего</span>
        </div>
      </div>
      <div className="row">
        {user.role === "patient" && <Link to="/doctors" className="btn btn-main">Записаться к врачу</Link>}
        <Link to="/appointments" className="btn">{user.role === "doctor" ? "Мои пациенты" : "Мои записи"}</Link>
      </div>
    </section>
  );
}
