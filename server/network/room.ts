import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { BotProfile, GameAction, GameState, PlayerId, TokenId } from '@shared/types';
import type { ChatLine, RoomView, ServerMessage } from '@shared/types/network';
import type { ClientMessage, RoomSettings } from '@shared/schemas';
import { BOARDS, boardForPlayers } from '@shared/config';
import { showTime } from '@shared/constants/pace';
import { BOT_NAMES, BOT_STYLES, PLAYER_COLORS, TOKENS } from '@shared/constants';
import { RuleError, applyAction, createGame, finishByTime, viewOf } from '@server/game-engine/engine';
import { cryptoRng } from '@server/game-engine/rng';
import { actorOf } from '@server/rules/queries';
import { autoAction, decide } from '@server/bots/bot';
import { Conflict, type Remote, type Store } from '@server/persistence/store';

export interface Seat {
  id: PlayerId; name: string; token: TokenId; color: string; ready: boolean; bot: BotProfile | null;
  /** SHA-256 секрету; сам секрет знає лише клієнт. */
  secretHash: string | null; replaced: boolean; /** Гравець пішов остаточно. */ left: boolean; votes: PlayerId[]; processed: string[];
  /** З'єднання, що зараз володіє місцем: у будь-якому процесі. */ conn?: string;
}
export interface RoomSnapshot {
  /** Номер запису: кожне збереження перевіряє, що ніхто не випередив. */ rev: number;
  code: string; host: PlayerId; status: 'lobby' | 'playing' | 'over'; settings: RoomSettings; seats: Seat[]; game: GameState | null;
  chat: ChatLine[]; elapsedMs: number; nextSeat: number; updatedAt: number;
  /** До якого моменту чекаємо на рішення. */ deadline?: number | null;
}
export interface Conn { id: string; send(m: ServerMessage): void; close(): void }
export interface RoomTiming { botMs: number; graceMs: number }

const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const REPLACEMENT: BotProfile = { difficulty: 'normal', style: 'cautious' };
export const ROOM_TIMING: RoomTiming = { botMs: 1100, graceMs: 45000 };

export const NO_ROOM = 'Кімнату не знайдено. Кімната, у якій 30 хвилин нікого немає, видаляється.';
/**
 * Одна кімната. Операції в процесі виконуються строго по черзі. Якщо сховище спільне для кількох процесів, кожна операція
 * починається зі свіжого стану, а запис проходить, лише коли його ніхто не випередив; інакше операція повторюється.
 */
export class Room {
  private conns = new Map<PlayerId, Conn>();
  private queue: Promise<unknown> = Promise.resolve();
  private botTimer: NodeJS.Timeout | null = null;
  private clock: NodeJS.Timeout | null = null;
  private grace = new Map<PlayerId, NodeJS.Timeout>();
  private decisionAt: number | null = null;
  private lastTick = Date.now();
  private closed = false;
  /** Скільки клієнти ще показуватимуть останній хід. */
  private showMs = 0;
  /** Хто на зв'язку в усіх процесах. */
  private remote: Remote['online'] = new Map();
  /** Пам'ять могла розійтися зі сховищем: перед наступною операцією перечитати. */
  private stale = false;

  constructor(public d: RoomSnapshot, private store: Store, private timing: RoomTiming = ROOM_TIMING) {
    if (d.status === 'playing') {
      // Після перезапуску сервера всі відключені: дати час повернутися.
      for (const s of d.seats) if (!s.bot && !s.left) this.startGrace(s.id);
      this.startClock();
      if (d.deadline) this.decisionAt = Math.max(d.deadline, Date.now() + 15000); // кімнату щойно піднято: дати час роздивитися
      this.schedule();
    }
  }
  static create(code: string, settings: RoomSettings, store: Store, timing?: RoomTiming): Room {
    return new Room({ rev: 0, code, host: '', status: 'lobby', settings, seats: [], game: null, chat: [], elapsedMs: 0, nextSeat: 0, updatedAt: Date.now() }, store, timing);
  }
  get online(): number { return this.conns.size; }

