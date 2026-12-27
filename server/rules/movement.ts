import type { PlayerState } from '@shared/types';
import { cellIndexOf } from '@shared/config';
import { type Ctx, emit } from '@server/game-engine/context';
import { transfer } from '@server/economy/bank';
import { rentOf } from './queries';
import { drawCard } from './cards';

const mod = (n: number, m: number) => ((n % m) + m) % m;

/** Рух на steps клітинок. Вперед — із винагородою за прохід або зупинку на Старті. */
export function moveBy(c: Ctx, p: PlayerState, steps: number, rentMult = 1): void {
  const n = c.b.size, from = p.pos, dir = Math.sign(steps);
  const path = Array.from({ length: Math.abs(steps) }, (_, i) => mod(from + dir * (i + 1), n));
  p.pos = mod(from + steps, n);
  emit(c, { type: 'move', player: p.id, from, to: p.pos, path, jump: false });
  if (steps > 0 && path.includes(0)) transfer(c, 'bank', p.id, c.b.startBonus, 'startBonus');
  land(c, p, rentMult);
}
export function moveToIndex(c: Ctx, p: PlayerState, index: number, rentMult = 1): void {
  moveBy(c, p, mod(index - p.pos, c.b.size) || c.b.size, rentMult);
}
export const moveToRef = (c: Ctx, p: PlayerState, ref: string): void => moveToIndex(c, p, cellIndexOf(c.b, ref));

export function sendToJail(c: Ctx, p: PlayerState, reason: 'cell' | 'card' | 'doubles'): void {
  const from = p.pos;
  p.pos = c.b.cells.findIndex(x => x.type === 'jail');
  p.inJail = true;
  p.jailTries = 0;
  c.s.extraRoll = false;
  c.s.rolled = true;
  emit(c, { type: 'jailed', player: p.id, reason });
  emit(c, { type: 'move', player: p.id, from, to: p.pos, path: [p.pos], jump: true });
}

/** Дія клітинки, на якій зупинився гравець. */
function land(c: Ctx, p: PlayerState, rentMult: number): void {
  const cell = c.b.cells[p.pos];
  switch (cell.type) {
    case 'start': case 'jail': return;
    case 'parking': emit(c, { type: 'parking', player: p.id }); return;
    case 'goToJail': sendToJail(c, p, 'cell'); return;
    case 'tax':
      c.s.debts.push({ debtor: p.id, creditor: 'bank', amount: c.b.taxes[cell.tax], kind: 'tax', ref: cell.tax });
      return;
    case 'chance': case 'chest': drawCard(c, p, cell.type); return;
    default: {
      const a = c.s.assets[cell.ref];
      if (!a.owner) { c.s.pendingBuy = cell.ref; return; }
      if (a.owner === p.id || a.mortgaged) return;
      const sum = c.s.dice ? c.s.dice[0] + c.s.dice[1] : 0;
      c.s.debts.push({ debtor: p.id, creditor: a.owner, amount: rentOf(c.s, c.b, cell.ref, sum) * rentMult, kind: 'rent', ref: cell.ref });
    }
  }
}
