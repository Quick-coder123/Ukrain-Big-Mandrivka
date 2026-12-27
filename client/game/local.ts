import type { GameAction, GameOptions, GameState, PlayerSetup } from '@shared/types';
import { RuleError, applyAction, createGame, finishByTime, viewOf } from '@server/game-engine/engine';
import { cryptoRng } from '@server/game-engine/rng';
import { actorOf } from '@server/rules/queries';
import { autoAction, decide } from '@server/bots/bot';
import { director } from './director';
import { type Session, game, resetGame } from './store';

const KEY = 'mandrivka.local';
interface Save { v: 1; state: GameState; elapsed: number; hideFinance: boolean }
export function savedGame(): Save | null {
  try { const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Save | null; return s?.v === 1 && s.state.phase !== 'over' ? s : null; } catch { return null; }
}

/** Локальний хост: той самий рушій, що й на сервері, але в межах пристрою. */
class LocalSession implements Session {
  kind = 'local' as const;
  private timer = 0; private clock = 0; private alive = true;
  constructor(private s: GameState, private elapsed: number, private hide: boolean) {
    const humans = s.players.filter(p => !p.bot).map(p => p.id);
    game().set({ session: this, screen: 'game', mine: humans, viewer: hide && humans.length > 1 ? null : humans[0] ?? null, hideFinance: hide && humans.length > 1, dialog: null, timeLeft: this.left() });
    director.reset(viewOf(s), s.events, s.ledger);
    let last = Date.now();
    this.clock = window.setInterval(() => {
      const now = Date.now(), dt = Math.min(2000, now - last);
      last = now;
      if (!this.s.options.timeLimitMin || this.s.phase === 'over' || document.hidden) return;
      this.elapsed += dt;
      game().set({ timeLeft: this.left() });
      if (this.left() === 0 && !game().busy) this.apply(n => finishByTime(n, cryptoRng));
    }, 500);
  }
  private left(): number | null { return this.s.options.timeLimitMin ? Math.max(0, this.s.options.timeLimitMin * 60000 - this.elapsed) : null; }
  private save(): void {
    try { localStorage.setItem(KEY, JSON.stringify({ v: 1, state: this.s, elapsed: this.elapsed, hideFinance: this.hide } satisfies Save)); } catch { /* сховище переповнене: гра триває без збереження */ }
  }
  private apply(f: (next: GameState) => void): void {
    const next = structuredClone(this.s);
    f(next);
    const prev = this.s;
    this.s = next;
    this.save();
    director.push({ view: viewOf(next), events: next.events.slice(prev.events.length), ledger: next.ledger.slice(prev.ledger.length) });
  }
  send(a: GameAction): void {
    const id = a.type === 'cancelTrade' ? this.s.trade?.from : actorOf(this.s);
    if (!this.alive || game().busy || !id || this.s.players.find(p => p.id === id)?.bot) return;
    try { this.apply(n => applyAction(n, id, a, cryptoRng)); } catch (e) { if (!(e instanceof RuleError)) throw e; game().say(e.message, true); }
  }
  idle(): void {
    clearTimeout(this.timer);
    const id = actorOf(this.s), bot = id ? this.s.players.find(p => p.id === id)?.bot : null;
    if (!this.alive || !id || !bot) return;
    this.timer = window.setTimeout(() => {
      if (!this.alive || game().busy) return;
      const v = viewOf(this.s), a = decide(v, id, bot, cryptoRng);
      try { this.apply(n => applyAction(n, id, a, cryptoRng)); }
      catch (e) { if (!(e instanceof RuleError)) throw e; this.apply(n => applyAction(n, id, autoAction(v, id, cryptoRng), cryptoRng)); }
    }, this.s.phase === 'auction' || this.s.phase === 'debt' ? 380 : 520);
  }
  leave(): void { this.alive = false; clearTimeout(this.timer); clearInterval(this.clock); director.stop(); if (this.s.phase === 'over') localStorage.removeItem(KEY); resetGame(); game().set({ screen: 'menu' }); }
}
export function startLocal(options: GameOptions, players: PlayerSetup[], hideFinance: boolean): void { new LocalSession(createGame(options, players, cryptoRng), 0, hideFinance); }
export function resumeLocal(): void { const s = savedGame(); if (s) new LocalSession(s.state, s.elapsed, s.hideFinance); }