  /** З'єднання, які тримає цей процес. */
  get seated(): { code: string; seat: PlayerId; conn: string }[] { return [...this.conns].map(([seat, c]) => ({ code: this.d.code, seat, conn: c.id })); }

  /** Послідовне виконання: наступна операція чекає, доки збережеться попередня. */
  run<T>(f: () => Promise<T> | T): Promise<T> {
    const p = this.queue.then(async () => {
      for (let i = 0; ; i++) {
        if (this.store.cluster && this.d.rev) {
          const now = (await this.store.cluster.peek([this.d.code])).get(this.d.code);
          if (!now) { this.drop(); throw new RuleError('no_room', NO_ROOM); }
          await this.refresh(now);
        }
        try { return await f(); }
        catch (e) {
          if (!(e instanceof RuleError)) this.stale = true;
          if (!(e instanceof Conflict) || i >= 8) throw e;
        }
      }
    });
    this.queue = p.catch(() => undefined);
    return p;
  }
  /** Звірка зі сховищем за розкладом: показує своїм гравцям те, що сталося в інших процесах. */
  sync(r: Remote): Promise<unknown> { const p = this.queue.then(() => this.refresh(r)); this.queue = p.catch(e => console.error('Помилка звірки', this.d.code, e)); return this.queue; }
  private async refresh(r?: Remote): Promise<void> {
    if (!r || this.closed) return;
    const key = () => this.d.seats.map(s => +this.present(s.id)).join(), before = key();
    this.remote = r.online;
    if (this.stale || r.rev > this.d.rev) {
      const d = await this.store.load(this.d.code);
      if (d) this.adopt(d);
      this.stale = false;
    }
    if (this.d.status === 'playing') for (const s of this.d.seats) if (!s.bot && !s.left) {
      if (this.present(s.id)) { clearTimeout(this.grace.get(s.id)); this.grace.delete(s.id); } else if (!s.replaced && !this.grace.has(s.id)) this.startGrace(s.id);
    }
    if (key() !== before) this.broadcastRoom();
  }
  /** Приймає стан, записаний іншим процесом. */
  private adopt(n: RoomSnapshot): void {
    const o = this.d, chatId = o.chat.at(-1)?.id ?? 0;
    this.d = { ...n, elapsedMs: Math.max(o.elapsedMs, n.elapsedMs) };
    for (const [id, c] of this.conns) {
      const s = this.seat(id);
      if (s && !s.left && s.conn === c.id) continue;
      this.conns.delete(id);
      if (!s) c.send({ t: 'kicked' });
      c.close(); // місце зайнято з іншої вкладки чи пристрою
    }
    for (const line of n.chat) if (line.id > chatId) this.broadcast({ t: 'chat', line });
    this.decisionAt = n.status === 'playing' ? n.deadline ?? null : null;
    const g = n.game, was = o.game;
    if (g && (!was || g.version !== was.version)) {
      const next = !!was && g.version > was.version;
      this.showMs = next ? showTime(g.events.slice(was.events.length)) : 0;
      if (next) this.broadcast({ t: 'update', view: viewOf(g), events: g.events.slice(was.events.length), ledger: g.ledger.slice(was.ledger.length), room: this.view() });
      else this.broadcast(this.sync_());
    }
    if (n.status === 'over') this.stopTimers(); else if (n.status === 'playing' && !this.clock) this.startClock();
    this.broadcastRoom();
    this.schedule();
  }
  private present(id: PlayerId): boolean { const s = this.seat(id); return this.conns.has(id) || (!!s?.conn && this.remote.get(id) === s.conn); }

  /* ---------- Вхід ---------- */

