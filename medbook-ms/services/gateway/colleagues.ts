// Общий стенд (SHARED_STAND=1): сброс базы запрещён, а «коллеги» каждые 5 секунд что-то делают.
// В микросервисной версии «коллеги» ведут себя как настоящие люди — ходят через gateway по обычному API:
// регистрируются, записывают Бориса к целителю, заводят медкарты. Списки меняются прямо во время твоих тестов.
import { log } from "../../shared/log.ts";
import { ALL_TIMES, isWeekend, ymd } from "../../shared/dates.ts";

const NAMES = ["Тестовый Коллега", "Ольга Ручная", "Пётр Регресс", "Мария Смоук", "Иван Баг-Репорт", "Анна Чек-Лист"];

export function startColleagues(port: number, everyMs = Number(process.env.COLLEAGUES_EVERY_MS ?? 5000)) {
  const base = `http://localhost:${port}`;
  const post = (path: string, body: unknown, token?: string) => fetch(base + path, {
    method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
  });
  const tokenOf = async (email: string) => ((await (await post("/api/test/login-as", { email })).json()) as { token: string }).token;
  let n = 0;
  setInterval(async () => {
    n++;
    const stamp = `${Date.now().toString(36)}${n}`, name = NAMES[n % NAMES.length];
    try {
      if (n % 3 === 0) {
        await post("/api/auth/register", { email: `colleague-${stamp}@medbook.test`, password: "Colleague12345!", name, acceptTerms: true });
      } else if (n % 3 === 1) {
        const d = new Date();
        d.setDate(d.getDate() + 1 + Math.floor(Math.random() * 20));
        while (isWeekend(ymd(d))) d.setDate(d.getDate() + 1);
        await post("/api/appointments", { doctorId: 1 + Math.floor(Math.random() * 23), date: ymd(d), time: ALL_TIMES[Math.floor(Math.random() * ALL_TIMES.length)],
          reason: `Запись от коллеги ${stamp}` }, await tokenOf("boris@medbook.test"));
      } else {
        await post("/api/patients", { fullName: `${name} ${stamp}`, birthDate: "1980-01-01", sex: "M" }, await tokenOf("nurse@medbook.test"));
      }
    } catch (e) { log(`коллеги: ${(e as Error).message}`, "warn"); }
  }, everyMs).unref();
}
