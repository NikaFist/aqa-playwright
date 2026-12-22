import { useEffect, useState } from "react";
import { api, ApiError, ROLE_NAMES, type User } from "../api";
import { useAuth } from "../auth";
import { useToast } from "../components/Toast";

export function Admin() {
  const { user: me } = useAuth();
  const toast = useToast();
  const [users, setUsers] = useState<User[] | null>(null);
  const [filter, setFilter] = useState("");
  const load = () => { api<User[]>("/api/admin/users").then(setUsers); };
  useEffect(load, []);

  async function change(u: User, body: Partial<Pick<User, "role" | "blocked">>) {
    try {
      await api(`/api/admin/users/${u.id}`, { method: "PATCH", body });
      toast(`Сохранено: ${u.name}`);
      load();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Ошибка", "error");
    }
  }

  const shown = users?.filter(u => (u.name + u.email).toLowerCase().includes(filter.toLowerCase()));
  return (
    <section>
      <h1>Пользователи</h1>
      <input type="search" placeholder="Имя или email" aria-label="Фильтр пользователей" value={filter} onChange={e => setFilter(e.target.value)} />
      <div className="table-wrap">
        <table>
          <thead><tr><th>ID</th><th>Имя</th><th>Email</th><th>Роль</th><th>Статус</th><th></th></tr></thead>
          <tbody>
            {shown?.map(u => (
              <tr key={u.id}>
                <td>{u.id}</td>
                <td>{u.name}</td>
                <td>{u.email}</td>
                <td>
                  <select aria-label={`Роль: ${u.email}`} value={u.role} disabled={u.id === me?.id}
                    onChange={e => change(u, { role: e.target.value as User["role"] })}>
                    {Object.entries(ROLE_NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </td>
                <td>{u.blocked ? <span className="status status-cancelled">Заблокирован</span> : <span className="status status-done">Активен</span>}</td>
                <td>
                  {u.id !== me?.id && (
                    <button className="btn btn-small" onClick={() => change(u, { blocked: !u.blocked })}>
                      {u.blocked ? "Разблокировать" : "Заблокировать"}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
