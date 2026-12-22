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
  // Вход в два шага: после верного пароля сервер присылает «билет», и мы просим код
  const [ticket, setTicket] = useState("");
  const [code, setCode] = useState("");
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();

  // Переходим только на свои адреса (начинаются с одного «/»), чужие ссылки игнорируем
  const nextRaw = params.get("next") ?? "";
  const next = nextRaw.startsWith("/") && !nextRaw.startsWith("//") ? nextRaw : "/";
  const oauthMessage = OAUTH_MESSAGES[params.get("oauth") ?? ""];

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (ticket) {
        const r = await api<{ user: User }>("/api/auth/2fa", { body: { ticket, code: code.trim() } });
        setUser(r.user);
        navigate(next);
        return;
      }
      const r = await api<{ user?: User; twoFactorRequired?: boolean; ticket?: string }>("/api/auth/login", { body: { email, password } });
      if (r.twoFactorRequired && r.ticket) { setTicket(r.ticket); return; }
      setUser(r.user!);
      navigate(next);
    } catch (err) {
      // Билет протух (5 минут) — начинаем вход заново
      if (ticket && err instanceof ApiError && err.status === 401 && err.message !== "Неверный код") { setTicket(""); setCode(""); }
      setError(err instanceof ApiError ? err.message : "Нет связи с сервером");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card narrow">
      <h1>Вход</h1>
      {params.get("registered") && <p role="status" className="note ok">Аккаунт создан. Теперь войдите.</p>}
      {params.get("reset") && <p role="status" className="note ok">Пароль изменён. Войдите с новым паролем.</p>}
      {oauthMessage && <p role="alert" className="note error">{oauthMessage}</p>}
      {ticket ? (
        <form onSubmit={onSubmit} noValidate>
          <p>Вход в два шага. Введите 6-значный код из приложения-аутентификатора.</p>
          <label>Код подтверждения
            <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={e => setCode(e.target.value)} autoFocus />
          </label>
          {error && <p role="alert" className="note error">{error}</p>}
          <button className="btn btn-main" disabled={busy}>{busy ? "Проверяем…" : "Подтвердить"}</button>
          <button type="button" className="btn" onClick={() => { setTicket(""); setCode(""); setError(""); }}>Назад</button>
        </form>
      ) : (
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
      )}
      {!ticket && <>
        <p className="muted">или</p>
        {/* Обычная ссылка, не fetch: браузер должен уйти на страницу провайдера и вернуться */}
        <a className="btn" href={`/api/auth/oauth/start?next=${encodeURIComponent(next)}`}>Войти через MedID</a>
      </>}
      <p className="muted"><Link to="/forgot-password">Забыли пароль?</Link></p>
      <p className="muted">Нет аккаунта? <Link to="/register">Зарегистрироваться</Link></p>
    </section>
  );
}

const OAUTH_MESSAGES: Record<string, string> = {
  cancelled: "Вход через MedID отменён",
  blocked: "Пользователь заблокирован",
  state: "Не удалось войти через MedID: устаревшая или чужая ссылка. Попробуйте ещё раз",
  error: "Не удалось войти через MedID. Попробуйте ещё раз",
};
