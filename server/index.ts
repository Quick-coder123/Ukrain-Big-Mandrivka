import { existsSync } from 'node:fs';
import { GameServer } from '@server/network/server';
import { FileStore } from '@server/persistence/file-store';
import { PostgresStore } from '@server/persistence/postgres-store';

if (existsSync('.env')) process.loadEnvFile('.env');
const env = process.env;
const store = env.DATABASE_URL ? new PostgresStore(env.DATABASE_URL) : new FileStore(env.DATA_DIR ?? 'data/rooms');
const server = new GameServer({
  store, staticDir: env.STATIC_DIR ?? 'dist/client', trustProxy: env.TRUST_PROXY === '1',
  allowedOrigins: env.ALLOWED_ORIGINS?.split(',').map(s => s.trim()).filter(Boolean),
});
const port = await server.listen(Number(env.PORT ?? 8080), env.HOST ?? '0.0.0.0');
console.log(`Україна: Велика Мандрівка — http://localhost:${port} · сховище: ${env.DATABASE_URL ? 'PostgreSQL' : 'файли'}`);
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.once(sig, () => void server.close().then(() => process.exit(0)));
