import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { api, ApiError } from "../api";

// Проверки на фронтенде — для удобства пользователя. Настоящая защита — проверки на сервере.
function validate(f: Record<string, string | boolean>) {
  const e: Record<string, string> = {};
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(f.email))) e.email = "Введите корректный email";
  const p = String(f.password);
  if (p.length < 8) e.password = "Пароль — минимум 8 символов";
  else if (!/[a-zA-Zа-яА-Я]/.test(p) || !/\d/.test(p)) e.password = "Пароль должен содержать букву и цифру";
  if (f.confirm !== f.password) e.confirm = "Пароли не совпадают";
  const n = String(f.name).trim();
  if (n.length < 2 || n.length > 50) e.name = "Имя — от 2 до 50 символов";
  if (f.phone && !/^\+?\d{7,15}$/.test(String(f.phone))) e.phone = "Телефон — только цифры, можно с + в начале";
  if (!f.acceptTerms) e.acceptTerms = "Нужно согласие с правилами";
  return e;
}

export function Register() {
  const [form, setForm] = useState({ name: "", email: "", phone: "", password: "", confirm: "", acceptTerms: false });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState("");
  const navigate = useNavigate();
  const set = (k: string, v: string | boolean) => setForm(f => ({ ...f, [k]: v }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setServerError("");
    const found = validate(form);
    setErrors(found);
    if (Object.keys(found).length) return;
    try {
      const { confirm: _c, ...body } = form;
      await api("/api/auth/register", { body });
      navigate("/login?registered=1");
    } catch (err) {
      if (err instanceof ApiError) { setErrors(err.fields); setServerError(err.message); }
      else setServerError("Нет связи с сервером");
    }
  }

  const field = (key: keyof typeof form, label: string, type = "text", hint?: string) => (
    <div className="field">
      <label htmlFor={key}>{label}</label>
      <input id={key} type={type} value={String(form[key])} onChange={e => set(key, e.target.value)}
        aria-invalid={!!errors[key]} aria-describedby={errors[key] ? `${key}-error` : hint ? `${key}-hint` : undefined} />
      {hint && !errors[key] && <small id={`${key}-hint`} className="muted">{hint}</small>}
      {errors[key] && <small id={`${key}-error`} className="field-error">{errors[key]}</small>}
    </div>
  );

  return (
    <section className="card narrow">
      <h1>Регистрация</h1>
      <form onSubmit={onSubmit} noValidate>
        {field("name", "Имя")}
        {field("email", "Email", "email")}
        {field("phone", "Телефон (необязательно)", "tel", "Например, +375291234567")}
        {field("password", "Пароль", "password", "Минимум 8 символов, буква и цифра")}
        {field("confirm", "Повторите пароль", "password")}
        <label className="check">
          <input type="checkbox" checked={form.acceptTerms} onChange={e => set("acceptTerms", e.target.checked)} />
          Я согласна с <Link to="/rules" target="_blank">правилами лечебницы</Link>
        </label>
        {errors.acceptTerms && <small className="field-error">{errors.acceptTerms}</small>}
        {serverError && <p role="alert" className="note error">{serverError}</p>}
        <button className="btn btn-main">Создать аккаунт</button>
      </form>
      <p className="muted">Уже есть аккаунт? <Link to="/login">Войти</Link></p>
    </section>
  );
}
