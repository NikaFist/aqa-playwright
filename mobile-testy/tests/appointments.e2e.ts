import { expect, driver, browser } from "@wdio/globals";
import { api, byTestId, byText, login, logoutIfNeeded, nextWorkday, openApp, resetDb, restartApp } from "../helpers/app.ts";

describe("Мои записи", () => {
  let token = "";
  let appointmentId = 0;

  before(async () => {
    await resetDb();
    token = (await api("/api/auth/login", { body: { email: "anna@medbook.test", password: "Anna12345!" } })).json.token;
    const upcoming = await api("/api/appointments?status=upcoming", { token });
    appointmentId = upcoming.json[0].id;
    await restartApp();
    await logoutIfNeeded();
    await login("anna@medbook.test", "Anna12345!");
    await byTestId("tab-appointments").click();
  });

  it("«Нет» в окне подтверждения — запись остаётся", async () => {
    await byTestId(`appointment-${appointmentId}-cancel`).click();
    await driver.waitUntil(async () => (await driver.getAlertText().catch(() => "")).includes("Отменить запись?"));
    await byText(driver.isAndroid ? "НЕТ" : "Нет").click();
    await expect(byTestId(`appointment-${appointmentId}-status`)).toHaveText("Статус: Запланирована");
  });

  it("«Да, отменить» — запись уходит из предстоящих", async () => {
    await byTestId(`appointment-${appointmentId}-cancel`).click();
    await driver.waitUntil(async () => (await driver.getAlertText().catch(() => "")).includes("Отменить запись?"));
    await byText(driver.isAndroid ? "ДА, ОТМЕНИТЬ" : "Да, отменить").click();
    await expect(byTestId(`appointment-${appointmentId}`)).not.toBeExisting();
    await byTestId("appointments-tab-cancelled").click();
    await expect(byTestId(`appointment-${appointmentId}-status`)).toHaveText("Статус: Отменена");
  });

  it("потянуть список вниз — подтягивается запись, сделанная с другого устройства", async () => {
    await byTestId("appointments-tab-upcoming").click();
    // Сначала дождаться, что экран загрузил список (предстоящих не осталось — мы её отменили)
    await expect(byTestId("appointments-empty")).toBeDisplayed();
    // Запись создаётся через API — как будто Анна записалась с компьютера
    const created = await api("/api/appointments", { token, body: { doctorId: 9, date: nextWorkday(), time: "16:30", reason: "С компьютера" } });
    expect(created.status).toBe(201);
    await expect(byTestId(`appointment-${created.json.id}`)).not.toBeExisting(); // экран сам не знает о новой записи

    // Жест «потянуть вниз» (pull-to-refresh): палец сверху списка ведём вниз
    const list = await byTestId("appointments-list");
    const { x, y, width } = await list.getElementRect(await list.elementId);
    await browser.action("pointer", { parameters: { pointerType: "touch" } })
      .move({ x: Math.round(x + width / 2), y: y + 40 }).down()
      .move({ duration: 600, x: Math.round(x + width / 2), y: y + 600 }).up().perform();

    await expect(byTestId(`appointment-${created.json.id}`)).toBeDisplayed({ wait: 10_000 });
  });
});
