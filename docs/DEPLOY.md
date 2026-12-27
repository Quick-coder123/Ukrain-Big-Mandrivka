# Розгортання на сервері

Сервер — один процес Node.js: він віддає клієнт, тримає WebSocket `/ws` і зберігає кімнати. Перевірка стану — `/api/health`. Безсерверні платформи (функції) не підходять: потрібне постійне з'єднання.

## Варіант 1. Docker і PostgreSQL

```bash
cp .env.example .env
echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)" >> .env
echo "TRUST_PROXY=1" >> .env       # якщо перед грою стоїть ваш проксі
docker compose up -d --build
curl http://localhost:8080/api/health
```

Таблицю `rooms` сервер створює сам.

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
- **Масштаб**: кімната живе в пам'яті одного процесу. Щоб запустити кілька процесів, розподіляйте з'єднання за кодом кімнати; Redis для одного процесу не потрібен.
