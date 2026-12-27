import type { PlayerId, TradeSide } from '@shared/types';
import { MAX_COUNTER_ROUNDS } from '@shared/constants';
import { type Ctx, RuleError, emit, ensure, playerOf } from '@server/game-engine/context';
import { transfer } from '@server/economy/bank';
import { canOfferTrade, checkTrade } from '@server/rules/queries';

const clean = (s: TradeSide): TradeSide => ({ cash: s.cash, assets: [...s.assets], jailCards: s.jailCards });
function verify(c: Ctx, from: PlayerId, to: PlayerId, give: TradeSide, get: TradeSide): void {
  const r = checkTrade(c.s, c.b, from, to, give, get);
  if (!r.ok) throw new RuleError(r.code, r.why);
}
export function offerTrade(c: Ctx, from: PlayerId, to: PlayerId, give: TradeSide, get: TradeSide): void {
  ensure(canOfferTrade(c.s, from), 'not_now', 'Зараз не можна пропонувати угоду');
  verify(c, from, to, give, get);
  c.s.tradesThisTurn++;
  c.s.trade = { from, to, give: clean(give), get: clean(get), round: 1 };
  emit(c, { type: 'tradeOffered', offer: c.s.trade });
}
export function counterTrade(c: Ctx, id: PlayerId, give: TradeSide, get: TradeSide): void {
  const t = c.s.trade;
  ensure(t && t.to === id, 'no_trade', 'Немає угоди для відповіді');
  ensure(t.round < MAX_COUNTER_ROUNDS, 'too_many', 'Забагато зустрічних пропозицій');
  verify(c, id, t.from, give, get);
  c.s.trade = { from: id, to: t.from, give: clean(give), get: clean(get), round: t.round + 1 };
  emit(c, { type: 'tradeOffered', offer: c.s.trade });
}
/** Атомарно: спершу повна повторна перевірка обох сторін, лише потім обмін. */
export function acceptTrade(c: Ctx, id: PlayerId): void {
  const t = c.s.trade;
  ensure(t && t.to === id, 'no_trade', 'Немає угоди для відповіді');
  verify(c, t.from, t.to, t.give, t.get);
  const a = playerOf(c.s, t.from), b = playerOf(c.s, t.to);
  transfer(c, a.id, b.id, t.give.cash, 'trade');
  transfer(c, b.id, a.id, t.get.cash, 'trade');
  for (const r of t.give.assets) c.s.assets[r].owner = b.id;
  for (const r of t.get.assets) c.s.assets[r].owner = a.id;
  const fromA = a.jailCards.splice(0, t.give.jailCards), fromB = b.jailCards.splice(0, t.get.jailCards);
  a.jailCards.push(...fromB);
  b.jailCards.push(...fromA);
  c.s.trade = null;
  emit(c, { type: 'tradeAccepted', offer: t });
}
export function declineTrade(c: Ctx, id: PlayerId): void {
  const t = c.s.trade;
  ensure(t && t.to === id, 'no_trade', 'Немає угоди для відповіді');
  c.s.tradeRefusals[`${t.from}>${t.to}`] = c.s.turn;
  c.s.trade = null;
  emit(c, { type: 'tradeDeclined', offer: t });
}
export function cancelTrade(c: Ctx, id: PlayerId): void {
  const t = c.s.trade;
  ensure(t && t.from === id, 'no_trade', 'Немає вашої пропозиції');
  c.s.trade = null;
  emit(c, { type: 'tradeCancelled', offer: t });
}
