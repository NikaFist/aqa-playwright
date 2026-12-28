import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { useAuth } from "../auth";
import { ROLE_NAMES } from "../api";
import { useToast } from "./Toast";
import { Bell } from "./Bell";
import { useConfig } from "../config";

export function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  // Сначала уходим на /login, потом выходим: иначе закрытая страница сама отправит на /login?next=…
  const onLogout = async () => { navigate("/login"); await logout(); toast("Вы вышли из системы"); };
  const role = user?.role;
  const { env, sharedStand } = useConfig();
  // Мобильное меню («бургер»): на узком экране ссылки спрятаны под кнопкой «Меню».
  // Перешли на другую страницу — меню закрывается
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setMenuOpen(false), [location.pathname]);
  return (
    <>
      <header className={`header${menuOpen ? " open" : ""}`}>
        <NavLink to="/" className="logo">🌿 Мандрагора</NavLink>
        {/* Плашка окружения: на каком стенде я сейчас. На проде её нет */}
        {env !== "prod" && <span className="env-badge" data-testid="env-badge">{env.toUpperCase()}{sharedStand ? " · общий" : ""}</span>}
        {/* Кнопка видна только на узком экране (styles.css, @media max-width: 720px) */}
        <button type="button" className="menu-toggle btn btn-small" aria-label="Меню" aria-expanded={menuOpen}
          aria-controls="main-menu" onClick={() => setMenuOpen(o => !o)}>{menuOpen ? "✕" : "☰"}</button>
        <nav aria-label="Главное меню" id="main-menu">
          <NavLink to="/doctors">Целители</NavLink>
          {user && <NavLink to="/appointments">Мои записи</NavLink>}
          {role === "patient" && <NavLink to="/studies">Мои ЭКГ</NavLink>}
          {user?.ecgStaff && <NavLink to="/studies">Исследования</NavLink>}
          {user?.ecgStaff && <NavLink to="/patients">Пациенты</NavLink>}
          {(role === "head" || role === "admin") && <NavLink to="/dashboard">Дашборд</NavLink>}
          {(role === "head" || role === "admin") && <NavLink to="/audit">Журнал</NavLink>}
          {user && <NavLink to="/assistant">Помощник</NavLink>}
          {role === "admin" && <NavLink to="/admin">Пользователи</NavLink>}
          {role === "admin" && <NavLink to="/devices">Аппараты</NavLink>}
          {role === "admin" && <NavLink to="/integrations">Интеграции</NavLink>}
          <NavLink to="/playground">Песочница</NavLink>
        </nav>
        <div className="user">
          {user ? (
            <>
              <Bell />
              <NavLink to="/profile" data-testid="user-menu">
                {user.avatar ? <img src={user.avatar} alt="" className="avatar-sm" /> : "👤"} {user.name}
                <small> · {ROLE_NAMES[user.role]}</small>
              </NavLink>
              <button type="button" className="btn btn-small" onClick={onLogout}>Выйти</button>
            </>
          ) : (
            <>
              <NavLink to="/login">Войти</NavLink>
              <NavLink to="/register" className="btn btn-main btn-small">Регистрация</NavLink>
            </>
          )}
        </div>
      </header>
      <main className="main"><Outlet /></main>
      <footer className="footer">Лечебница «Мандрагора» (MedBook) — учебное приложение для практики автотестов</footer>
    </>
  );
}
