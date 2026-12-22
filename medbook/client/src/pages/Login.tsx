import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { api, ApiError, type User } from "../api";
import { useAuth } from "../auth";

export function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const r = await api<{ user: User }>("/api/auth/login", { body: { email, password } });
      setUser(r.user);
      // Переходим только на свои адреса (начинаются с одного «/»), чужие ссылки игнорируем
      const next = params.get("next") ?? "";
      navigate(next.startsWith("/") && !next.startsWith("//") ? next : "/");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Нет связи с сервером");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card narrow">
      <h1>Вход</h1>
      {params.get("registered") && <p role="status" className="note ok">Аккаунт создан. Теперь войдите.</p>}
      <form onSubmit={onSubmit} noValidate>
        <label>Email
          <input type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="username" />
        </label>
        <div className="field">
          <label htmlFor="password">Пароль</label>
          <span className="with-button">
            <input id="password" type={showPassword ? "text" : "password"} value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" />
            <button type="button" className="btn btn-small" aria-label={showPassword ? "Скрыть пароль" : "Показать пароль"}
              onClick={() => setShowPassword(s => !s)}>{showPassword ? "🙈" : "👁"}</button>
          </span>
        </div>
        {error && <p role="alert" className="note error">{error}</p>}
        <button className="btn btn-main" disabled={busy}>{busy ? "Входим…" : "Войти"}</button>
      </form>
      <p className="muted">Нет аккаунта? <Link to="/register">Зарегистрироваться</Link></p>
    </section>
  );
}
