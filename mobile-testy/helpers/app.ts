// Помощники для мобильных тестов MedBook
import { $, browser, driver } from "@wdio/globals";
import { EXPO_URL, MEDBOOK_URL } from "../wdio.shared.conf.ts";

// Найти элемент по testID из кода приложения.
// Android: testID становится resource-id. iOS: становится accessibility id (ищется через «~»)
export function byTestId(id: string) {
  return driver.isAndroid ? $(`android=new UiSelector().resourceId("${id}")`) : $(`~${id}`);
}

// Найти элемент по видимому тексту (для кнопок системных окон и т. п.)
export function byText(text: string) {
  return driver.isAndroid ? $(`android=new UiSelector().text("${text}")`) : $(`-ios predicate string:label == "${text}"`);
}

// Открыть приложение (или конкретный экран по «глубокой ссылке»): /doctor/5, /appointments …
// В Expo Go путь к экрану пишется после «/--»: exp://192.168.1.5:8081/--/doctor/5
// Параметры __expo_… выключают окна самого Expo Go (знакомство, плавающая кнопка-шестерёнка),
// которые иначе могут закрыть элементы приложения
export async function openApp(path = "") {
  const url = `${EXPO_URL}${path ? `/--${path}` : ""}?__expo_disable_onboarding=1&__expo_disable_fab=1`;
  if (driver.isAndroid) await driver.execute("mobile: deepLink", { url, package: "host.exp.exponent" });
  else await driver.url(url);
}

// Ближайший будний день (завтра или позже) — первая дата в ленте дат на экране целителя
export function nextWorkday() {
  const d = new Date();
  do d.setDate(d.getDate() + 1); while (d.getDay() === 0 || d.getDay() === 6);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Подготовка данных через API сервера — быстрее и надёжнее, чем через экраны
export async function api(path: string, init: { method?: string; body?: unknown; token?: string } = {}) {
  const res = await fetch(MEDBOOK_URL + path, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers: { "Content-Type": "application/json", ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}
export const resetDb = () => api("/api/test/reset", { method: "POST" });

// Войти через экран входа
export async function login(email: string, password: string) {
  await byTestId("login-email").waitForDisplayed({ timeout: 20_000 });
  await byTestId("login-email").setValue(email);
  await byTestId("login-password").setValue(password);
  await hideKeyboard();
  await byTestId("login-submit").click();
}

// Закрыть приложение и открыть заново — чистый старт, где бы ни остановился прошлый (упавший) тест
export async function restartApp(path = "") {
  await driver.terminateApp(driver.isAndroid ? "host.exp.exponent" : "host.exp.Exponent");
  await openApp(path);
}

// Выйти, если вошли (чтобы набор тестов начинался с экрана входа).
// Не ищем вкладку «Профиль» на текущем экране — открываем профиль прямой ссылкой
export async function logoutIfNeeded() {
  // Ждём, что появится раньше: экран входа или главная (приложение после старта грузится до ~20 с)
  await driver.waitUntil(async () => (await byTestId("login-email").isDisplayed().catch(() => false))
    || (await byTestId("home-greeting").isDisplayed().catch(() => false)), { timeout: 45_000, timeoutMsg: "Приложение не открылось" });
  if (await byTestId("login-email").isDisplayed()) return;
  await openApp("/profile");
  await byTestId("logout").click();
  await byTestId("login-email").waitForDisplayed();
}

// Спрятать клавиатуру: она закрывает нижнюю часть экрана, и кнопки под ней «не видны»
export async function hideKeyboard() {
  if (await driver.isKeyboardShown()) await driver.hideKeyboard().catch(() => {});
}

// Прокрутить экран вниз, пока элемент не станет видимым (на телефоне всё, что ниже экрана, «не существует» для клика)
export async function scrollTo(id: string, maxSwipes = 6) {
  for (let i = 0; i < maxSwipes; i++) {
    if (await byTestId(id).isDisplayed().catch(() => false)) return byTestId(id);
    const { width, height } = await driver.getWindowSize();
    await browser.action("pointer", { parameters: { pointerType: "touch" } })
      .move({ x: Math.round(width / 2), y: Math.round(height * 0.75) }).down()
      .move({ duration: 400, x: Math.round(width / 2), y: Math.round(height * 0.3) }).up().perform();
  }
  return byTestId(id);
}
