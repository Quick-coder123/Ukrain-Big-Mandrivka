import type { GameEvent, GameView, Party, TradeSide, TxKind } from '@shared/types';
import { CARDS, LOCATIONS, money } from '@shared/config';

export const KIND_TEXT: Record<TxKind, string> = {
  initial: 'Стартовий капітал', startBonus: 'Винагорода за Старт', purchase: 'Купівля', auction: 'Аукціон', rent: 'Оренда', tax: 'Податок', build: 'Будівництво', sellBuilding: 'Продаж будівель',
  mortgage: 'Застава', unmortgage: 'Погашення застави', jailFine: 'Штраф за вихід', card: 'Картка події', trade: 'Угода', bankruptcy: 'Банкрутство',
};
export const refName = (ref?: string): string => (!ref ? '' : LOCATIONS[ref]?.name ?? CARDS[ref]?.title ?? (ref === 'city' ? 'Міський збір' : ref === 'luxury' ? 'Податок на розкіш' : ''));
export const nameOf = (v: Pick<GameView, 'players'>, id: Party): string => (id === 'bank' ? 'Банк' : v.players.find(p => p.id === id)?.name ?? '—');
export const sideText = (s: TradeSide): string =>
  [...(s.cash ? [money(s.cash)] : []), ...s.assets.map(a => LOCATIONS[a].name), ...(s.jailCards ? [`«Квиток на волю»${s.jailCards > 1 ? ` ×${s.jailCards}` : ''}`] : [])].join(', ') || 'нічого';

/** Рядок історії. Теперішній час — щоб не вгадувати рід гравця. Порожній рядок = подію не показувати. */
export function eventText(e: GameEvent, v: Pick<GameView, 'players'>): string {
  const n = (id: Party) => nameOf(v, id), a = (r: string) => LOCATIONS[r].name;
  switch (e.type) {
    case 'orderRoll': return `${n(e.player)}: кидок за першість — ${e.dice[0] + e.dice[1]}`;
    case 'orderDecided': return `Першим ходить ${n(e.player)}`;
    case 'turn': return `Хід: ${n(e.player)}`;
    case 'dice': return `${n(e.player)}: ${e.dice[0]} + ${e.dice[1]} = ${e.dice[0] + e.dice[1]}${e.double ? ' — дубль!' : ''}`;
    case 'move': return '';
    case 'pay': {
      const what = `${KIND_TEXT[e.kind]}${e.ref && e.kind !== 'purchase' && e.kind !== 'auction' ? ` · ${refName(e.ref)}` : ''}`;
      if (['purchase', 'auction', 'build', 'sellBuilding'].includes(e.kind)) return '';
      return `${n(e.from)} → ${n(e.to)}: ${money(e.amount)} (${what})`;
    }
    case 'bought': return `${n(e.player)} купує «${a(e.asset)}» за ${money(e.price)}${e.auction ? ' на аукціоні' : ''}`;
    case 'declined': return `${n(e.player)} відмовляється від «${a(e.asset)}»`;
    case 'auctionStart': return `Аукціон: «${a(e.asset)}»`;
    case 'bid': return `${n(e.player)} ставить ${money(e.amount)}`;
    case 'pass': return `${n(e.player)} пасує`;
    case 'auctionNoSale': return `«${a(e.asset)}» лишається в банку`;
    case 'card': return `${n(e.player)} тягне картку «${CARDS[e.card].title}»`;
    case 'jailed': return `${n(e.player)} прямує до в'язниці${e.reason === 'doubles' ? ': три дублі поспіль' : ''}`;
    case 'freed': return `${n(e.player)} виходить на волю: ${{ fine: 'сплачено штраф', card: '«Квиток на волю»', double: 'дубль', forced: 'три спроби вичерпано' }[e.how]}`;
    case 'jailMiss': return `${n(e.player)}: спроба звільнитися ${e.tries} з 3 невдала`;
    case 'built': return `${n(e.player)} будує ${e.level === 5 ? 'готель' : `будинок №${e.level}`}: ${a(e.asset)}`;
    case 'sold': return `${n(e.player)} продає будівлі: ${a(e.asset)}`;
    case 'mortgaged': return `${n(e.player)} заставляє «${a(e.asset)}»`;
    case 'unmortgaged': return `${n(e.player)} викуповує із застави «${a(e.asset)}»`;
    case 'tradeOffered': return `${n(e.offer.from)} пропонує угоду: ${n(e.offer.to)} отримує ${sideText(e.offer.give)}, віддає ${sideText(e.offer.get)}`;
    case 'tradeAccepted': return `Угоду укладено: ${n(e.offer.from)} і ${n(e.offer.to)}`;
    case 'tradeDeclined': return `${n(e.offer.to)} відхиляє угоду`;
    case 'tradeCancelled': return `${n(e.offer.from)} скасовує пропозицію`;
    case 'debt': return `${n(e.player)} має погасити борг: ${money(e.amount)}`;
    case 'bankrupt': return `${n(e.player)} — банкрутство`;
    case 'parking': return `${n(e.player)} відпочиває на безкоштовній стоянці`;
    case 'over': return `Перемога: ${n(e.winner)}!`;
  }
}
