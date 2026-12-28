# MedBook Mobile

Мобильное приложение MedBook для iPhone и Android: вход (и 2FA), целители, запись к целителю, мои записи, оплата (WebView), профиль.
Работает с тем же сервером, что и сайт (`../medbook`). Сделано на React Native + Expo (SDK 58), экраны — в `app/` (Expo Router).

Для практики мобильной автоматизации — тема 25 и проект `../mobile-testy`.

## Запуск

1. Сервер: `cd ../medbook && npm run build && npm start` (порт 3000).
2. Приложение: `npm install && npx expo start`.
   - **Android-эмулятор**: запусти эмулятор и нажми `a` (или сразу `npx expo start --android`) — Expo сам поставит Expo Go.
   - **Свой iPhone или Android-телефон**: поставь **Expo Go** из App Store / Google Play, телефон и компьютер — в одной Wi-Fi сети. Отсканируй QR-код из терминала камерой (iPhone) или в Expo Go (Android).
   - **iPhone-симулятор** (только Mac): `npx expo start --ios`.

Адрес сервера приложение берёт само: IP компьютера, с которого Expo отдаёт приложение, и порт 3000.
Другой адрес — на экране «Профиль → Сменить сервер» или при запуске: `EXPO_PUBLIC_MEDBOOK_URL=http://192.168.1.5:3000 npx expo start`.

## Что внутри

| Путь | Что |
|---|---|
| `app/_layout.tsx` | Корень: кто вошёл и стек экранов |
| `app/(tabs)/` | Экраны с нижними вкладками: Главная, Целители, Мои записи, Профиль |
| `app/login.tsx` | Вход и второй шаг 2FA |
| `app/doctor/[id].tsx` | Целитель и запись к нему (адрес `/doctor/7`) |
| `app/pay/[id].tsx` | Оплата: форма PayDemo во встроенном браузере (WebView) |
| `app/settings.tsx` | Адрес сервера (как переключение стендов) |
| `src/api.ts` | Запросы к серверу, токен в SecureStore, адрес сервера |
| `src/ui.tsx` | Кнопка, поле, цвета |

У каждого важного элемента есть `testID`. На Android он виден в Appium как `resource-id`, на iOS — как accessibility id.
