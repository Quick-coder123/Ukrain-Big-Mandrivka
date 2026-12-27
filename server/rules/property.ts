import type { PlayerId } from '@shared/types';
import { assetMortgage, unmortgageCost } from '@shared/config';
import { HOTEL_LEVEL } from '@shared/constants';
import { type Ctx, RuleError, emit } from '@server/game-engine/context';
import { transfer } from '@server/economy/bank';
import { checkBuild, checkMortgage, checkSell, checkSellGroup, checkUnmortgage, groupRefs, sellPrice } from './queries';

function must(r: { ok: boolean; code?: string; why?: string }): void {
  if (!r.ok) throw new RuleError(r.code!, r.why!);
}

export function build(c: Ctx, id: PlayerId, ref: string): void {
  must(checkBuild(c.s, c.b, id, ref));
  const a = c.s.assets[ref];
  transfer(c, id, 'bank', c.b.properties[ref].houseCost, 'build', ref);
  if (a.level === 4) { c.s.bank.hotels--; c.s.bank.houses += 4; } else c.s.bank.houses--;
  a.level++;
  emit(c, { type: 'built', player: id, asset: ref, level: a.level });
}
export function sellBuilding(c: Ctx, id: PlayerId, ref: string): void {
  must(checkSell(c.s, c.b, id, ref));
  const a = c.s.assets[ref];
  if (a.level === HOTEL_LEVEL) { c.s.bank.hotels++; c.s.bank.houses -= 4; } else c.s.bank.houses++;
  a.level--;
  transfer(c, 'bank', id, sellPrice(c.b, ref), 'sellBuilding', ref);
  emit(c, { type: 'sold', player: id, asset: ref, level: a.level });
}
/** Продаж усіх будівель набору разом: завжди можливий, навіть коли в банку немає будинків на розмін готелю. */
export function sellGroup(c: Ctx, id: PlayerId, ref: string): void {
  must(checkSellGroup(c.s, c.b, id, ref));
  liquidateGroup(c, id, ref);
}
export function liquidateGroup(c: Ctx, id: PlayerId, ref: string): void {
  for (const r of groupRefs(c.b, ref)) {
    const a = c.s.assets[r];
    if (!a.level) continue;
    const sum = a.level * sellPrice(c.b, r);
    if (a.level === HOTEL_LEVEL) c.s.bank.hotels++; else c.s.bank.houses += a.level;
    a.level = 0;
    transfer(c, 'bank', id, sum, 'sellBuilding', r);
    emit(c, { type: 'sold', player: id, asset: r, level: 0 });
  }
}
export function mortgage(c: Ctx, id: PlayerId, ref: string): void {
  must(checkMortgage(c.s, c.b, id, ref));
  c.s.assets[ref].mortgaged = true;
  transfer(c, 'bank', id, assetMortgage(c.b, ref), 'mortgage', ref);
  emit(c, { type: 'mortgaged', player: id, asset: ref });
}
export function unmortgage(c: Ctx, id: PlayerId, ref: string): void {
  must(checkUnmortgage(c.s, c.b, id, ref));
  transfer(c, id, 'bank', unmortgageCost(c.b, ref), 'unmortgage', ref);
  c.s.assets[ref].mortgaged = false;
  emit(c, { type: 'unmortgaged', player: id, asset: ref });
}
