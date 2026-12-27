import { attachDatabasePool } from '@vercel/functions';
import { GameServer } from '@server/network/server';
import { PostgresStore } from '@server/persistence/postgres-store';
import ca from './certs/supabase-ca.crt';

/**
 * Вхід для Vercel: той самий сервер як функція. Платформа обриває з'єднання через 300 с, тож клієнт завчасно переходить на нове,
 * а гравці однієї кімнати можуть опинитися в різних екземплярах — їх узгоджує спільна база.
 */
const url = process.env.DATABASE_URL;
if (!url) throw new Error('Не задано DATABASE_URL');
const store = new PostgresStore(url, { max: 3, ca: /\.supabase\.(com|co)[:/]/.test(url) ? ca : undefined });
attachDatabasePool(store.pool);
export default new GameServer({ store, trustProxy: true, connectionMs: 240000, allowedOrigins: process.env.ALLOWED_ORIGINS?.split(',').map(s => s.trim()).filter(Boolean) }).http;
