// Все запросы фронтенда к бэкенду идут через эту функцию.
// Cookie с токеном браузер отправляет сам (credentials: "include").
export class ApiError extends Error {
  // data — весь ответ сервера (бывают дополнительные поля, например problems)
  constructor(public status: number, message: string, public fields: Record<string, string> = {}, public data: Record<string, unknown> = {}) {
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
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Ошибка ${res.status}`, data.fields, data);
  return data as T;
}

export type Role = "patient" | "nurse" | "doctor" | "head" | "admin";
export type User = {
  id: number; email: string; name: string; phone: string | null;
  role: Role; blocked: boolean; avatar: string | null;
  ecgStaff: boolean; // сотрудник Крыла сердечных недугов: доступен модуль ЭКГ
  twoFactor: boolean; // включён вход в два шага (2FA)
};
export type Doctor = {
  id: number; name: string; specialty: string; experience: number; rating: number; price: number; room: string; about: string;
};
export type Payment = { status: "pending" | "paid" | "failed"; amount: number; error: string | null; updatedAt: string };
export type Appointment = {
  id: number; date: string; time: string; reason: string; sms: boolean; status: "booked" | "cancelled" | "done";
  smsStatus: "queued" | "sent" | "failed" | null; price: number; payment: Payment | null;
  doctor: { id: number; name: string; specialty: string }; patient: { id: number; name: string };
};

export const ROLE_NAMES = { patient: "Пациент", nurse: "Сестра-травница", doctor: "Целитель", head: "Заведующая", admin: "Смотритель" } as const;
export const STATUS_NAMES = { booked: "Запланирована", cancelled: "Отменена", done: "Состоялась" } as const;

export const formatDate = (d: string) => new Date(d + "T12:00:00").toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" });

// ===== Крыло сердечных недугов =====
export type Page<T> = { items: T[]; total: number; page: number; size: number; pages: number };
export type StudyStatus = "new" | "in_progress" | "review" | "signed" | "cancelled";
export type Priority = "cito" | "urgent" | "routine";
type Person = { id: number; name: string } | null;

export type StudyListItem = {
  id: number; number: string; priority: Priority; status: StudyStatus;
  patient: { id: number; name: string; mrn: string }; assignee: Person;
  createdAt: string; dueAt: string; overdue: boolean; aiStatus: "pending" | "ready" | "failed";
};
export type Finding = { id: number; code: string; label: string; confidence: number; startMs: number | null; endMs: number | null; decision: "accepted" | "rejected" | null };
export type Marker = { id: number; type: string; timeMs: number; author: Person };
export type Conclusion = {
  version: number; rhythm: string | null; hr: number | null; pr: number | null; qrs: number | null; qt: number | null;
  findings: string[]; text: string; author: Person; updatedAt: string; reviewComment: string | null;
};
export type Study = {
  id: number; number: string; priority: Priority; status: StudyStatus; comment: string | null; cancelReason: string | null;
  patient: { id: number; name: string; mrn: string; birthDate: string | null; sex: "M" | "F" | null };
  device: { id: number; name: string; room: string };
  uploadedBy: Person; assignee: Person; signedBy: Person;
  createdAt: string; dueAt: string; signedAt: string | null; overdue: boolean;
  ai: { status: "pending" | "ready" | "failed"; hr: number | null };
  findings: Finding[]; markers: Marker[]; conclusion: Conclusion | null; signedVersions: number;
  can: { take: boolean; edit: boolean; submit: boolean; sign: boolean; return: boolean; amend: boolean; assign: boolean; cancel: boolean; report: boolean };
};
export type PatientShort = { id: number; mrn: string; fullName: string; birthDate: string | null; age: number | null; sex: "M" | "F" | null; phone: string | null; hasAccount: boolean };
export type PatientFull = PatientShort & {
  allergies: string | null; createdAt: string;
  studies: { id: number; number: string; status: StudyStatus; priority: Priority; createdAt: string }[];
  appointments: { id: number; date: string; time: string; status: Appointment["status"]; doctor: string }[];
  labResults: { id: number; resultId: string; test: string; value: number; unit: string; flag: "low" | "normal" | "high" | null; takenAt: string }[];
};
export type Device = { id: number; name: string; serial: string; room: string; active: boolean };
export type Notification = { id: number; text: string; link: string | null; read: boolean; createdAt: string };

export const STUDY_STATUS = { new: "Новое", in_progress: "В работе", review: "На проверке", signed: "Подписано", cancelled: "Отменено" } as const;
export const PRIORITY = { cito: "Cito", urgent: "Срочно", routine: "Планово" } as const;
export const RHYTHMS: Record<string, string> = {
  sinus: "Синусовый ритм", af: "Фибрилляция предсердий", flutter: "Трепетание предсердий",
  tachy: "Синусовая тахикардия", brady: "Синусовая брадикардия", other: "Другой ритм",
};
export const CONCLUSION_FINDINGS: Record<string, string> = {
  NONE: "Дополнительных находок нет", PVC: "Желудочковые экстрасистолы", PAC: "Наджелудочковые экстрасистолы",
  AVB1: "АВ-блокада I степени", RBBB: "Блокада правой ножки пучка Гиса", ISCH: "Признаки ишемии",
};
export const MARKER_TYPES: Record<string, string> = { P: "Зубец P", QRS: "Комплекс QRS", T: "Зубец T", PVC: "Экстрасистола", AF: "Эпизод ФП", artifact: "Артефакт" };

// 2026-12-22T10:15:00 → «22.12.2026 10:15»
export const formatDateTime = (s: string) => {
  const [d, t] = s.split("T");
  const [y, m, day] = d.split("-");
  return `${day}.${m}.${y}${t ? " " + t.slice(0, 5) : ""}`;
};
