import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { deviceKey, playerSettings, saveFile, saveId } from '@shared/schemas';
import type { Store } from '@server/persistence/store';

const unzip = promisify(gunzip), MAX_BODY = 600_000, MAX_SAVE = 6_000_000;
export const ownerOf = (key: string): string => createHash('sha256').update(key).digest('hex');
class Bad extends Error { constructor(public status: number, m: string) { super(m); } }

async function body(q: IncomingMessage): Promise<Buffer> {
  const parts: Buffer[] = [];
  let n = 0;
  for await (const c of q) { n += (c as Buffer).length; if (n > MAX_BODY) throw new Bad(413, 'Завеликий запит'); parts.push(c as Buffer); }
  return Buffer.concat(parts);
}
function json(b: Buffer): unknown { try { return JSON.parse(b.toString()); } catch { throw new Bad(400, 'Некоректні дані'); } }

/** Партії та налаштування гравця. Доступ дає ключ пристрою в Authorization; cookies не використовуються. */
export async function api(path: string, q: IncomingMessage, r: ServerResponse, store: Store): Promise<void> {
  const head = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, PUT, DELETE', 'access-control-max-age': '86400', 'cache-control': 'no-store' };
  const send = (code: number, data?: unknown) => { r.writeHead(code, { ...head, ...(data === undefined ? {} : { 'content-type': 'application/json' }) }); r.end(data === undefined ? undefined : JSON.stringify(data)); };
  try {
    if (q.method === 'OPTIONS') return send(204);
    const key = deviceKey.safeParse(/^Bearer (.+)$/.exec(q.headers.authorization ?? '')?.[1]);
    if (!key.success) throw new Bad(401, 'Немає ключа гравця');
    const owner = ownerOf(key.data), p = store.profiles;
    if (path === '/api/me' && q.method === 'GET') return send(200, await p.me(owner));
    if (path === '/api/settings' && q.method === 'PUT') {
      const s = playerSettings.safeParse(json(await body(q)));
      if (!s.success) throw new Bad(400, 'Некоректні налаштування');
      await p.putSettings(owner, s.data.settings, Math.min(s.data.at, Date.now()));
      return send(204);
    }
    const id = saveId.safeParse(/^\/api\/saves\/([^/]+)$/.exec(path)?.[1]);
    if (!id.success) throw new Bad(404, 'Не знайдено');
    if (q.method === 'GET') {
      const d = await p.getSave(owner, id.data);
      if (!d) throw new Bad(404, 'Партію не знайдено');
      return send(200, JSON.parse((await unzip(d)).toString()));
    }
    if (q.method === 'DELETE') { await p.delSave(owner, id.data); return send(204); }
    if (q.method !== 'PUT') throw new Bad(405, 'Метод не підтримується');
    const data = await body(q), raw = await unzip(data, { maxOutputLength: MAX_SAVE }).catch(() => { throw new Bad(400, 'Некоректні дані'); });
    const s = saveFile.safeParse(json(raw));
    if (!s.success || s.data.id !== id.data) throw new Bad(400, 'Некоректна партія');
    const { state } = s.data;
    if (!(await p.putSave(owner, { id: id.data, version: state.version, turn: state.turn, names: state.players.map(x => x.name), humans: state.players.filter(x => !x.bot).length, at: Date.now() }, data))) throw new Bad(409, 'Забагато незавершених партій');
    return send(204);
  } catch (e) {
    if (!(e instanceof Bad)) console.error('Помилка API', path, e);
    if (!r.headersSent) send(e instanceof Bad ? e.status : 500, { message: e instanceof Bad ? e.message : 'Внутрішня помилка сервера' });
  }
}
