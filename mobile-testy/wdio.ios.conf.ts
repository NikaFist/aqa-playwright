// iPhone-симулятор. Работает только на Mac с Xcode:
//   npx appium driver install xcuitest
//   в medbook-mobile: npx expo start --ios   (поставит Expo Go в симулятор)
//   npm run test:ios
import { shared } from "./wdio.shared.conf.ts";

export const config: WebdriverIO.Config = {
  ...shared,
  services: [["appium", {}]],
  capabilities: [{
    platformName: "iOS",
    "appium:automationName": "XCUITest",
    "appium:deviceName": process.env.IOS_DEVICE ?? "iPhone 16",
    "appium:platformVersion": process.env.IOS_VERSION, // например "18.2"; не задано — любая установленная
    "appium:bundleId": "host.exp.Exponent",             // Expo Go
    "appium:noReset": true,
    "appium:newCommandTimeout": 240,
  } as WebdriverIO.Capabilities],
};
