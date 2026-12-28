// Все запросы приложения к серверу MedBook.
//
// Отличия от веба:
// - вход хранится не в cookie, а в защищённом хранилище телефона (SecureStore), и токен
//   приложение само кладёт в заголовок Authorization: Bearer … — так делают почти все мобильные приложения;
// - адрес сервера не «тот же сайт»: телефон должен знать IP компьютера, где запущен MedBook.
//   По умолчанию берём IP компьютера, с которого Expo отдаёт приложение, и порт 3000.
//   Поменять можно на экране «Профиль → Сервер» (как переключение стендов dev/stage).
import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";

const TOKEN_KEY = "medbook_token";
const SERVER_KEY = "medbook_server";

// Адрес по умолчанию:
// 1) переменная EXPO_PUBLIC_MEDBOOK_URL при запуске (npx expo start) — например, отдельный стенд для автотестов;
// 2) иначе IP компьютера из hostUri — адреса Metro-сервера Expo, например "192.168.1.5:8081", и порт 3000
function defaultServer() {
  if (process.env.EXPO_PUBLIC_MEDBOOK_URL) return process.env.EXPO_PUBLIC_MEDBOOK_URL;
  const host = Constants.expoConfig?.hostUri?.split(":")[0];
  return `http://${host || "localhost"}:3000`;
}

let server = defaultServer();
let token: string | null = null;

export async function loadSaved() {
  token = await SecureStore.getItemAsync(TOKEN_KEY);
  server = (await SecureStore.getItemAsync(SERVER_KEY)) || defaultServer();
  return { token, server };
}

export const getServer = () => server;
export async function setServer(url: string) {
  server = url.replace(/\/+$/, "");
  await SecureStore.setItemAsync(SERVER_KEY, server);
}
export async function resetServer() {
  server = defaultServer();
  await SecureStore.deleteItemAsync(SERVER_KEY);
}

export async function setToken(t: string | null) {
  token = t;
  if (t) await SecureStore.setItemAsync(TOKEN_KEY, t);
  else await SecureStore.deleteItemAsync(TOKEN_KEY);
}

export class ApiError extends Error {
  constructor(public status: number, message: string, public fields: Record<string, string> = {}) {
    super(message);
  }
}

export async function api<T = unknown>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(server + path, {
      method: options.method ?? (options.body ? "POST" : "GET"),
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(0, `Нет связи с сервером ${server}`);
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Ошибка ${res.status}`, data.fields);
  return data as T;
}

// ===== Типы ответов сервера =====
export type User = { id: number; email: string; name: string; phone: string | null; role: "patient" | "nurse" | "doctor" | "head" | "admin" };
export type Doctor = { id: number; name: string; specialty: string; experience: number; rating: number; price: number; room: string; about: string };
export type DoctorsPage = { items: Doctor[]; total: number; page: number; limit: number; pages: number };
export type Appointment = {
  id: number; date: string; time: string; reason: string; status: "booked" | "cancelled" | "done";
  smsStatus: "queued" | "sent" | "failed" | null; price: number;
  payment: { status: "pending" | "paid" | "failed"; amount: number; error: string | null } | null;
  doctor: { id: number; name: string; specialty: string };
};

export const ROLE_NAMES = { patient: "Пациент", nurse: "Сестра-травница", doctor: "Целитель", head: "Заведующая", admin: "Смотритель" } as const;
export const STATUS_NAMES = { booked: "Запланирована", cancelled: "Отменена", done: "Состоялась" } as const;

export const formatDate = (d: string) =>
  new Date(d + "T12:00:00").toLocaleDateString("ru-RU", { day: "numeric", month: "long", weekday: "short" });

// Ближайшие будние дни — для выбора даты записи
export function nextWorkdays(count = 10) {
  const days: string[] = [];
  const d = new Date();
  while (days.length < count) {
    d.setDate(d.getDate() + 1);
    if (d.getDay() !== 0 && d.getDay() !== 6) {
      const p = (n: number) => String(n).padStart(2, "0");
      days.push(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`);
    }
  }
  return days;
}