  /** key — ключ пристрою: за ним гравець знаходить своє місце навіть без посилання на кімнату. */
  async join(name: string, conn: Conn, key?: string): Promise<PlayerId> {
    if (key && this.d.seats.some(s => !s.left && s.secretHash === hash(key))) return this.resume(key, conn);
    if (this.d.status !== 'lobby') throw new RuleError('started', 'Партія вже почалася');
    if (this.d.seats.length >= this.d.settings.seats) throw new RuleError('full', 'У кімнаті немає вільних місць');
    const secret = key ?? randomBytes(24).toString('base64url');
    const seat = this.addSeat(name, null);
    seat.secretHash = hash(secret);
    if (!this.d.host) this.d.host = seat.id;
    await this.occupy(seat, secret, conn);
    return seat.id;
  }
  async resume(secret: string, conn: Conn): Promise<PlayerId> {
    const h = Buffer.from(hash(secret));
    const seat = this.d.seats.find(s => s.secretHash && !s.left && timingSafeEqual(Buffer.from(s.secretHash), h));
    if (!seat) throw new RuleError('denied', 'Немає доступу до цієї кімнати');
    seat.replaced = false;
    seat.votes = [];
    await this.occupy(seat, secret, conn);
    if (this.d.game) conn.send(this.sync_());
    this.schedule();
    return seat.id;
  }
  private async occupy(seat: Seat, secret: string, conn: Conn): Promise<void> {
    seat.conn = conn.id;
    await this.persist();
    await this.store.cluster?.enter({ code: this.d.code, seat: seat.id, conn: conn.id });
    const old = this.conns.get(seat.id);
    this.conns.set(seat.id, conn);
    old?.close();
    clearTimeout(this.grace.get(seat.id));
    this.grace.delete(seat.id);
    conn.send({ t: 'welcome', code: this.d.code, seat: seat.id, secret, room: this.view(), chat: this.d.chat });
    this.broadcastRoom();
  }
  async disconnect(id: PlayerId, conn: Conn): Promise<void> {
    if (this.conns.get(id) !== conn) return; // уже перепідключився
    this.conns.delete(id);
    this.remote.delete(id);
    await this.store.cluster?.gone({ code: this.d.code, seat: id, conn: conn.id });
    if (this.d.status === 'playing') this.startGrace(id);
    const s = this.seat(id);
    const unready = this.d.status === 'lobby' && !!s?.ready;
    if (unready) s!.ready = false;
    if (unready || !this.store.cluster) await this.persist(); // без спільної бази час запису показує, відколи в кімнаті нікого немає
    this.broadcastRoom();
  }
  private startGrace(id: PlayerId): void {
    if (this.d.settings.onDisconnect !== 'bot') return;
    clearTimeout(this.grace.get(id));
    this.grace.set(id, setTimeout(() => void this.run(async () => {
      const s = this.seat(id);
      this.grace.delete(id);
      if (!s || s.replaced || this.present(id) || this.d.status !== 'playing') return;
      s.replaced = true;
      await this.persist();
      this.broadcastRoom();
      this.schedule();
    }).catch(e => console.error('Помилка заміни гравця', this.d.code, e)), this.timing.graceMs));
  }

  /* ---------- Повідомлення ---------- */

