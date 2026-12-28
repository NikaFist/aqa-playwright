// Даты в формате 2026-12-31 по местному времени сервера
export function ymd(d: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export const today = () => ymd(new Date());

// Рабочие часы: приём каждые 30 минут с 09:00 до 16:30, только по будням
export const ALL_TIMES = Array.from({ length: 16 }, (_, i) =>
  `${String(9 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);

export function isWeekend(date: string) {
  const day = new Date(date + "T12:00:00").getDay();
  return day === 0 || day === 6;
}
export const isValidDate = (s: unknown): s is string =>
  typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(s + "T12:00:00").getTime());

// Дата и время в местном времени сервера: 2026-12-22T10:15:00.
// Строки такого вида можно сравнивать как текст: раньше = «меньше»
export function stamp(d: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${ymd(d)}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
export const now = () => stamp(new Date());
export const hoursFrom = (from: string, h: number) => stamp(new Date(new Date(from).getTime() + h * 3600_000));
