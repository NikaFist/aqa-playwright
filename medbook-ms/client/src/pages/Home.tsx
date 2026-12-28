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
        <h1>Запись к целителю за минуту</h1>
        <p>23 целителя, 8 специальностей. Выберите целителя и удобное время.</p>
        <div className="row">
          <Link to="/doctors" className="btn btn-main">Найти целителя</Link>
          <Link to="/login" className="btn">Войти</Link>
        </div>
      </section>
    );
  }
  if (user.ecgStaff) return <StaffHome />;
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
        {user.role === "patient" && <Link to="/doctors" className="btn btn-main">Записаться к целителю</Link>}
        <Link to="/appointments" className="btn">{user.role === "doctor" ? "Мои пациенты" : "Мои записи"}</Link>
      </div>
    </section>
  );
}

// Главная для сотрудников Крыла сердечных недугов: что ждёт работы
function StaffHome() {
  const { user } = useAuth();
  const [c, setC] = useState<{ queue: number; mine: number; review: number; overdue: number } | null>(null);
  useEffect(() => { api<{ queue: number; mine: number; review: number; overdue: number }>("/api/studies/counters").then(setC); }, []);
  const role = user!.role;
  return (
    <section>
      <h1>Здравствуйте, {user!.name}!</h1>
      <div className="tiles wrap">
        <Link to="/studies?tab=queue" className="tile" data-testid="home-queue"><b>{c?.queue ?? "…"}</b><span>в очереди</span></Link>
        {role === "doctor" && <Link to="/studies?tab=mine" className="tile" data-testid="home-mine"><b>{c?.mine ?? "…"}</b><span>у меня в работе</span></Link>}
        <Link to="/studies?tab=review" className="tile" data-testid="home-review"><b>{c?.review ?? "…"}</b><span>на проверке</span></Link>
        <Link to="/studies?tab=overdue" className={`tile ${c?.overdue ? "tile-alert" : ""}`} data-testid="home-overdue"><b>{c?.overdue ?? "…"}</b><span>просрочено</span></Link>
      </div>
      <div className="row wrap">
        {(role === "nurse" || role === "admin") && <Link to="/studies/new" className="btn btn-main">Загрузить ЭКГ</Link>}
        <Link to="/studies" className="btn">Все исследования</Link>
        {(role === "head" || role === "admin") && <Link to="/dashboard" className="btn">Дашборд</Link>}
      </div>
    </section>
  );
}
