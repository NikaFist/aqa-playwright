// Первые примеры. Запуск: npm test   ·   с окном браузера: npm run test:headed   ·   с удобным интерфейсом: npm run test:ui
import { test, expect } from "@playwright/test";

// Перед каждым тестом — база в исходном состоянии
test.beforeEach(async ({ request }) => {
  await request.post("/api/test/reset");
});

test("пациентка входит и видит своё имя", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("anna@medbook.test");
  await page.getByLabel("Пароль", { exact: true }).fill("Anna12345!");
  await page.getByRole("button", { name: "Войти" }).click();

  await expect(page.getByRole("heading", { name: "Здравствуйте, Анна Петрова!" })).toBeVisible();
});

test("неверный пароль — понятная ошибка", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("anna@medbook.test");
  await page.getByLabel("Пароль", { exact: true }).fill("неверный");
  await page.getByRole("button", { name: "Войти" }).click();

  await expect(page.getByRole("alert")).toHaveText("Неверный email или пароль");
});

test("API: список целителей отдаётся по 6 штук", async ({ request }) => {
  const response = await request.get("/api/doctors");
  expect(response.status()).toBe(200);

  const body = await response.json();
  expect(body.items).toHaveLength(6);
  expect(body.total).toBe(23);
});
