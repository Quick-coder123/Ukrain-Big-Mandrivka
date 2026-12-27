/** Оцінка позиції за публічним станом. Жодних звернень до колод чи генератора випадковості. */
import type { BoardConfig, GameView, GroupId, PlayerId } from '@shared/types';
import { GROUPS, LOCATIONS, assetMortgage, assetPrice, cellRef } from '@shared/config';
import { ownedBy, rentOf } from '@server/rules/queries';

export type Owners = Record<string, PlayerId | null>;
export const ownersOf = (v: GameView): Owners => Object.fromEntries(Object.keys(v.assets).map(r => [r, v.assets[r].owner]));

/** Стратегічна цінність майна гравця за вказаного розподілу власників. */
export function portfolio(v: GameView, b: BoardConfig, own: Owners, id: PlayerId): number {
  let sum = 0;
  for (const g of Object.keys(GROUPS) as GroupId[]) {
    const refs = GROUPS[g].members.filter(r => b.properties[r]);
    if (!refs.length) continue;
    const mine = refs.filter(r => own[r] === id);
    if (!mine.length) continue;
    const full = mine.length === refs.length;
    const contested = refs.some(r => own[r] && own[r] !== id);
    const f = b.properties[refs[0]];
    // Віддача набору: оренда з трьома будинками відносно повної вартості забудови.
    const yieldK = f.rents[4] / (f.price + 3 * f.houseCost);
    const k = full ? 2 + 1.1 * yieldK : mine.length === refs.length - 1 ? (contested ? 1.05 : 1.35) : contested ? 0.9 : 1.05;
    for (const r of mine) sum += b.properties[r].price * k - (v.assets[r].mortgaged ? assetMortgage(b, r) * 1.1 : 0);
  }
  const count = (o: Record<string, unknown>) => Object.keys(o).filter(r => own[r] === id);
  const t = count(b.transports), u = count(b.utilities);
  for (const r of t) sum += b.transports[r].price * [0, 0.9, 1.1, 1.35, 1.7][t.length] - (v.assets[r].mortgaged ? assetMortgage(b, r) * 1.1 : 0);
  for (const r of u) sum += b.utilities[r].price * (u.length === 2 ? 1.25 : 0.95) - (v.assets[r].mortgaged ? assetMortgage(b, r) * 1.1 : 0);
  return sum;
}

/** Цінність окремого об'єкта для гравця: приріст портфеля. */
export function marginal(v: GameView, b: BoardConfig, ref: string, id: PlayerId): number {
  const own = ownersOf(v);
  return portfolio(v, b, { ...own, [ref]: id }, id) - portfolio(v, b, { ...own, [ref]: null }, id);
}

const P2D6 = [0, 0, 1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1].map(x => x / 36);
export interface Risk { expected: number; worst: number }
/** Загроза наступного кидка: очікувана та найбільша оренда на досяжних клітинках. */
export function rollRisk(v: GameView, b: BoardConfig, id: PlayerId): Risk {
  const p = v.players.find(x => x.id === id)!;
  let expected = 0, worst = 0;
  for (let d = 2; d <= 12; d++) {
    const cell = b.cells[(p.pos + d) % b.size], ref = cellRef(cell);
    let due = 0;
    if (ref && v.assets[ref].owner && v.assets[ref].owner !== id) due = rentOf(v, b, ref, d);
    else if (cell.type === 'tax') due = b.taxes[cell.tax];
    expected += due * P2D6[d];
    if (P2D6[d] > 0.05) worst = Math.max(worst, due);
  }
  return { expected, worst };
}
/** Найбільша оренда на всьому полі — для довгострокового резерву. */
export function boardRisk(v: GameView, b: BoardConfig, id: PlayerId): Risk {
  let worst = 0, total = 0;
  for (const ref of Object.keys(v.assets)) {
    const o = v.assets[ref].owner;
    if (!o || o === id) continue;
    const r = rentOf(v, b, ref, 7);
    worst = Math.max(worst, r); total += r;
  }
  return { expected: (total / b.size) * (b.size / 7), worst };
}
/** Очікуваний дохід гравця з одного кола одного суперника. */
export function income(v: GameView, b: BoardConfig, id: PlayerId): number {
  return ownedBy(v, id).reduce((s, r) => s + rentOf(v, b, r, 7), 0) / 7;
}
export const faceValue = (b: BoardConfig, refs: string[]): number => refs.reduce((s, r) => s + assetPrice(b, r), 0);
export const kindOf = (ref: string) => LOCATIONS[ref].kind;