  async handle(id: PlayerId, m: ClientMessage): Promise<void> {
    const seat = this.seat(id);
    if (!seat || seat.left) throw new RuleError('denied', 'Немає доступу до цієї кімнати');
    switch (m.t) {
      case 'chat': {
        const line: ChatLine = { id: (this.d.chat.at(-1)?.id ?? 0) + 1, seat: id, name: seat.name, text: m.text, at: Date.now() };
        this.d.chat = [...this.d.chat, line].slice(-100);
        await this.persist();
        return this.broadcast({ t: 'chat', line });
      }
      case 'action': return this.action(seat, m.id, m.version, m.action);
      case 'voteBot': return this.vote(seat, m.seat);
      case 'leave': return this.leave(seat);
      case 'settings': case 'token': case 'ready': case 'addBot': case 'kick': case 'start': break;
      default: throw new RuleError('bad_message', 'Неочікуване повідомлення');
    }
    if (this.d.status !== 'lobby') throw new RuleError('started', 'Партія вже почалася');
    let kicked: PlayerId | null = null;
    if (m.t === 'token') {
      if (this.d.seats.some(s => s.token === m.token && s.id !== id)) throw new RuleError('token_taken', 'Цю фішку вже обрано');
      seat.token = m.token;
    } else if (m.t === 'ready') seat.ready = m.ready;
    else {
      if (id !== this.d.host) throw new RuleError('not_host', 'Це може лише господар кімнати');
      if (m.t === 'settings') {
        if (m.settings.seats < this.d.seats.length) throw new RuleError('too_few_seats', 'У кімнаті вже більше гравців');
        this.d.settings = m.settings;
        for (const s of this.d.seats) if (!s.bot && s.id !== id) s.ready = false; // нові правила — нова згода
      } else if (m.t === 'addBot') {
        if (this.d.seats.length >= this.d.settings.seats) throw new RuleError('full', 'У кімнаті немає вільних місць');
        const used = this.d.seats.map(s => s.name), n = this.d.seats.filter(s => s.bot).length;
        this.addSeat(BOT_NAMES.find(x => !used.includes(x)) ?? `Бот ${n + 1}`, { difficulty: m.difficulty, style: m.style ?? BOT_STYLES[n % 4].id }).ready = true;
      } else if (m.t === 'kick') {
        if (m.seat === id) throw new RuleError('self', 'Себе вилучити не можна');
        kicked = m.seat;
        this.d.seats = this.d.seats.filter(s => s.id !== m.seat);
      } else if (m.t === 'start') return this.start();
    }
    await this.persist();
    if (kicked) { this.conns.get(kicked)?.send({ t: 'kicked' }); this.conns.delete(kicked); }
    this.broadcastRoom();
  }

  private async start(): Promise<void> {
    const { seats, settings } = this.d;
    if (seats.length < 2) throw new RuleError('few_players', 'Потрібно щонайменше двоє гравців');
    if (seats.some(s => !s.ready && s.id !== this.d.host)) throw new RuleError('not_ready', 'Не всі гравці готові');
    const boardId = settings.board === 'auto' ? boardForPlayers(seats.length) : settings.board;
    this.d.game = createGame({ boardId, startingCash: settings.startingCash || BOARDS[boardId].startingCash, timeLimitMin: settings.timeLimitMin },
      seats.map(s => ({ id: s.id, name: s.name, token: s.token, color: s.color, bot: s.bot })), cryptoRng);
    this.d.status = 'playing';
    this.d.elapsedMs = 0;
    this.d.deadline = settings.turnSeconds ? Date.now() + settings.turnSeconds * 1000 : null;
    await this.persist();
    this.showMs = 0;
    this.startClock();
    this.broadcast(this.sync_());
    this.schedule();
  }

  private async action(seat: Seat, reqId: string, version: number, a: GameAction): Promise<void> {
    const conn = this.conns.get(seat.id);
    // Повтор того самого запиту підтверджуємо, але не виконуємо вдруге.
    if (seat.processed.includes(reqId)) { conn?.send({ t: 'ack', id: reqId, ok: true }); return; }
    try {
      if (!this.d.game || this.d.status !== 'playing') throw new RuleError('no_game', 'Партія не триває');
      if (version !== this.d.game.version) throw new RuleError('stale', 'Стан гри вже змінився');
      await this.commit(seat.id, a, reqId);
      conn?.send({ t: 'ack', id: reqId, ok: true });
    } catch (e) {
      if (!(e instanceof RuleError)) throw e;
      conn?.send({ t: 'ack', id: reqId, ok: false, code: e.code, message: e.message });
      if (e.code === 'stale' && this.d.game) conn?.send(this.sync_());
    }
  }

