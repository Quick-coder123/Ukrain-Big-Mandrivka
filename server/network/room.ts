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
import type { Store } from '@server/persistence/store';

export interface Seat {
  id: PlayerId; name: string; token: TokenId; color: string; ready: boolean; bot: BotProfile | null;
  /** SHA-256 секрету; сам секрет знає лише клієнт. */
  secretHash: string | null; replaced: boolean; /** Гравець пішов остаточно. */ left: boolean; votes: PlayerId[]; processed: string[];
}
export interface RoomSnapshot {
  code: string; host: PlayerId; status: 'lobby' | 'playing' | 'over'; settings: RoomSettings; seats: Seat[]; game: GameState | null;
  chat: ChatLine[]; elapsedMs: number; nextSeat: number; updatedAt: number;
}
export interface Conn { send(m: ServerMessage): void; close(): void }
export interface RoomTiming { botMs: number; graceMs: number }

const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const REPLACEMENT: BotProfile = { difficulty: 'normal', style: 'cautious' };
export const ROOM_TIMING: RoomTiming = { botMs: 1100, graceMs: 45000 };

/** Одна кімната. Усі операції виконуються строго по черзі, тож гонок за станом немає. */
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

  constructor(public d: RoomSnapshot, private store: Store, private timing: RoomTiming = ROOM_TIMING) {
    if (d.status === 'playing') {
      // Після перезапуску сервера всі відключені: дати час повернутися.
      for (const s of d.seats) if (!s.bot && !s.left) this.startGrace(s.id);
      this.startClock();
      this.schedule();
    }
  }
  static create(code: string, settings: RoomSettings, store: Store, timing?: RoomTiming): Room {
    return new Room({ code, host: '', status: 'lobby', settings, seats: [], game: null, chat: [], elapsedMs: 0, nextSeat: 0, updatedAt: Date.now() }, store, timing);
  }
  get online(): number { return this.conns.size; }

  /** Послідовне виконання: наступна операція чекає, доки збережеться попередня. */
  run<T>(f: () => Promise<T> | T): Promise<T> {
    const p = this.queue.then(f);
    this.queue = p.catch(() => undefined);
    return p;
  }

  /* ---------- Вхід ---------- */

  async join(name: string, conn: Conn): Promise<PlayerId> {
    if (this.d.status !== 'lobby') throw new RuleError('started', 'Партія вже почалася');
    if (this.d.seats.length >= this.d.settings.seats) throw new RuleError('full', 'У кімнаті немає вільних місць');
    const secret = randomBytes(24).toString('base64url');
    const seat = this.addSeat(name, null);
    seat.secretHash = hash(secret);
    if (!this.d.host) this.d.host = seat.id;
    this.conns.set(seat.id, conn);
    await this.persist();
    conn.send({ t: 'welcome', code: this.d.code, seat: seat.id, secret, room: this.view(), chat: this.d.chat });
    this.broadcastRoom();
    return seat.id;
  }
  async resume(secret: string, conn: Conn): Promise<PlayerId> {
    const h = Buffer.from(hash(secret));
    const seat = this.d.seats.find(s => s.secretHash && !s.left && timingSafeEqual(Buffer.from(s.secretHash), h));
    if (!seat) throw new RuleError('denied', 'Немає доступу до цієї кімнати');
    const old = this.conns.get(seat.id);
    this.conns.set(seat.id, conn);
    old?.close();
    clearTimeout(this.grace.get(seat.id));
    this.grace.delete(seat.id);
    seat.replaced = false;
    seat.votes = [];
    await this.persist();
    conn.send({ t: 'welcome', code: this.d.code, seat: seat.id, secret, room: this.view(), chat: this.d.chat });
    if (this.d.game) conn.send(this.sync());
    this.schedule();
    this.broadcastRoom();
    return seat.id;
  }
  async disconnect(id: PlayerId, conn: Conn): Promise<void> {
    if (this.conns.get(id) !== conn) return; // уже перепідключився
    this.conns.delete(id);
    if (this.d.status === 'playing') this.startGrace(id);
    if (this.d.status === 'lobby') { const s = this.seat(id); if (s) s.ready = false; }
    this.broadcastRoom();
  }
  private startGrace(id: PlayerId): void {
    if (this.d.settings.onDisconnect !== 'bot') return;
    clearTimeout(this.grace.get(id));
    this.grace.set(id, setTimeout(() => void this.run(async () => {
      const s = this.seat(id);
      if (!s || this.conns.has(id) || this.d.status !== 'playing') return;
      s.replaced = true;
      await this.persist();
      this.broadcastRoom();
      this.schedule();
    }), this.timing.graceMs));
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
        this.conns.get(m.seat)?.send({ t: 'kicked' });
        this.conns.delete(m.seat);
        this.d.seats = this.d.seats.filter(s => s.id !== m.seat);
      } else if (m.t === 'start') return this.start();
    }
    await this.persist();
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
    await this.persist();
    this.startClock();
    this.resetDecision();
    this.broadcast(this.sync());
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
      if (e.code === 'stale' && this.d.game) conn?.send(this.sync());
    }
  }

  /** Транзакція: робоча копія → правила → запис у сховище → заміна стану → розсилка. */
  private async commit(by: PlayerId, a: GameAction | 'time', reqId?: string): Promise<void> {
    const before = this.d.game!, next = structuredClone(before);
    if (a === 'time') finishByTime(next, cryptoRng); else applyAction(next, by, a, cryptoRng);
    const seat = this.seat(by), processed = reqId && seat ? [...seat.processed, reqId].slice(-50) : null;
    const status = next.phase === 'over' ? 'over' as const : this.d.status;
    const draft: RoomSnapshot = { ...this.d, status, game: next, updatedAt: Date.now(), seats: this.d.seats.map(s => (s === seat && processed ? { ...s, processed } : s)) };
    await this.store.save(draft);
    this.d = draft;
    this.showMs = showTime(next.events.slice(before.events.length));
    if (status === 'over') this.stopTimers(); else this.resetDecision();
    this.broadcast({ t: 'update', view: viewOf(next), events: next.events.slice(before.events.length), ledger: next.ledger.slice(before.ledger.length), room: this.view() });
    this.schedule();
  }

  private async vote(seat: Seat, target: PlayerId): Promise<void> {
    const t = this.seat(target);
    if (this.d.status !== 'playing' || this.d.settings.onDisconnect !== 'vote' || !t || t.bot || t.replaced || this.conns.has(target)) throw new RuleError('no_vote', 'Голосування зараз недоступне');
    if (!t.votes.includes(seat.id)) t.votes.push(seat.id);
    const voters = this.d.seats.filter(s => this.conns.has(s.id));
    if (voters.every(s => t.votes.includes(s.id))) { t.replaced = true; t.votes = []; }
    await this.persist();
    this.broadcastRoom();
    this.schedule();
  }
  private async leave(seat: Seat): Promise<void> {
    const conn = this.conns.get(seat.id);
    this.conns.delete(seat.id);
    if (this.d.status === 'playing') { seat.left = true; seat.replaced = true; } // місце дограє бот
    else if (this.d.status === 'lobby') this.d.seats = this.d.seats.filter(s => s !== seat);
    if (this.d.host === seat.id) this.d.host = this.d.seats.find(s => !s.bot && !s.left)?.id ?? '';
    await this.persist();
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
  private resetDecision(): void { this.decisionAt = this.d.settings.turnSeconds ? Date.now() + this.d.settings.turnSeconds * 1000 + this.showMs : null; }
  private startClock(): void {
    this.lastTick = Date.now();
    this.resetDecision();
    this.clock = setInterval(() => void this.run(() => this.tick()).catch(e => console.error('Помилка годинника', this.d.code, e)), 1000);
  }
  private async tick(): Promise<void> {
    const now = Date.now(), dt = now - this.lastTick;
    this.lastTick = now;
    if (this.d.status !== 'playing' || !this.d.game) return;
    if (this.paused) { if (this.decisionAt) this.decisionAt += dt; return; }
    this.d.elapsedMs += dt;
    if (this.d.settings.timeLimitMin && this.d.elapsedMs >= this.d.settings.timeLimitMin * 60000) return this.commit(this.d.host, 'time');
    if (this.decisionAt && now >= this.decisionAt) {
      const id = actorOf(this.d.game);
      if (id && !this.controller(id)) await this.commit(id, autoAction(viewOf(this.d.game), id, cryptoRng));
    }
  }
  private stopTimers(): void {
    if (this.clock) clearInterval(this.clock);
    if (this.botTimer) clearTimeout(this.botTimer);
    this.grace.forEach(t => clearTimeout(t));
    this.clock = this.botTimer = null;
    this.grace.clear();
  }
  async close(): Promise<void> { this.closed = true; this.stopTimers(); await this.queue; if (this.d.seats.length) await this.persist(); this.conns.forEach(c => c.close()); }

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
  private async persist(): Promise<void> { this.d.updatedAt = Date.now(); await this.store.save(this.d); }
  view(): RoomView {
    const d = this.d, now = Date.now();
    return {
      code: d.code, host: d.host, status: d.status, settings: d.settings,
      seats: d.seats.map(s => ({ id: s.id, name: s.name, token: s.token, color: s.color, ready: s.ready || s.id === d.host, online: !!s.bot || this.conns.has(s.id), bot: s.bot, replaced: s.replaced, votes: s.votes.length })),
      timeLeft: d.settings.timeLimitMin && d.status === 'playing' ? Math.max(0, d.settings.timeLimitMin * 60000 - d.elapsedMs) : null,
      decisionLeft: this.decisionAt && d.status === 'playing' ? Math.max(0, this.decisionAt - now) : null,
    };
  }
  private sync(): ServerMessage { const g = this.d.game!; return { t: 'sync', view: viewOf(g), events: g.events, ledger: g.ledger, room: this.view() }; }
  private broadcast(m: ServerMessage): void { this.conns.forEach(c => c.send(m)); }
  private broadcastRoom(): void { this.broadcast({ t: 'room', room: this.view() }); }
}
