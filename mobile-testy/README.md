# mobile-testy — мобильные автотесты MedBook

Appium + WebdriverIO + TypeScript. Приложение — `../medbook-mobile`, теория и задания — тема 25.

## Android (Ubuntu, Windows, Mac)

Нужны: Android SDK с эмулятором, Java 17. Переменные (добавь в `~/.bashrc`):

```bash
export ANDROID_HOME=~/Android/Sdk
export JAVA_HOME=~/Android/jdk17
export PATH=$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH
```

Один раз:

```bash
npm install
npx appium driver install uiautomator2
npm run doctor          # проверка: всё ли есть для Android
```

Каждый раз — три терминала:

```bash
# 1. сервер MedBook
cd medbook && npm run build && npm start
# 2. эмулятор и приложение
emulator -avd medbook_pixel6 &          # подождать ~1 минуту: adb devices → device
cd medbook-mobile && npx expo start --android
# 3. тесты (Appium запустится сам)
cd mobile-testy && npm test
```

Один файл: `npm test -- --spec tests/login.e2e.ts`. Лог Appium — в `logs/`.

Адреса определяются сами по IP компьютера. Задать вручную: `LAN_IP=192.168.1.5 npm test`,
`MEDBOOK_URL=http://192.168.1.5:3000`, `EXPO_URL=exp://192.168.1.5:8081`.

## iPhone (только Mac)

```bash
xcode-select --install                  # и Xcode из App Store
npm install
npx appium driver install xcuitest
cd ../medbook-mobile && npx expo start --ios   # симулятор с Expo Go
cd ../mobile-testy && npm run test:ios
```

Устройство и версию iOS можно задать: `IOS_DEVICE="iPhone 16" IOS_VERSION=18.2 npm run test:ios`.
Тесты проверены на Android; для iOS возможны правки (тема 25, задание 8).

## Что внутри

| Путь | Что |
|---|---|
| `wdio.shared.conf.ts` | Общие настройки: где тесты, таймауты, Appium-сервис, адреса |
| `wdio.android.conf.ts`, `wdio.ios.conf.ts` | Capabilities для платформ |
| `helpers/app.ts` | `byTestId`, `openApp` (глубокие ссылки), `login`, `restartApp`, `scrollTo`, API для подготовки данных |
| `tests/*.e2e.ts` | Тесты: вход, запись к целителю, мои записи, оплата в WebView |
