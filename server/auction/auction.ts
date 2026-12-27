import type { PlayerId } from '@shared/types';
import { type Ctx, clockwiseAfter, emit, ensure, playerOf } from '@server/game-engine/context';
import { transfer } from '@server/economy/bank';

/** Ставки йдуть по колу; хто спасував — вибув. Першим ставить поточний гравець (або наступний за ним). */
export function startAuction(c: Ctx, asset: string): void {
  const rest = clockwiseAfter(c.s, c.s.current);
  const me = playerOf(c.s, c.s.current);
  const active = (me.bankrupt ? rest : [me, ...rest.filter(p => p.id !== me.id)]).map(p => p.id);
  c.s.auction = { asset, bid: 0, leader: null, active, turn: active[0] };
  emit(c, { type: 'auctionStart', asset });
}
function next(c: Ctx, after: PlayerId, order: PlayerId[]): PlayerId {
  const a = c.s.auction!;
  const i = order.indexOf(after);
  for (let k = 1; k <= order.length; k++) { const id = order[(i + k) % order.length]; if (a.active.includes(id)) return id; }
  return after;
}
export function bid(c: Ctx, id: PlayerId, amount: number): void {
  const a = c.s.auction;
  ensure(a && a.turn === id, 'not_your_turn', 'Зараз ставить інший гравець');
  ensure(Number.isSafeInteger(amount), 'bad_amount', 'Ставка має бути цілим числом');
  ensure(amount >= a.bid + c.b.auctionMinStep, 'low_bid', `Мінімальна ставка — ${a.bid + c.b.auctionMinStep} ₴`);
  ensure(playerOf(c.s, id).cash >= amount, 'no_cash', 'Недостатньо коштів');
  a.bid = amount;
  a.leader = id;
  emit(c, { type: 'bid', player: id, asset: a.asset, amount });
  a.turn = next(c, id, [...a.active]);
  settle(c);
}
export function pass(c: Ctx, id: PlayerId): void {
  const a = c.s.auction;
  ensure(a && a.turn === id, 'not_your_turn', 'Зараз ставить інший гравець');
  const order = [...a.active];
  a.active = a.active.filter(x => x !== id);
  emit(c, { type: 'pass', player: id, asset: a.asset });
  if (a.active.length) a.turn = next(c, id, order);
  settle(c);
}
function settle(c: Ctx): void {
  const a = c.s.auction!;
  if (a.active.length === 0) {
    emit(c, { type: 'auctionNoSale', asset: a.asset });
    c.s.auction = null;
  } else if (a.active.length === 1 && a.leader === a.active[0]) {
    transfer(c, a.leader, 'bank', a.bid, 'auction', a.asset);
    c.s.assets[a.asset].owner = a.leader;
    emit(c, { type: 'bought', player: a.leader, asset: a.asset, price: a.bid, auction: true });
    c.s.auction = null;
  }
}
