// Кто сейчас вошёл. При открытии сайта спрашиваем у сервера GET /api/auth/me:
// если cookie с токеном есть и он живой — получаем пользователя, иначе — гость.
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router";
import { api, type User } from "./api";
import { connectRealtime, disconnectRealtime } from "./realtime";

type Auth = { user: User | null; loading: boolean; setUser: (u: User | null) => void; logout: () => Promise<void> };
const AuthContext = createContext<Auth>(null!);
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    api<{ user: User }>("/api/auth/me").then(r => setUser(r.user)).catch(() => setUser(null)).finally(() => setLoading(false));
  }, []);
  const logout = async () => { await api("/api/auth/logout", { method: "POST" }); setUser(null); };
  // Вошли — открываем WebSocket, вышли — закрываем
  useEffect(() => { if (user) connectRealtime(); else disconnectRealtime(); }, [user?.id]);
  return <AuthContext.Provider value={{ user, loading, setUser, logout }}>{children}</AuthContext.Provider>;
}

// Обёртка для закрытых страниц: гостя отправляет на /login, чужую роль — на /forbidden
export function Protected({ roles, children }: { roles?: User["role"][]; children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <p className="muted">Загрузка…</p>;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname)}`} replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/forbidden" replace />;
  return <>{children}</>;
}

// Модуль ЭКГ: сотрудники Крыла сердечных недугов и пациенты (staffOnly — только сотрудники)
export function EcgOnly({ staffOnly, children }: { staffOnly?: boolean; children: ReactNode }) {
  const { user } = useAuth();
  if (!user?.ecgStaff && (staffOnly || user?.role !== "patient")) return <Navigate to="/forbidden" replace />;
  return <>{children}</>;
}
