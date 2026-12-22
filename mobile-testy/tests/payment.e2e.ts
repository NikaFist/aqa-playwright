import { expect, driver, $ } from "@wdio/globals";
import { api, byTestId, login, logoutIfNeeded, openApp, resetDb, restartApp } from "../helpers/app.ts";

// Гибридный экран: форма карты — веб-страница PayDemo внутри приложения (WebView).
// Нативные элементы ищем в контексте NATIVE_APP, поля формы — в контексте WEBVIEW
async function switchToWebView() {
  await driver.waitUntil(async () => (await driver.getContexts()).some(c => String(c).startsWith("WEBVIEW")),
    { timeout: 20_000, timeoutMsg: "WebView не появился" });
  const web = (await driver.getContexts()).find(c => String(c).startsWith("WEBVIEW"))!;
  await driver.switchContext(String(web));
}

describe("Оплата в WebView", () => {
  let appointmentId = 0;

  before(async () => {
    await resetDb();
    const { token } = (await api("/api/auth/login", { body: { email: "anna@medbook.test", password: "Anna12345!" } })).json;
    appointmentId = (await api("/api/appointments?status=upcoming", { token })).json[0].id;
    await restartApp();
    await logoutIfNeeded();
    await login("anna@medbook.test", "Anna12345!");
    await byTestId("tab-appointments").click();
  });

  afterEach(async () => {
    await driver.switchContext("NATIVE_APP"); // вернуться в нативный режим, даже если тест упал внутри WebView
  });

  it("оплата картой 4242: форма в WebView → подтверждение в приложении", async () => {
    await byTestId(`appointment-${appointmentId}-pay`).click();
    await byTestId("pay-webview").waitForDisplayed({ timeout: 20_000 });

    await switchToWebView();
    await $("#card").waitForDisplayed();
    await $("#card").setValue("4242 4242 4242 4242");
    await $("#exp").setValue("12/30");
    await $("#cvc").setValue("123");
    await $("#pay").click();
    await expect($("#result")).toHaveText(expect.stringContaining("Оплата прошла"));

    await driver.switchContext("NATIVE_APP");
    await expect(byTestId("pay-success")).toHaveText(expect.stringContaining("получена"), { wait: 15_000 });
    await byTestId("pay-done").click();
    await expect(byTestId(`appointment-${appointmentId}-payment`)).toHaveText(expect.stringContaining("оплачено"));
  });
});
