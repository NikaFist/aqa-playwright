// Запуск: npm test (нужны: эмулятор, MedBook и npx expo start в medbook-mobile — см. README)
import { shared } from "./wdio.shared.conf.ts";

export const config: WebdriverIO.Config = {
  ...shared,
  capabilities: [{
    platformName: "Android",
    "appium:automationName": "UiAutomator2",
    "appium:deviceName": "Android Emulator",
    // Приложение запускается внутри Expo Go (пакет host.exp.exponent). На проекте здесь был бы путь к .apk:
    //   "appium:app": "./builds/medbook.apk"
    "appium:appPackage": "host.exp.exponent",
    "appium:appActivity": ".experience.HomeActivity",
    "appium:noReset": true,             // не стирать данные Expo Go между запусками
    "appium:newCommandTimeout": 240,
    "appium:chromedriverAutodownload": true, // для WebView (оплата): Appium сам скачает нужный chromedriver
  } as WebdriverIO.Capabilities],
};
