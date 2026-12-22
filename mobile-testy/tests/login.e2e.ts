import { expect, driver } from "@wdio/globals";
import { byTestId, hideKeyboard, login, logoutIfNeeded, openApp, resetDb, restartApp } from "../helpers/app.ts";

describe("Вход", () => {
  before(async () => {
    await resetDb();
    await restartApp();
    await logoutIfNeeded();
  });

  it("неверный пароль — ошибка, остаёмся на экране входа", async () => {
    await login("anna@medbook.test", "wrong-password");
    await expect(byTestId("login-error")).toHaveText("Неверный email или пароль");
    await expect(byTestId("login-submit")).toBeDisplayed();
  });

  it("«Показать пароль» делает пароль видимым", async () => {
    await expect(byTestId("login-password")).toHaveAttribute("password", "true");
    await byTestId("login-show-password").click();
    await expect(byTestId("login-password")).toHaveAttribute("password", "false");
  });

  it("верный пароль — главная с приветствием", async () => {
    await byTestId("login-email").clearValue();
    await byTestId("login-password").clearValue();
    await login("anna@medbook.test", "Anna12345!");
    await expect(byTestId("home-greeting")).toHaveText("Здравствуйте, Анна Петрова!");
    await expect(byTestId("upcoming-count")).not.toHaveText("…");
  });

  it("после перезапуска приложения вход сохраняется", async () => {
    await driver.terminateApp(driver.isAndroid ? "host.exp.exponent" : "host.exp.Exponent");
    await openApp();
    await expect(byTestId("home-greeting")).toBeDisplayed({ wait: 45_000 });
  });

  it("выход возвращает на экран входа", async () => {
    await byTestId("tab-profile").click();
    await expect(byTestId("profile-email")).toHaveText("anna@medbook.test");
    await byTestId("logout").click();
    await expect(byTestId("login-email")).toBeDisplayed();
  });
});
