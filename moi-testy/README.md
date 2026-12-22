# Мои автотесты для MedBook

Playwright + TypeScript. Здесь вы пишете тесты по заданиям из `../temy/*/Практика.md`.

```bash
npm install            # один раз
npm test               # все тесты (MedBook соберётся и запустится сам)
npm run test:ui        # окно с тестами, шагами и трейсом — удобно учиться
npm run test:headed    # видно, как браузер кликает
npm run report         # открыть HTML-отчёт последнего прогона
npm run codegen        # записать действия в код (MedBook должен быть запущен)
```

- `tests/` — тесты. `primer.spec.ts` — первые примеры.
- `playwright.config.ts` — настройки.
- `_spoiler-proverka/` — проверка самого приложения. Не подглядывать.