  /** Транзакція: робоча копія → правила → запис у сховище → заміна стану → розсилка. */
  private async commit(by: PlayerId, a: GameAction | 'time', reqId?: string): Promise<void> {
    const before = this.d.game!, next = structuredClone(before);
    if (a === 'time') finishByTime(next, cryptoRng); else applyAction(next, by, a, cryptoRng);
    const seat = this.seat(by), processed = reqId && seat ? [...seat.processed, reqId].slice(-50) : null;
    const status = next.phase === 'over' ? 'over' as const : this.d.status;
    const showMs = showTime(next.events.slice(before.events.length)), wait = this.d.settings.turnSeconds;
    const draft: RoomSnapshot = { ...this.d, rev: (this.d.rev ?? 0) + 1, deadline: wait && status === 'playing' ? Date.now() + wait * 1000 + showMs : null, status, game: next, updatedAt: Date.now(), seats: this.d.seats.map(s => (s === seat && processed ? { ...s, processed } : s)) };
    await this.store.save(draft);
    this.d = draft;
    this.showMs = showMs;
    this.decisionAt = draft.deadline ?? null;
    if (status === 'over') this.stopTimers();
    this.broadcast({ t: 'update', view: viewOf(next), events: next.events.slice(before.events.length), ledger: next.ledger.slice(before.ledger.length), room: this.view() });
    this.schedule();
  }

  private async vote(seat: Seat, target: PlayerId): Promise<void> {
    const t = this.seat(target);
    if (this.d.status !== 'playing' || this.d.settings.onDisconnect !== 'vote' || !t || t.bot || t.replaced || this.present(target)) throw new RuleError('no_vote', 'Голосування зараз недоступне');
    if (!t.votes.includes(seat.id)) t.votes.push(seat.id);
    const voters = this.d.seats.filter(s => !s.bot && this.present(s.id));
    if (voters.every(s => t.votes.includes(s.id))) { t.replaced = true; t.votes = []; }
    await this.persist();
    this.broadcastRoom();
    this.schedule();
  }
  private async leave(seat: Seat): Promise<void> {
    if (this.d.status === 'playing') { seat.left = true; seat.replaced = true; } // місце дограє бот
    else if (this.d.status === 'lobby') this.d.seats = this.d.seats.filter(s => s !== seat);
    if (this.d.host === seat.id) this.d.host = this.d.seats.find(s => !s.bot && !s.left)?.id ?? '';
    await this.persist();
    const conn = this.conns.get(seat.id);
    this.conns.delete(seat.id);
    if (conn) await this.store.cluster?.gone({ code: this.d.code, seat: seat.id, conn: conn.id });
    conn?.close();
    this.broadcastRoom();
    this.schedule();
  }

  /* ---------- Боти й годинник ---------- */

