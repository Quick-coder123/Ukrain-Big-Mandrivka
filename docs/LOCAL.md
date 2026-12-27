# Локальний запуск

## Гра на комп'ютері

1. Встановіть [Node.js](https://nodejs.org) 20.19 або новіший (22 LTS підходить).
2. Розпакуйте архів і відкрийте термінал у теці проєкту.
3. Виконайте:

```bash
npm install
npm start          # в архіві вже є зібрана гра; після клонування з Git спершу: npm run build
```

4. Відкрийте http://localhost:8080.

База даних не потрібна: партії онлайн-кімнат зберігаються у файлах `data/rooms`, одиночні й локальні — у браузері з копією у `data/rooms/profiles`.

## Телефон у тій самій мережі

Дізнайтеся IP комп'ютера (`ipconfig` у Windows, `ipconfig getifaddr en0` у macOS, `hostname -I` у Linux) і відкрийте на телефоні `http://<IP>:8080`. Якщо сторінка не відкривається, дозвольте Node.js у брандмауері.

На `https`-адресі гру можна встановити як застосунок: «Додати на головний екран». Після першого запуску одиночна й локальна гра працюють без мережі.

## Розробка

```bash
npm run dev        # клієнт http://localhost:5173, сервер :8080
npm test
npm run build && npm run test:e2e          # усі наскрізні тести
npm run test:e2e -- "аукціон|онлайн"       # вибірково
```

Наскрізним тестам потрібен Playwright із Chromium: `npm i -g playwright && npx playwright install chromium` (і `NODE_PATH=$(npm root -g)`), знімки екранів з'являються в `test-results/`. Тест PostgreSQL виконується, якщо задано `TEST_DATABASE_URL`.

## Застосунок для Windows, macOS, Linux

```bash
npm run build
cd desktop && npm install
npm start               # запустити
npm run build:win       # інсталятор і ZIP → release/desktop
npm run build:mac       # DMG, лише на macOS
npm run build:linux
```

Збірки не підписані, тому Windows SmartScreen і macOS Gatekeeper попереджатимуть під час першого запуску. Для розповсюдження потрібні власні сертифікати.

## Застосунок для Android та iOS

```bash
npm run build
cd mobile && npm install
npm run android         # APK: mobile/android/app/build/outputs/apk/debug (JDK 21, Android SDK 36, ANDROID_HOME)
npm run open:ios        # відкриває Xcode, лише на macOS; оберіть свою команду підпису
```

Для онлайн-гри застосунку потрібна адреса сервера. Її вказують у грі (Налаштування → Мережа) або вшивають під час збірки: `VITE_SERVER_URL=wss://gra.example.ua npm run build`.
