// Настройки Playwright. Документация: https://playwright.dev/docs/test-configuration
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,                    // тесты идут параллельно
  forbidOnly: !!process.env.CI,           // в CI запрещён забытый test.only
  retries: process.env.CI ? 2 : 0,        // в CI упавший тест перезапускается до 2 раз
  // Пока 1: все тесты делят одну базу MedBook и сбрасывают её. Как ускорить — тема 10
  workers: 1,
  reporter: [["html", { open: "never" }], ["list"]],

  use: {
    baseURL: "http://localhost:3000",     // page.goto("/login") → http://localhost:3000/login
    trace: "on-first-retry",              // запись трейса, если тест упал и перезапускается
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },

  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    // Позже, в теме про кросс-браузерность:
    // { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    // { name: "iphone", use: { ...devices["iPhone 15"] } },
  ],

  // Перед тестами Playwright сам собирает и запускает MedBook (если он ещё не запущен)
  webServer: {
    command: "npm run build && npm start",
    cwd: "../medbook",
    url: "http://localhost:3000/api/health",
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
