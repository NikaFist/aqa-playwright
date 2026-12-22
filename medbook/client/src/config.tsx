// Окружение и включённые фичи (feature flags) — с сервера, GET /api/config
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "./api";

export type AppConfig = { env: string; flags: { onlinePayments: boolean; smsNotifications: boolean }; sharedStand: boolean };
const DEFAULT: AppConfig = { env: "local", flags: { onlinePayments: false, smsNotifications: false }, sharedStand: false };
const ConfigContext = createContext<AppConfig>(DEFAULT);
export const useConfig = () => useContext(ConfigContext);

export function ConfigProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState(DEFAULT);
  useEffect(() => { api<AppConfig>("/api/config").then(setConfig).catch(() => {}); }, []);
  return <ConfigContext.Provider value={config}>{children}</ConfigContext.Provider>;
}
