import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomInt, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { clientMessage } from '@shared/schemas';
import type { ServerMessage } from '@shared/types/network';
import type { PlayerId } from '@shared/types';
import { EMPTY_GAME_MS } from '@shared/constants';
import { RuleError } from '@server/game-engine/engine';
import type { Store } from '@server/persistence/store';
import { api } from './api';
import { type Conn, NO_ROOM, Room, type RoomTiming } from './room';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp',
  '.jpg': 'image/jpeg', '.glb': 'model/gltf-binary', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon',
};
export interface ServerOptions { store: Store; staticDir?: string; timing?: RoomTiming; allowedOrigins?: string[]; trustProxy?: boolean; maxRooms?: number; /** Запас і швидкість поповнення ліміту повідомлень одного з'єднання. */ rate?: [number, number]; /** Тривалість з'єднання, після якої клієнт має непомітно перейти на нове: для платформ, що обривають довгі. */ connectionMs?: number; pollMs?: number; /** Через скільки мс видаляти партію, у якій нікого немає. */ emptyMs?: number }

/** Кошик токенів: обмежує частоту повідомлень. */
class Bucket {
  private tokens: number; private at = Date.now();
  constructor(private cap: number, private perSec: number) { this.tokens = cap; }
  take(n = 1): boolean {
    const now = Date.now();
    this.tokens = Math.min(this.cap, this.tokens + ((now - this.at) / 1000) * this.perSec);
    this.at = now;
    if (this.tokens < n) return false;
    this.tokens -= n;
    return true;
  }
}

export class GameServer {
  readonly http: Server;
  private wss: WebSocketServer;
  private rooms = new Map<string, Promise<Room | null>>();
  private joinLimits = new Map<string, Bucket>();
  private heartbeat: NodeJS.Timeout;
  private sweeper: NodeJS.Timeout;
  private poller: NodeJS.Timeout | null = null;
  private beatAt = 0; private polling = false; private prunedAt = 0; private pruning: Promise<void> | null = null;
  private cleaner: NodeJS.Timeout;
  private apiLimits = new Map<string, Bucket>();

  constructor(private o: ServerOptions) {
    this.http = createServer((q, r) => void this.serve(q, r));
    this.wss = new WebSocketServer({
      server: this.http, maxPayload: 16 * 1024, perMessageDeflate: { threshold: 1024 },
      verifyClient: ({ origin, req }: { origin?: string; req: IncomingMessage }) => /^\/(api\/)?ws\/?(\?|$)/.test(req.url ?? '') && (!o.allowedOrigins?.length || !origin || o.allowedOrigins.includes(origin)),
    });
    this.wss.on('connection', (ws, q) => this.connect(ws, this.ip(q)));
    this.heartbeat = setInterval(() => this.wss.clients.forEach(c => {
      const w = c as WebSocket & { alive?: boolean };
      if (w.alive === false) return w.terminate();
      w.alive = false;
      w.ping();
    }), 15000);
    this.sweeper = setInterval(() => void this.sweep(), 10 * 60000);
    this.cleaner = setInterval(() => void this.prune(), 60000);
    if (o.store.cluster) this.poller = setInterval(() => void this.poll(), o.pollMs ?? 700);
  }
  async listen(port: number, host = '0.0.0.0'): Promise<number> {
    await this.o.store.init();
    await new Promise<void>(ok => this.http.listen(port, host, ok));
    return (this.http.address() as { port: number }).port;
  }
  async close(): Promise<void> {
    clearInterval(this.heartbeat); clearInterval(this.cleaner); clearInterval(this.sweeper); if (this.poller) clearInterval(this.poller);
    for (const p of this.rooms.values()) await (await p)?.close();
    this.wss.clients.forEach(c => c.terminate());
    await new Promise<void>(ok => this.wss.close(() => ok()));
    await new Promise<void>(ok => { this.http.close(() => ok()); this.http.closeAllConnections(); });
    await this.o.store.close();
  }
  private ip(q: IncomingMessage): string {
    const fwd = this.o.trustProxy && q.headers['x-forwarded-for'];
    return (fwd ? String(fwd).split(',').at(-1)!.trim() : q.socket.remoteAddress) ?? '?';
  }

