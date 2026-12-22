import { useState, type FormEvent } from "react";
import { api, ApiError, ROLE_NAMES, type User } from "../api";
import { useAuth } from "../auth";
import { useToast } from "../components/Toast";

export function Profile() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const [name, setName] = useState(user!.name);
  const [phone, setPhone] = useState(user!.phone ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pw, setPw] = useState({ currentPassword: "", newPassword: "" });
  const [pwErrors, setPwErrors] = useState<Record<string, string>>({});

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    try {
      setUser(await api<User>("/api/profile", { method: "PUT", body: { name, phone } }));
      setErrors({});
      toast("Профиль сохранён");
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fields);
    }
  }

  async function uploadAvatar(file: File | undefined) {
    if (!file) return;
    const form = new FormData();
    form.append("avatar", file);
    try {
      setUser(await api<User>("/api/profile/avatar", { body: form }));
      toast("Фото обновлено");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Ошибка загрузки", "error");
    }
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    try {
      await api("/api/profile/password", { method: "PUT", body: pw });
      setPw({ currentPassword: "", newPassword: "" });
      setPwErrors({});
      toast("Пароль изменён");
    } catch (err) {
      if (err instanceof ApiError) setPwErrors(err.fields);
    }
  }

  return (
    <section className="stack">
      <h1>Профиль</h1>
      <div className="card">
        <div className="row">
          {user!.avatar ? <img src={user!.avatar} alt="Фото профиля" className="avatar" /> : <div className="avatar placeholder">👤</div>}
          <div>
            <p><b>{user!.email}</b><br /><span className="muted">{ROLE_NAMES[user!.role]}</span></p>
            <label className="btn btn-small file-btn">Загрузить фото
              <input type="file" accept="image/png,image/jpeg" onChange={e => uploadAvatar(e.target.files?.[0])} hidden />
            </label>
            <small className="muted"> PNG или JPEG, до 1 МБ</small>
          </div>
        </div>
      </div>

      <form className="card" onSubmit={saveProfile} noValidate>
        <h2>Личные данные</h2>
        <label>Имя
          <input value={name} onChange={e => setName(e.target.value)} />
          {errors.name && <small className="field-error">{errors.name}</small>}
        </label>
        <label>Телефон
          <input type="tel" value={phone} onChange={e => setPhone(e.target.value)} />
          {errors.phone && <small className="field-error">{errors.phone}</small>}
        </label>
        <button className="btn btn-main">Сохранить</button>
      </form>

      <form className="card" onSubmit={changePassword} noValidate>
        <h2>Смена пароля</h2>
        <label>Текущий пароль
          <input type="password" value={pw.currentPassword} onChange={e => setPw({ ...pw, currentPassword: e.target.value })} autoComplete="current-password" />
          {pwErrors.currentPassword && <small className="field-error">{pwErrors.currentPassword}</small>}
        </label>
        <label>Новый пароль
          <input type="password" value={pw.newPassword} onChange={e => setPw({ ...pw, newPassword: e.target.value })} autoComplete="new-password" />
          {pwErrors.newPassword && <small className="field-error">{pwErrors.newPassword}</small>}
        </label>
        <button className="btn">Сменить пароль</button>
      </form>
    </section>
  );
}
