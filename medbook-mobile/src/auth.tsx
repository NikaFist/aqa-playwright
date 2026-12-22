// Кто вошёл. При запуске читаем токен из SecureStore и спрашиваем сервер GET /api/auth/me
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api, loadSaved, setToken, type User } from "./api";

type Auth = {
  user: User | null; ready: boolean;
  signIn: (token: string, user: User) => Promise<void>;
  signOut: () => Promise<void>;
};
const AuthContext = createContext<Auth>(null!);
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    (async () => {
      const { token } = await loadSaved();
      if (token) {
        try { setUser((await api<{ user: User }>("/api/auth/me")).user); }
        catch { await setToken(null); } // токен протух или сервер недоступен — просим войти заново
      }
      setReady(true);
    })();
  }, []);

  const signIn = async (token: string, u: User) => { await setToken(token); setUser(u); };
  const signOut = async () => { await setToken(null); setUser(null); };
  return <AuthContext.Provider value={{ user, ready, signIn, signOut }}>{children}</AuthContext.Provider>;
}
