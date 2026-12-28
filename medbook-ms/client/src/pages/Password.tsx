// «Забыли пароль?»: email → письмо со ссылкой (смотреть в тестовой почте /mail) → новый пароль
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { api, ApiError } from "../api";

export function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState("");
  const [error, setError] = useState("");
  async function onSubmit(e: FormEvent) {
    e.preventDefault(); setError("");
    try { setSent((await api<{ message: string }>("/api/auth/forgot", { body: { email } })).message); }
    catch (err) { setError(err instanceof ApiError ? err.message : "Нет связи с сервером"); }
  }
  return (
    <section className="card narrow">
      <h1>Восстановление пароля</h1>
      {sent ? <p role="status" className="note ok">{sent}</p> : (
        <form onSubmit={onSubmit} noValidate>
          <label>Email<input type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="username" /></label>
          {error && <p role="alert" className="note error">{error}</p>}
          <button className="btn btn-main">Отправить ссылку</button>
        </form>
      )}
      <p className="muted"><Link to="/login">Вернуться ко входу</Link></p>
    </section>
  );
}

export function ResetPassword() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  async function onSubmit(e: FormEvent) {
    e.preventDefault(); setError("");
    try {
      await api("/api/auth/reset", { body: { token: params.get("token"), password } });
      navigate("/login?reset=1");
    } catch (err) { setError(err instanceof ApiError ? err.message : "Нет связи с сервером"); }
  }
  return (
    <section className="card narrow">
      <h1>Новый пароль</h1>
      <form onSubmit={onSubmit} noValidate>
        <label>Новый пароль<input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" /></label>
        <small className="muted">Минимум 8 символов, буква и цифра</small>
        {error && <p role="alert" className="note error">{error}</p>}
        <button className="btn btn-main">Сохранить пароль</button>
      </form>
    </section>
  );
}