  private controller(id: PlayerId): BotProfile | null { const s = this.seat(id)!; return s.bot ?? (s.replaced ? REPLACEMENT : null); }
  /** Без жодної людини партія стоїть на паузі, щоб боти не дограли її самі. */
  private get paused(): boolean { return this.conns.size === 0; }
  private schedule(): void {
    if (this.botTimer) clearTimeout(this.botTimer);
    this.botTimer = null;
    const g = this.d.game;
    if (this.closed || !g || this.d.status !== 'playing' || this.paused) return;
    const id = actorOf(g), bot = id && this.controller(id);
    if (!id || !bot) return;
    this.botTimer = setTimeout(() => void this.run(async () => {
      const cur = this.d.game!;
      if (this.closed || this.d.status !== 'playing' || cur.version !== g.version || !this.controller(id)) return;
      const view = viewOf(cur);
      try { await this.commit(id, decide(view, id, bot, cryptoRng)); }
      catch (e) { if (!(e instanceof RuleError)) throw e; await this.commit(id, autoAction(view, id, cryptoRng)); }
    }).catch(e => { console.error('Помилка ходу бота', this.d.code, e); }), this.timing.botMs * (1 + this.showMs / ROOM_TIMING.botMs));
  }
  private startClock(): void {
    this.lastTick = Date.now();
    this.decisionAt = this.d.deadline ?? null;
    if (this.clock) clearInterval(this.clock);
    this.clock = setInterval(() => this.tick(), 1000);
  }
  private get timeUp(): boolean { return !!this.d.settings.timeLimitMin && this.d.elapsedMs >= this.d.settings.timeLimitMin * 60000; }
  private tick(): void {
    const now = Date.now(), dt = now - this.lastTick;
    this.lastTick = now;
    if (this.d.status !== 'playing' || !this.d.game) return;
    if (this.paused) { if (this.decisionAt) this.decisionAt += dt; return; }
    this.d.elapsedMs += dt;
    if (this.timeUp || (this.decisionAt && now >= this.decisionAt)) void this.run(() => this.expire()).catch(e => console.error('Помилка годинника', this.d.code, e));
  }
  private async expire(): Promise<void> {
    if (this.closed || this.d.status !== 'playing' || !this.d.game) return;
    if (this.timeUp) return this.commit(this.d.host, 'time');
    const id = actorOf(this.d.game);
    if (this.decisionAt && Date.now() >= this.decisionAt && id && !this.controller(id)) await this.commit(id, autoAction(viewOf(this.d.game), id, cryptoRng));
  }
  private stopTimers(): void {
    if (this.clock) clearInterval(this.clock);
    if (this.botTimer) clearTimeout(this.botTimer);
    this.grace.forEach(t => clearTimeout(t));
    this.clock = this.botTimer = null;
    this.grace.clear();
  }
  async close(): Promise<void> {
    const mine = this.seated;
    this.closed = true;
    this.stopTimers();
    await this.queue;
    if (this.store.cluster) for (const s of mine) await this.store.cluster.gone(s); else if (this.d.seats.length) await this.persist(); // спільне сховище вже має останній стан
    this.conns.forEach(c => c.close());
  }
  /** Кімнату вже видалено зі сховища: більше нічого не записуємо. */
  drop(): void { this.closed = true; this.stopTimers(); this.conns.forEach(c => c.close()); }
  /** Нічого не тримає: можна вивантажити з пам'яті. */
  get idle(): boolean { return !this.conns.size && (!this.store.cluster || !this.grace.size); }

  /* ---------- Допоміжне ---------- */

  private seat(id: PlayerId): Seat | undefined { return this.d.seats.find(s => s.id === id); }
  private addSeat(name: string, bot: BotProfile | null): Seat {
    const token = TOKENS.find(t => !this.d.seats.some(s => s.token === t.id))!.id;
    const color = PLAYER_COLORS.find(c => !this.d.seats.some(s => s.color === c))!;
    let unique = name;
    for (let i = 2; this.d.seats.some(s => s.name === unique); i++) unique = `${name.slice(0, 15)} ${i}`;
    const s: Seat = { id: `s${this.d.nextSeat++}`, name: unique, token, color, ready: false, bot, secretHash: null, replaced: false, left: false, votes: [], processed: [] };
    this.d.seats.push(s);
    return s;
  }
  private async persist(): Promise<void> { const next = { ...this.d, rev: (this.d.rev ?? 0) + 1, updatedAt: Date.now() }; await this.store.save(next); this.d = next; }
  view(): RoomView {
    const d = this.d, now = Date.now();
    return {
      code: d.code, host: d.host, status: d.status, settings: d.settings,
      seats: d.seats.map(s => ({ id: s.id, name: s.name, token: s.token, color: s.color, ready: s.ready || s.id === d.host, online: !!s.bot || this.present(s.id), bot: s.bot, replaced: s.replaced, votes: s.votes.length })),
      timeLeft: d.settings.timeLimitMin && d.status === 'playing' ? Math.max(0, d.settings.timeLimitMin * 60000 - d.elapsedMs) : null,
      decisionLeft: this.decisionAt && d.status === 'playing' ? Math.max(0, this.decisionAt - now) : null,
    };
  }
  private sync_(): ServerMessage { const g = this.d.game!; return { t: 'sync', view: viewOf(g), events: g.events, ledger: g.ledger, room: this.view() }; }
  private broadcast(m: ServerMessage): void { this.conns.forEach(c => c.send(m)); }
  private broadcastRoom(): void { this.broadcast({ t: 'room', room: this.view() }); }
}
