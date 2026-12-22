// Все запросы фронтенда к бэкенду идут через эту функцию.
// Cookie с токеном браузер отправляет сам (credentials: "include").
export class ApiError extends Error {
  constructor(public status: number, message: string, public fields: Record<string, string> = {}) {
    super(message);
  }
}

export async function api<T = unknown>(url: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const isForm = options.body instanceof FormData;
  const res = await fetch(url, {
    method: options.method ?? (options.body ? "POST" : "GET"),
    credentials: "include",
    headers: options.body && !isForm ? { "Content-Type": "application/json" } : undefined,
    body: options.body ? (isForm ? (options.body as FormData) : JSON.stringify(options.body)) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Ошибка ${res.status}`, data.fields);
  return data as T;
}

export type User = {
  id: number; email: string; name: string; phone: string | null;
  role: "patient" | "doctor" | "admin"; blocked: boolean; avatar: string | null;
};
export type Doctor = {
  id: number; name: string; specialty: string; experience: number; rating: number; price: number; room: string; about: string;
};
export type Appointment = {
  id: number; date: string; time: string; reason: string; sms: boolean; status: "booked" | "cancelled" | "done";
  doctor: { id: number; name: string; specialty: string }; patient: { id: number; name: string };
};

export const ROLE_NAMES = { patient: "Пациент", doctor: "Врач", admin: "Администратор" } as const;
export const STATUS_NAMES = { booked: "Запланирована", cancelled: "Отменена", done: "Состоялась" } as const;

export const formatDate = (d: string) => new Date(d + "T12:00:00").toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" });
