# Розгортання на сервері

Сервер — один процес Node.js: він віддає клієнт, тримає WebSocket `/ws` і зберігає кімнати. Перевірка стану — `/api/health`. Той самий сервер працює і як функція Vercel.

## Варіант 0. Vercel і Supabase

`vercel.json` і `tools/build-vercel.ts` збирають клієнт як статичні файли, а сервер (`server/vercel.ts`) — як одну функцію для `/ws` та `/api`.

1. **База.** Виконайте в Supabase SQL зі `server/persistence/postgres-store.ts` (константа `SCHEMA`): усе лежить в окремій схемі `mandrivka`, тож база може бути спільною з іншим застосунком. Створіть роль лише для гри:

   ```sql
   CREATE ROLE mandrivka_game LOGIN NOINHERIT CONNECTION LIMIT 15 PASSWORD '<довгий випадковий пароль>';
   GRANT USAGE ON SCHEMA mandrivka TO mandrivka_game;
   GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA mandrivka TO mandrivka_game;
   ```

   Схему не додавайте до Exposed schemas: гра звертається до бази лише із сервера.
2. **Проєкт.** Імпортуйте репозиторій у Vercel. Команди збірки вже задано у `vercel.json`.
3. **Змінна** `DATABASE_URL` (Production, тип Sensitive): рядок Transaction pooler, порт 6543, користувач `mandrivka_game.<ref проєкту>`. Сертифікат Supabase перевіряється за `server/certs/supabase-ca.crt`.

Кожен push у production-гілку розгортає нову версію. Зміна пароля: `ALTER ROLE mandrivka_game PASSWORD '…'`, потім нове значення `DATABASE_URL` і Redeploy.

Особливості: Vercel обриває з'єднання через 300 с, тому клієнт щочотири хвилини непомітно переходить на нове. Гравці однієї кімнати можуть потрапити в різні екземпляри функції; їх узгоджує база. Відкрите з'єднання витрачає час функції, тож на тарифі Hobby стежте за Usage.

## Варіант 1. Docker і PostgreSQL

```bash
cp .env.example .env
echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)" >> .env
echo "TRUST_PROXY=1" >> .env       # якщо перед грою стоїть ваш проксі
docker compose up -d --build
curl http://localhost:8080/api/health
```

Схему `mandrivka` з таблицями сервер створює сам, якщо її немає.

## Варіант 2. Node.js і systemd

```bash
npm ci && npm run build && npm prune --omit=dev
```

`/etc/systemd/system/mandrivka.service`:

```ini
[Unit]
Description=Ukraina: Velyka Mandrivka
After=network.target

[Service]
WorkingDirectory=/opt/mandrivka
ExecStart=/usr/bin/node dist/server/index.js
EnvironmentFile=/opt/mandrivka/.env
User=mandrivka
Restart=always

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable --now mandrivka
```

## HTTPS

Для інтернету потрібен HTTPS: без нього браузер не дозволить встановити гру й копіювати запрошення одним дотиком. Найпростіше — Caddy, який сам отримує сертифікат і передає WebSocket:

```
gra.example.ua {
    reverse_proxy 127.0.0.1:8080
}
```

Для nginx:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_read_timeout 120s;
}
```

## Налаштування

| Змінна | Призначення | Типово |
|---|---|---|
| `PORT`, `HOST` | Адреса | `8080`, `0.0.0.0` |
| `DATABASE_URL` | PostgreSQL; порожньо — файли | — |
| `DATA_DIR` | Тека файлового сховища | `data/rooms` |
| `ALLOWED_ORIGINS` | Дозволені джерела WebSocket через кому. Для застосунків додайте `mandrivka://game`, `https://localhost`, `capacitor://localhost` | будь-які |
| `TRUST_PROXY` | `1`, якщо перед сервером ваш проксі: обмеження частоти рахує справжні IP | `0` |

У публічному середовищі задайте `ALLOWED_ORIGINS=https://gra.example.ua` і не відкривайте порт 8080 назовні.

## Експлуатація

- **Оновлення**: зберіть нову версію й перезапустіть. Кімнати збережено після кожної дії; клієнти перепідключаться самі й продовжать із того самого місця.
- **Резервні копії**: `pg_dump` бази або тека `DATA_DIR`.
- **Масштаб**: з PostgreSQL можна запускати кілька процесів без прив'язки гравців до процесу. З файловим сховищем — лише один.
- **Очищення**: партія, у якій 30 хвилин нікого немає, видаляється: і кімната, і партія з ботами чи на одному пристрої. Сервер перевіряє це щохвилини, поки працює, і перед кожним пошуком партії. На Vercel функція спить, коли гравців немає, тож рядки з бази зникають під час наступного відвідування або щоденного запуску `/api/cleanup`; відкрити застарілу партію не можна в будь-якому разі.
