import type { BoardId, GameState, Rng } from '../shared/types';
import { BOARDS } from '../shared/config';
import { PLAYER_COLORS, TOKENS } from '../shared/constants';
import { applyAction, createGame } from '../server/game-engine/engine';
import { seededRng } from '../server/game-engine/rng';

/** Генератор із заданими значеннями кубиків; далі — псевдовипадковий. */
export function scripted(...dice: number[]): Rng & { push: (...d: number[]) => void } {
  const q = [...dice], tail = seededRng(7);
  return { int: max => (max === 6 && q.length ? q.shift()! - 1 : tail.int(max)), push: (...d) => { q.push(...d); } };
}
/** Партія, де першим ходить p0. */
export function start(players = 3, boardId: BoardId = 'b40', cash = 15000) {
  const rng = scripted();
  const s = createGame({ boardId, startingCash: cash, timeLimitMin: 0 },
    Array.from({ length: players }, (_, i) => ({ name: `Г${i}`, token: TOKENS[i].id, color: PLAYER_COLORS[i], bot: null })), rng);
  rng.push(6, 6);
  for (let i = 1; i < players; i++) rng.push(1, 2);
  for (let i = 0; i < players; i++) applyAction(s, `p${i}`, { type: 'rollOrder' }, rng);
  const b = BOARDS[boardId];
  const act = (id: string, a: Parameters<typeof applyAction>[2]) => applyAction(s, id, a, rng);
  /** Кинути вказані кубики поточним гравцем. */
  const roll = (a: number, c: number) => { rng.push(a, c); act(s.current, { type: 'roll' }); };
  const give = (id: string, ...refs: string[]) => refs.forEach(r => { s.assets[r].owner = id; });
  const P = (id: string) => s.players.find(p => p.id === id)!;
  const at = (id: string, ref: string, back = 0) => { P(id).pos = (b.cells.findIndex(c => 'ref' in c && c.ref === ref) - back + b.size) % b.size; };
  return { s, b, rng, act, roll, give, P, at };
}
/** Наступна картка в колоді. */
export function topCard(s: GameState, id: string) {
  const d = id.startsWith('ch') ? 'chance' : 'chest';
  s.decks[d] = [id, ...s.decks[d].filter(x => x !== id)];
}
/** Журнал має точно відтворювати баланси. */
export function ledgerBalances(s: GameState): Record<string, number> {
  const bal: Record<string, number> = Object.fromEntries(s.players.map(p => [p.id, 0]));
  for (const t of s.ledger) { if (t.from !== 'bank') bal[t.from] -= t.amount; if (t.to !== 'bank') bal[t.to] += t.amount; }
  return bal;
}
export const side = (cash = 0, assets: string[] = [], jailCards = 0) => ({ cash, assets, jailCards });
