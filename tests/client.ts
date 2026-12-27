import { WebSocket } from 'ws';
import type { GameAction, GameEvent, GameView, Transaction } from '../shared/types';
import type { RoomView, ServerMessage } from '../shared/types/network';
import type { ClientMessage, RoomSettings } from '../shared/schemas';

export const settings = (o: Partial<RoomSettings> = {}): RoomSettings => ({ seats: 4, board: 'auto', startingCash: 0, timeLimitMin: 0, turnSeconds: 0, onDisconnect: 'wait', ...o });

/** Мінімальний клієнт протоколу для тестів. */
export class TestClient {
  ws!: WebSocket; msgs: ServerMessage[] = []; view: GameView | null = null; room: RoomView | null = null; seat = ''; secret = ''; code = '';
  events: GameEvent[] = []; ledger: Transaction[] = [];
  private waiters: { f: (c: TestClient) => boolean; ok: () => void }[] = [];
  private n = 0;
  constructor(public url: string) {}
  async open(): Promise<this> {
    this.ws = new WebSocket(this.url);
    this.ws.on('message', d => this.take(JSON.parse(d.toString()) as ServerMessage));
    await new Promise<void>((ok, no) => { this.ws.once('open', () => ok()); this.ws.once('error', no); });
    return this;
  }
  private take(m: ServerMessage): void {
    this.msgs.push(m);
    if (m.t === 'welcome') { this.seat = m.seat; this.secret = m.secret; this.code = m.code; this.room = m.room; }
    if (m.t === 'room') this.room = m.room;
    if (m.t === 'sync') { this.view = m.view; this.room = m.room; this.events = [...m.events]; this.ledger = [...m.ledger]; }
    if (m.t === 'update') { this.view = m.view; this.room = m.room; this.events.push(...m.events); this.ledger.push(...m.ledger); }
    this.waiters = this.waiters.filter(w => { if (!w.f(this)) return true; w.ok(); return false; });
  }
  until(f: (c: TestClient) => boolean, ms = 8000): Promise<void> {
    if (f(this)) return Promise.resolve();
    return new Promise((ok, no) => {
      const t = setTimeout(() => no(new Error(`Час очікування вичерпано: ${f.toString()} · останнє: ${JSON.stringify(this.msgs.at(-1))?.slice(0, 200)}`)), ms);
      this.waiters.push({ f, ok: () => { clearTimeout(t); ok(); } });
    });
  }
  send(m: ClientMessage | Record<string, unknown>): void { this.ws.send(JSON.stringify(m)); }
  async ask(m: ClientMessage | Record<string, unknown>, want: ServerMessage['t']): Promise<ServerMessage> {
    const from = this.msgs.length;
    this.send(m);
    await this.until(c => c.msgs.slice(from).some(x => x.t === want));
    return this.msgs.slice(from).find(x => x.t === want)!;
  }
  async act(action: GameAction, id = `req-${this.seat}-${++this.n}-xxxx`, version = this.view!.version): Promise<Extract<ServerMessage, { t: 'ack' }>> {
    const from = this.msgs.length;
    this.send({ t: 'action', id, version, action });
    const hit = (x: ServerMessage) => x.t === 'ack' && x.id === id;
    await this.until(c => c.msgs.slice(from).some(hit));
    return this.msgs.slice(from).find(hit) as Extract<ServerMessage, { t: 'ack' }>;
  }
  async drop(): Promise<void> { const p = new Promise<void>(ok => this.ws.once('close', () => ok())); this.ws.terminate(); await p; }
}
