import { NavLink, Outlet, useNavigate } from "react-router";
import { useAuth } from "../auth";
import { ROLE_NAMES } from "../api";
import { useToast } from "./Toast";

export function Layout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  // Сначала уходим на /login, потом выходим: иначе закрытая страница сама отправит на /login?next=…
  const onLogout = async () => { navigate("/login"); await logout(); toast("Вы вышли из системы"); };
  return (
    <>
      <header className="header">
        <NavLink to="/" className="logo">🩺 MedBook</NavLink>
        <nav aria-label="Главное меню">
          <NavLink to="/doctors">Врачи</NavLink>
          {user && <NavLink to="/appointments">Мои записи</NavLink>}
          {user && <NavLink to="/assistant">Помощник</NavLink>}
          {user?.role === "admin" && <NavLink to="/admin">Пользователи</NavLink>}
          <NavLink to="/playground">Песочница</NavLink>
        </nav>
        <div className="user">
          {user ? (
            <>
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
      <footer className="footer">MedBook — учебное приложение для практики автотестов</footer>
    </>
  );
}
