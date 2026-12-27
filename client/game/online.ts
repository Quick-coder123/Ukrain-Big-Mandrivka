import type { GameAction } from '@shared/types';
import type { ServerMessage } from '@shared/types/network';
import type { ClientMessage, RoomSettings } from '@shared/schemas';
import { audio } from '@client/audio/audio';
import { director } from './director';
import { serverUrl } from './settings';
import { type Session, game, resetGame, useGame } from './store';

const KEY = 'mandrivka.room';
export interface SavedRoom { code: string; secret: string; url: string }
export function savedRoom(): SavedRoom | null { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null') as SavedRoom | null; } catch { return null; } }
type Hello = Extract<ClientMessage, { t: 'create' | 'join' | 'resume' }>;

class OnlineSession implements Session {
  kind = 'online' as const;
  private ws: WebSocket | null = null; private saved: SavedRoom | null = null;
  private closed = false; private tries = 0; private retry = 0; private ping = 0; private lastSeen = 0;
  private version = 0;
  /** Непідтверджена дія: після перепідключення надсилається з тим самим id, тож не виконається двічі. */
  private inflight: Extract<ClientMessage, { t: 'action' }> | null = null;
  constructor(private url: string, private hello: Hello, private fail: (m: string) => void) { this.connect(); addEventListener('online', this.wake); document.addEventListener('visibilitychange', this.wake); }

  private wake = (): void => { if (!this.closed && !document.hidden && this.ws?.readyState !== WebSocket.OPEN) { this.tries = 0; clearTimeout(this.retry); this.connect(); } };
  private connect(): void {
    if (this.ws && this.ws.readyState <= WebSocket.OPEN) return;
    game().set({ connection: 'connecting' });
    let ws: WebSocket;
    try { ws = new WebSocket(this.url); } catch { this.end('Некоректна адреса сервера'); return; }
    this.ws = ws;
    ws.onopen = () => {
      this.tries = 0; this.lastSeen = Date.now();
      ws.send(JSON.stringify(this.saved ? { t: 'resume', code: this.saved.code, secret: this.saved.secret } : this.hello));
      clearInterval(this.ping);
      this.ping = window.setInterval(() => { if (Date.now() - this.lastSeen > 25000) ws.close(); else if (ws.readyState === WebSocket.OPEN) ws.send('{"t":"ping"}'); }, 8000);
    };
    ws.onmessage = e => { this.lastSeen = Date.now(); this.take(JSON.parse(e.data as string) as ServerMessage); };
    ws.onclose = e => {
      if (this.ws !== ws || this.closed) return;
      clearInterval(this.ping);
      if (e.code === 4000) return this.end('Гру відкрито в іншій вкладці');
      if (!this.saved && this.tries > 1) return this.end('Не вдалося з\'єднатися із сервером');
      game().set({ connection: 'lost' });
      this.retry = window.setTimeout(() => this.connect(), Math.min(10000, 500 * 2 ** this.tries++));
    };
  }
  private end(message: string): void { this.stop(); resetGame(); game().set({ screen: 'menu' }); this.fail(message); }
  private stop(): void { this.closed = true; clearTimeout(this.retry); clearInterval(this.ping); director.stop(); this.ws?.close(); removeEventListener('online', this.wake); document.removeEventListener('visibilitychange', this.wake); }

  private take(m: ServerMessage): void {
    const g = game();
    switch (m.t) {
      case 'welcome':
        this.saved = { code: m.code, secret: m.secret, url: this.url };
        localStorage.setItem(KEY, JSON.stringify(this.saved));
        g.set({ session: this, connection: 'ok', mine: [m.seat], viewer: m.seat, room: m.room, roomAt: Date.now(), chat: m.chat, ...(m.room.status === 'lobby' ? { screen: 'lobby' as const, dialog: null } : {}) });
        if (this.inflight) this.raw(this.inflight);
        return;
      case 'room': return g.set({ room: m.room, roomAt: Date.now() });
      case 'sync':
        this.version = m.view.version;
        g.set({ room: m.room, roomAt: Date.now(), screen: 'game', connection: 'ok' });
        return director.reset(m.view, m.events, m.ledger);
      case 'update':
        this.version = m.view.version;
        g.set({ room: m.room, roomAt: Date.now() });
        return director.push(m);
      case 'ack':
        if (this.inflight?.id === m.id) this.inflight = null;
        if (!m.ok) { g.set({ pending: false }); if (m.code !== 'stale') g.say(m.message ?? 'Дію відхилено', true); }
        return;
      case 'chat': {
        const open = g.dialog?.type === 'chat' || g.screen === 'lobby';
        useGame.setState(s => ({ chat: [...s.chat, m.line], unread: open || g.mine.includes(m.line.seat) ? 0 : s.unread + 1 }));
        if (!g.mine.includes(m.line.seat)) audio.play('click');
        return;
      }
      case 'kicked': localStorage.removeItem(KEY); return this.end('Господар вилучив вас із кімнати');
      case 'error':
        g.set({ pending: false });
        if (m.code === 'rate') this.inflight = null;
        if (['no_room', 'denied', 'started', 'full', 'busy'].includes(m.code) && g.connection !== 'ok') { if (m.code === 'no_room' || m.code === 'denied') localStorage.removeItem(KEY); return this.end(m.message); }
        return g.say(m.message, true);
      case 'pong': return;
    }
  }
  private raw(m: ClientMessage): boolean { if (this.ws?.readyState !== WebSocket.OPEN) return false; this.ws.send(JSON.stringify(m)); return true; }
  request(m: ClientMessage): void { if (!this.raw(m)) game().say('Немає з\'єднання із сервером', true); }
  send(action: GameAction): void {
    if (game().busy || this.inflight) return;
    this.inflight = { t: 'action', id: crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`, version: this.version, action };
    game().set({ pending: true });
    this.raw(this.inflight);
  }
  idle(): void { /* ходи ботів веде сервер */ }
  /** Повністю вийти: місце звільняється або переходить до бота. */
  leave(): void { this.raw({ t: 'leave' }); localStorage.removeItem(KEY); this.detach(); }
  /** Повернутися в меню, зберігши місце. */
  detach(): void { this.stop(); resetGame(); game().set({ screen: 'menu' }); }
}
let current: OnlineSession | null = null;
export const online = (): OnlineSession | null => (game().session?.kind === 'online' ? (game().session as OnlineSession) : current);
function start(hello: Hello, url = serverUrl()): void {
  const g = game();
  if (!url) { g.say('Вкажіть адресу сервера в налаштуваннях мережі', true); g.open({ type: 'settings', tab: 'network' }); return; }
  current = new OnlineSession(url, hello, m => game().say(m, true));
}
export const createRoom = (name: string, settings: RoomSettings): void => start({ t: 'create', name, settings });
export const joinRoom = (code: string, name: string): void => start({ t: 'join', code: code.toUpperCase(), name });
export const resumeRoom = (): void => { const s = savedRoom(); if (s) { start({ t: 'resume', code: s.code, secret: s.secret }, s.url); } };
