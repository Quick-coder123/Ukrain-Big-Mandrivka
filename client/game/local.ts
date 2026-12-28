import type { GameAction, GameOptions, GameState, PlayerSetup } from '@shared/types';
import { RuleError, applyAction, createGame, finishByTime, viewOf } from '@server/game-engine/engine';
import { cryptoRng } from '@server/game-engine/rng';
import { actorOf } from '@server/rules/queries';
import { autoAction, decide } from '@server/bots/bot';
import { director } from './director';
import { dropSave, fetchSave, isDone, pushSave, syncCloud, useCloud } from './cloud';
import { type Session, game, resetGame } from './store';
import { EMPTY_GAME_MS } from '@shared/constants';
import type { SaveSummary } from '@shared/types/network';

/** KEY — остання партія, OLD — інші незавершені. Кожна має копію на сервері. */
const KEY = 'mandrivka.local', OLD = 'mandrivka.saved';
export interface Save { v: 1; id: string; at: number; state: GameState; elapsed: number; hideFinance: boolean }
export interface LocalInfo { id: string; version: number; turn: number; names: string[]; humans: number; at: number }
export const newId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');
/** У партії 30 хвилин нікого немає. */
const empty = (s: Save): boolean => s.at < Date.now() - EMPTY_GAME_MS;
export function savedGame(): Save | null {
  try { const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Save | null; if (s?.v !== 1 || s.state.phase === 'over') return null; if (!s.id) { s.id = newId(); s.at = Date.now(); localStorage.setItem(KEY, JSON.stringify(s)); } if (empty(s)) { localStorage.removeItem(KEY); return null; } return s; } catch { return null; }
}
const older = (): Save[] => { try { return (JSON.parse(localStorage.getItem(OLD) ?? '[]') as Save[]).filter(s => !empty(s)); } catch { return []; } };
function keep(l: Save[]): void { for (let n = Math.min(l.length, 8); ; n--) { try { localStorage.setItem(OLD, JSON.stringify(l.slice(0, n))); return; } catch { if (!n) return; } } }
/** Відкладає поточну партію, щоб нова її не затерла. */
function shelve(except?: string): void {
  const s = savedGame();
  if (s && s.id !== except) { keep([s, ...older().filter(x => x.id !== s.id && x.id !== except)]); } else if (except) keep(older().filter(x => x.id !== except));
}
const info = (s: Save): LocalInfo => ({ id: s.id, version: s.state.version, turn: s.state.turn, names: s.state.players.map(p => p.name), humans: s.state.players.filter(p => !p.bot).length, at: s.at });
export function unfinishedLocal(cloud: SaveSummary[]): LocalInfo[] {
  const cur = savedGame(), out = new Map<string, LocalInfo>();
  for (const x of [...cloud, ...older().map(info), ...(cur ? [info(cur)] : [])]) { const o = out.get(x.id); if (!isDone(x.id) && (!o || x.version >= o.version)) out.set(x.id, x); }
  return [...out.values()].sort((a, b) => b.at - a.at);
}
export function deleteLocal(id: string): void { if (savedGame()?.id === id) localStorage.removeItem(KEY); keep(older().filter(x => x.id !== id)); dropSave(id); }

/** Локальний хост: той самий рушій, що й на сервері, але в межах пристрою. */
class LocalSession implements Session {
  kind = 'local' as const;
  private timer = 0; private clock = 0; private beat = 0; private alive = true;
  constructor(private id: string, private s: GameState, private elapsed: number, private hide: boolean) {
    const humans = s.players.filter(p => !p.bot).map(p => p.id);
    game().set({ session: this, screen: 'game', mine: humans, viewer: hide && humans.length > 1 ? null : humans[0] ?? null, hideFinance: hide && humans.length > 1, dialog: null, timeLeft: this.left() });
    director.reset(viewOf(s), s.events, s.ledger);
    this.save();
    // Доки сторінку відкрито, гравець у партії, навіть якщо довго думає.
    this.beat = window.setInterval(() => this.save(), 3 * 60000);
    document.addEventListener('visibilitychange', this.mark);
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
  private mark = (): void => this.save(true);
  private save(now = false): void {
    if (now && this.s.phase === 'over') return;
    const save: Save = { v: 1, id: this.id, at: Date.now(), state: this.s, elapsed: this.elapsed, hideFinance: this.hide };
    try { localStorage.setItem(KEY, JSON.stringify(save)); } catch { /* сховище переповнене: лишається копія на сервері */ }
    if (this.s.phase === 'over') dropSave(this.id); else pushSave(save, now);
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
  leave(): void { this.alive = false; this.save(true); clearInterval(this.beat); document.removeEventListener('visibilitychange', this.mark); clearTimeout(this.timer); clearInterval(this.clock); director.stop(); if (this.s.phase === 'over') localStorage.removeItem(KEY); resetGame(); game().set({ screen: 'menu' }); }
}
export function startLocal(options: GameOptions, players: PlayerSetup[], hideFinance: boolean): void { shelve(); new LocalSession(newId(), createGame(options, players, cryptoRng), 0, hideFinance); }
/** Продовжує партію з найновішої копії: на пристрої чи на сервері. */
export async function resumeLocal(id: string): Promise<void> {
  const here = [savedGame(), ...older()].find(s => s?.id === id) ?? null, there = useCloud.getState().saves.find(s => s.id === id);
  let s = here;
  if (there && (!here || there.version > here.state.version)) {
    try { s = await fetchSave(id); } catch (e) { if (!here) { void syncCloud(); return game().say((e as { status?: number }).status === 404 ? 'Цю партію видалено: у ній 30 хвилин нікого не було.' : 'Не вдалося завантажити партію. Перевірте мережу й спробуйте ще раз.', true); } }
  }
  if (!s || game().session) return;
  shelve(id);
  new LocalSession(s.id, s.state, s.elapsed, s.hideFinance);
}