  private room(code: string): Promise<Room | null> {
    let p = this.rooms.get(code);
    if (!p) {
      p = this.o.store.load(code).then(d => (d ? new Room(d, this.o.store, this.o.timing) : null));
      this.rooms.set(code, p);
      void p.then(r => { if (!r) this.rooms.delete(code); }, () => this.rooms.delete(code));
    }
    return p;
  }
  private async newCode(): Promise<string> {
    for (;;) {
      const code = Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
      if (!this.rooms.has(code) && !(await this.o.store.exists(code))) return code;
    }
  }
  /** Вивантажує з пам'яті порожні кімнати: їхній стан уже у сховищі. */
  private async sweep(): Promise<void> {
    for (const [code, p] of this.rooms) {
      const r = await p.catch(() => null);
      if (r?.idle && Date.now() - r.d.updatedAt > 10 * 60000) { this.rooms.delete(code); await r.close(); }
    }
    this.joinLimits.clear(); this.apiLimits.clear();
  }
  /** Видаляє порожні партії. Викликається щохвилини й перед пошуком партії, тож застарілу не відкрити, навіть якщо сервер спав. */
  private prune(): Promise<void> {
    const ms = this.o.emptyMs ?? EMPTY_GAME_MS;
    if (this.pruning || Date.now() - this.prunedAt < Math.min(20000, ms / 2)) return this.pruning ?? Promise.resolve();
    this.prunedAt = Date.now();
    return this.pruning = (async () => {
      const live: string[] = [];
      for (const [code, p] of this.rooms) if ((await p.catch(() => null))?.online) live.push(code);
      for (const code of await this.o.store.prune(ms, live)) { const p = this.rooms.get(code); this.rooms.delete(code); (await p?.catch(() => null))?.drop(); }
    })().catch(e => console.error('Очищення сховища', e instanceof Error ? e.message : e)).finally(() => { this.pruning = null; });
  }
  /** Кілька процесів: стежимо за змінами в кімнатах, де є наші гравці, і підтверджуємо їхню присутність. */
  private async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      const cl = this.o.store.cluster!, rooms = (await Promise.all([...this.rooms.values()].map(p => p.catch(() => null)))).filter(r => !!r).filter(r => r.online > 0);
      if (!rooms.length) return;
      if (Date.now() - this.beatAt > 10000) { this.beatAt = Date.now(); await cl.beat(rooms.flatMap(r => r.seated)); }
      const now = await cl.peek(rooms.map(r => r.d.code));
      for (const r of rooms) { const x = now.get(r.d.code); if (x) void r.sync(x); }
    } catch (e) { console.error('Звірка кімнат', e instanceof Error ? e.message : e); } finally { this.polling = false; }
  }

  private connect(ws: WebSocket & { alive?: boolean }, ip: string): void {
    let room: Room | null = null, seat: PlayerId | null = null, chain: Promise<void> = Promise.resolve();
    const bucket = new Bucket(...(this.o.rate ?? [40, 12]));
    const conn: Conn = { id: randomUUID(), send: (m: ServerMessage) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m.t === 'welcome' && this.o.connectionMs ? { ...m, ttl: this.o.connectionMs } : m)); }, close: () => ws.close(4000, 'replaced') };
    const fail = (e: unknown) => {
      if (e instanceof RuleError) conn.send({ t: 'error', code: e.code, message: e.message });
      else { console.error('Помилка сервера', e); conn.send({ t: 'error', code: 'internal', message: 'Внутрішня помилка сервера. Спробуйте ще раз.' }); }
    };
    ws.alive = true;
    ws.on('pong', () => { ws.alive = true; });
    ws.on('error', () => ws.terminate());
    ws.on('message', (raw, binary) => {
      if (binary || !bucket.take()) return fail(new RuleError('rate', 'Забагато запитів. Зачекайте кілька секунд.'));
      let json: unknown;
      try { json = JSON.parse(raw.toString()); } catch { return fail(new RuleError('bad_message', 'Некоректне повідомлення')); }
      const parsed = clientMessage.safeParse(json);
      if (!parsed.success) return fail(new RuleError('bad_message', 'Некоректні дані запиту'));
      const m = parsed.data;
      if (m.t === 'ping') return conn.send({ t: 'pong' });
      chain = chain.then(async () => {
        if (m.t === 'create' || m.t === 'join' || m.t === 'resume') {
          if (room) throw new RuleError('already_in', 'Ви вже в кімнаті');
          const lim = this.joinLimits.get(ip) ?? new Bucket(30, 0.5);
          this.joinLimits.set(ip, lim);
          if (!lim.take()) throw new RuleError('rate', 'Забагато спроб входу. Зачекайте хвилину.');
          if (m.t === 'create') {
            if (this.rooms.size >= (this.o.maxRooms ?? 2000)) throw new RuleError('busy', 'Сервер переповнений');
            const r = Room.create(await this.newCode(), m.settings, this.o.store, this.o.timing);
            this.rooms.set(r.d.code, Promise.resolve(r));
            seat = await r.run(() => r.join(m.name, conn, m.key));
            room = r;
          } else {
            await this.prune();
            const r = await this.room(m.code);
            if (!r) throw new RuleError('no_room', NO_ROOM);
            try { seat = await r.run(() => (m.t === 'join' ? r.join(m.name, conn, m.key) : r.resume(m.secret, conn))); }
            catch (e) { if (e instanceof RuleError && e.code === 'no_room') this.rooms.delete(m.code); throw e; }
            room = r;
          }
          if (ws.readyState !== ws.OPEN) { const r = room, s = seat; await r.run(() => r.disconnect(s, conn)); }
          return;
        }
        if (!room || !seat) throw new RuleError('no_room', 'Спершу увійдіть до кімнати');
        const r = room, s = seat;
        await r.run(() => r.handle(s, m));
        if (m.t === 'leave') room = seat = null;
      }).catch(fail);
    });
    ws.on('close', () => { chain = chain.then(async () => { if (room && seat) { const r = room, s = seat; await r.run(() => r.disconnect(s, conn)); } }).catch(e => console.error(e)); });
  }

  private async serve(q: IncomingMessage, r: ServerResponse): Promise<void> {
    try {
      const path = decodeURIComponent(new URL(q.url ?? '/', 'http://x').pathname);
      if (path === '/api/health') { r.writeHead(200, { 'content-type': 'application/json' }); return void r.end(JSON.stringify({ ok: true, rooms: this.rooms.size, players: this.wss.clients.size })); }
      if (path.startsWith('/api/')) {
        const ip = this.ip(q), lim = this.apiLimits.get(ip) ?? new Bucket(60, 3);
        this.apiLimits.set(ip, lim);
        if (!lim.take()) { r.writeHead(429, { 'access-control-allow-origin': '*' }); return void r.end(); }
        await this.prune();
        if (path === '/api/cleanup') { r.writeHead(204); return void r.end(); }
        return await api(path, q, r, this.o.store);
      }
      const root = this.o.staticDir && resolve(this.o.staticDir);
      if (!root || (q.method !== 'GET' && q.method !== 'HEAD')) { r.writeHead(404); return void r.end(); }
      let file = normalize(join(root, path));
      if (file !== root && !file.startsWith(root + sep)) { r.writeHead(403); return void r.end(); }
      let st = await stat(file).catch(() => null);
      if (!st?.isFile()) {
        if (extname(path)) { r.writeHead(404); return void r.end(); }
        file = join(root, 'index.html');
        st = await stat(file).catch(() => null);
        if (!st) { r.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' }); return void r.end('Клієнт не зібрано: npm run build'); }
      }
      const immutable = /\/bundle\//.test(path);
      r.writeHead(200, {
        'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'content-length': st.size, 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin',
        'cache-control': immutable ? 'public, max-age=31536000, immutable' : extname(file) === '.html' ? 'no-cache' : 'public, max-age=86400',
      });
      if (q.method === 'HEAD') return void r.end();
      createReadStream(file).on('error', () => r.destroy()).pipe(r);
    } catch { r.writeHead(400); r.end(); }
  }
}
