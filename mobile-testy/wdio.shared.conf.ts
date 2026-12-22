// Общие настройки для Android и iOS. Свои — в wdio.android.conf.ts и wdio.ios.conf.ts
import os from "node:os";

// IP компьютера в локальной сети: по нему эмулятор/телефон достаёт приложение (Expo) и сервер MedBook
function lanIp() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) if (a.family === "IPv4" && !a.internal) return a.address;
  }
  return "127.0.0.1";
}
export const IP = process.env.LAN_IP ?? lanIp();
// Адрес приложения в Expo Go (npx expo start в medbook-mobile) и адрес сервера MedBook для подготовки данных
export const EXPO_URL = process.env.EXPO_URL ?? `exp://${IP}:8081`;
export const MEDBOOK_URL = process.env.MEDBOOK_URL ?? `http://${IP}:3000`;

export const shared: Omit<WebdriverIO.Config, "capabilities"> = {
  runner: "local",
  specs: ["./tests/**/*.e2e.ts"],
  maxInstances: 1,                 // одно устройство — тесты по очереди
  logLevel: "warn",
  waitforTimeout: 10_000,          // сколько $(...).waitFor* ждут по умолчанию
  connectionRetryTimeout: 120_000,
  connectionRetryCount: 1,
  framework: "mocha",
  mochaOpts: { ui: "bdd", timeout: 120_000 },
  reporters: ["spec"],
  // Appium-сервер запускается сам перед тестами и останавливается после
  // allowInsecure — разрешить Appium самому скачивать chromedriver для WebView (экран оплаты).
  // logPath — лог Appium в папку logs/: первое место, куда смотреть, если тест не может найти устройство или элемент
  services: [["appium", { logPath: "./logs", args: { allowInsecure: "uiautomator2:chromedriver_autodownload" } }]],
  hostname: "127.0.0.1",
  port: 4723,
};
