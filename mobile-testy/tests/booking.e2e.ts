import { expect, driver } from "@wdio/globals";
import { byTestId, byText, hideKeyboard, login, logoutIfNeeded, nextWorkday, openApp, resetDb, restartApp, scrollTo } from "../helpers/app.ts";

describe("Запись к целителю", () => {
  before(async () => {
    await resetDb();
    await restartApp();
    await logoutIfNeeded();
    await login("anna@medbook.test", "Anna12345!");
    await byTestId("home-greeting").waitForDisplayed();
  });

  it("поиск целителя по фамилии", async () => {
    await byTestId("tab-doctors").click();
    await byTestId("doctors-search").setValue("Мельник");
    await hideKeyboard();
    await expect(byTestId("doctor-7")).toBeDisplayed();      // Ольга Мельник
    await expect(byTestId("doctor-1")).not.toBeExisting();   // остальных в списке нет
  });

  it("без времени и причины — подсказки, записи нет", async () => {
    await byTestId("doctor-7").click();
    await (await scrollTo("book-submit")).click();
    await expect(byTestId("time-error")).toHaveText("Выберите время");
    await expect(byTestId("reason-error")).toHaveText("Опишите причину (минимум 3 символа)");
  });

  it("запись: дата → время → причина → системное окно «Вы записаны!»", async () => {
    await openApp("/doctor/7");                              // глубокая ссылка: сразу на экран целителя
    await byTestId(`date-${nextWorkday()}`).click();
    await byTestId("slot-15:30").waitForDisplayed({ timeout: 10_000 }); // сервер отдаёт время медленно
    await byTestId("slot-15:30").click();
    const reason = await scrollTo("reason");
    await reason.setValue("Мобильный тест");
    await hideKeyboard();
    await (await scrollTo("sms-switch")).click();            // SMS не нужна
    await expect(byTestId("sms-switch")).toHaveAttribute("checked", "false");
    await (await scrollTo("book-submit")).click();

    // Alert — системное окно телефона, а не часть экрана приложения
    await driver.waitUntil(async () => (await driver.getAlertText().catch(() => "")).includes("Вы записаны!"),
      { timeout: 10_000, timeoutMsg: "Не появилось окно «Вы записаны!»" });
    await byText(driver.isAndroid ? "К МОИМ ЗАПИСЯМ" : "К моим записям").click();
    await expect(byTestId("appointments-list")).toBeDisplayed();
  });
});
