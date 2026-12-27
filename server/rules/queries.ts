/** Чисті запити до публічного стану: їх спільно використовують рушій, боти та інтерфейс. */
import type { BoardConfig, GameView, PlayerId, TradeSide } from '@shared/types';
import { LOCATIONS, assetMortgage, groupOf, unmortgageCost } from '@shared/config';
import { HOTEL_LEVEL, MAX_TRADES_PER_TURN } from '@shared/constants';

type V = GameView;
export const groupRefs = (b: BoardConfig, ref: string): string[] =>
  (groupOf(ref)?.members ?? []).filter(m => b.properties[m]);
export const ownedBy = (v: V, id: PlayerId): string[] => Object.keys(v.assets).filter(r => v.assets[r].owner === id);
export const ownsGroup = (v: V, b: BoardConfig, ref: string, id: PlayerId): boolean => {
  const g = groupRefs(b, ref);
  return g.length > 0 && g.every(r => v.assets[r].owner === id);
};
export const groupHasBuildings = (v: V, b: BoardConfig, ref: string): boolean => groupRefs(b, ref).some(r => v.assets[r].level > 0);
export const countKind = (v: V, id: PlayerId, kind: 'transport' | 'utility'): number =>
  ownedBy(v, id).filter(r => LOCATIONS[r].kind === kind).length;

/** Поточна оренда. diceSum потрібна лише інфраструктурі. */
export function rentOf(v: V, b: BoardConfig, ref: string, diceSum: number): number {
  const a = v.assets[ref];
  if (!a.owner || a.mortgaged) return 0;
  const kind = LOCATIONS[ref].kind;
  if (kind === 'transport') return b.transportRent[countKind(v, a.owner, 'transport') - 1];
  if (kind === 'utility') return diceSum * b.utilityMultiplier[countKind(v, a.owner, 'utility') - 1];
  const r = b.properties[ref].rents;
  if (a.level > 0) return r[a.level + 1];
  return ownsGroup(v, b, ref, a.owner) ? r[1] : r[0];
}

/** Хто має прийняти рішення зараз. */
export function actorOf(v: V): PlayerId | null {
  if (v.phase === 'over') return null;
  if (v.trade) return v.trade.to;
  if (v.phase === 'order') return v.orderPending[0];
  if (v.phase === 'auction') return v.auction!.turn;
  if (v.phase === 'debt') return v.debts[0].debtor;
  return v.current;
}

/** Чи може гравець зараз керувати майном: у свій хід або коли треба погасити борг. */
export function canManage(v: V, id: PlayerId): boolean {
  if (v.trade || actorOf(v) !== id) return false;
  return v.phase === 'preRoll' || v.phase === 'postRoll' || v.phase === 'buy' || v.phase === 'debt';
}

type Check = { ok: true } | { ok: false; code: string; why: string };
const no = (code: string, why: string): Check => ({ ok: false, code, why });
const OK: Check = { ok: true };

export function checkBuild(v: V, b: BoardConfig, id: PlayerId, ref: string): Check {
  const f = b.properties[ref];
  if (!f) return no('not_buildable', 'Тут не можна будувати');
  if (!canManage(v, id) || v.phase === 'debt') return no('not_now', 'Будувати можна лише у свій хід');
  if (!ownsGroup(v, b, ref, id)) return no('no_group', 'Потрібен повний кольоровий набір');
  const g = groupRefs(b, ref).map(r => v.assets[r]);
  if (g.some(a => a.mortgaged)) return no('group_mortgaged', 'У наборі є заставлена ділянка');
  const lvl = v.assets[ref].level;
  if (lvl >= HOTEL_LEVEL) return no('max_level', 'Тут уже стоїть готель');
  if (lvl > Math.min(...g.map(a => a.level))) return no('uneven', 'Будуйте рівномірно: спершу на інших ділянках набору');
  if (lvl < 4 && v.bank.houses < 1) return no('no_houses', 'У банку закінчилися будинки');
  if (lvl === 4 && v.bank.hotels < 1) return no('no_hotels', 'У банку закінчилися готелі');
  if (v.players.find(p => p.id === id)!.cash < f.houseCost) return no('no_cash', 'Недостатньо коштів');
  return OK;
}
export function checkSell(v: V, b: BoardConfig, id: PlayerId, ref: string): Check {
  const a = v.assets[ref];
  if (!a || a.owner !== id) return no('not_owner', 'Це не ваша власність');
  if (!canManage(v, id)) return no('not_now', 'Зараз це недоступно');
  if (a.level === 0) return no('no_buildings', 'Тут немає будівель');
  if (a.level < Math.max(...groupRefs(b, ref).map(r => v.assets[r].level))) return no('uneven', 'Продавайте рівномірно: спершу на інших ділянках набору');
  if (a.level === HOTEL_LEVEL && v.bank.houses < 4) return no('no_houses', 'У банку бракує чотирьох будинків для розбирання готелю. Можна продати всі будівлі набору разом');
  return OK;
}
export function checkSellGroup(v: V, b: BoardConfig, id: PlayerId, ref: string): Check {
  if (v.assets[ref]?.owner !== id) return no('not_owner', 'Це не ваша власність');
  if (!canManage(v, id)) return no('not_now', 'Зараз це недоступно');
  return groupHasBuildings(v, b, ref) ? OK : no('no_buildings', 'У наборі немає будівель');
}
export function checkMortgage(v: V, b: BoardConfig, id: PlayerId, ref: string): Check {
  const a = v.assets[ref];
  if (!a || a.owner !== id) return no('not_owner', 'Це не ваша власність');
  if (!canManage(v, id)) return no('not_now', 'Зараз це недоступно');
  if (a.mortgaged) return no('already', 'Уже заставлено');
  if (groupHasBuildings(v, b, ref)) return no('has_buildings', 'Спершу продайте всі будівлі набору');
  return OK;
}
export function checkUnmortgage(v: V, b: BoardConfig, id: PlayerId, ref: string): Check {
  const a = v.assets[ref];
  if (!a || a.owner !== id) return no('not_owner', 'Це не ваша власність');
  if (!canManage(v, id) || v.phase === 'debt') return no('not_now', 'Зараз це недоступно');
  if (!a.mortgaged) return no('not_mortgaged', 'Власність не заставлена');
  if (v.players.find(p => p.id === id)!.cash < unmortgageCost(b, ref)) return no('no_cash', 'Недостатньо коштів');
  return OK;
}

/** Скільки готівки гравець може зібрати: каса + продаж будівель + застави. */
export function liquidationValue(v: V, b: BoardConfig, id: PlayerId): number {
  let sum = v.players.find(p => p.id === id)!.cash;
  for (const ref of ownedBy(v, id)) {
    const a = v.assets[ref];
    if (a.level) sum += a.level * sellPrice(b, ref);
    if (!a.mortgaged) sum += assetMortgage(b, ref);
  }
  return sum;
}
export const sellPrice = (b: BoardConfig, ref: string): number => Math.floor((b.properties[ref].houseCost * b.buildingSellPercent) / 100);
export const canDeclareBankruptcy = (v: V, b: BoardConfig, id: PlayerId): boolean =>
  !v.trade && v.phase === 'debt' && v.debts[0].debtor === id && liquidationValue(v, b, id) < v.debts[0].amount;

/** Перевірка однієї сторони угоди: гроші, майно, картки. */
export function checkSide(v: V, b: BoardConfig, id: PlayerId, side: TradeSide): Check {
  const p = v.players.find(x => x.id === id);
  if (!p || p.bankrupt) return no('no_player', 'Гравець недоступний');
  if (!Number.isSafeInteger(side.cash) || side.cash < 0 || side.cash > p.cash) return no('no_cash', `${p.name}: недостатньо коштів для угоди`);
  if (!Number.isSafeInteger(side.jailCards) || side.jailCards < 0 || side.jailCards > p.jailCards.length) return no('no_card', `${p.name}: немає такої кількості карток`);
  if (new Set(side.assets).size !== side.assets.length) return no('dup_asset', 'Об\'єкт указано двічі');
  for (const ref of side.assets) {
    if (v.assets[ref]?.owner !== id) return no('not_owner', `${p.name} не володіє цим об'єктом`);
    if (groupHasBuildings(v, b, ref)) return no('has_buildings', `Спершу треба продати будівлі набору: ${LOCATIONS[ref].name}`);
  }
  return OK;
}
export const sideEmpty = (s: TradeSide): boolean => !s.cash && !s.assets.length && !s.jailCards;
export function checkTrade(v: V, b: BoardConfig, from: PlayerId, to: PlayerId, give: TradeSide, get: TradeSide): Check {
  if (from === to) return no('self', 'Не можна торгувати із собою');
  if (sideEmpty(give) || sideEmpty(get)) return no('empty', 'Обидві сторони мають щось запропонувати');
  const a = checkSide(v, b, from, give);
  return a.ok ? checkSide(v, b, to, get) : a;
}
export const canOfferTrade = (v: V, id: PlayerId): boolean => canManage(v, id) && v.tradesThisTurn < MAX_TRADES_PER_TURN;

export interface Legal {
  rollOrder: boolean; roll: boolean; payJail: boolean; useJailCard: boolean; buy: boolean; decline: boolean;
  bid: boolean; minBid: number; pass: boolean; build: string[]; sell: string[]; sellGroup: string[]; mortgage: string[]; unmortgage: string[];
  trade: boolean; answerTrade: boolean; bankrupt: boolean; endTurn: boolean;
}
/** Повний перелік доступних дій — основа контекстних кнопок і рішень ботів. */
export function legalActions(v: V, b: BoardConfig, id: PlayerId): Legal {
  const me = v.players.find(p => p.id === id);
  const act = !!me && !me.bankrupt && actorOf(v) === id;
  const own = act && !v.trade;
  const mine = own && canManage(v, id) ? ownedBy(v, id) : [];
  const minBid = v.auction ? Math.max(v.auction.bid + b.auctionMinStep, b.auctionMinStep) : 0;
  const pick = (f: typeof checkBuild) => mine.filter(r => f(v, b, id, r).ok);
  return {
    rollOrder: own && v.phase === 'order',
    roll: own && v.phase === 'preRoll',
    payJail: own && v.phase === 'preRoll' && me!.inJail && me!.cash >= b.jailFine,
    useJailCard: own && v.phase === 'preRoll' && me!.inJail && me!.jailCards.length > 0,
    buy: own && v.phase === 'buy' && me!.cash >= priceOf(b, v.pendingBuy!),
    decline: own && v.phase === 'buy',
    bid: own && v.phase === 'auction' && me!.cash >= minBid, minBid,
    pass: own && v.phase === 'auction',
    build: pick(checkBuild), sell: pick(checkSell), sellGroup: pick(checkSellGroup), mortgage: pick(checkMortgage), unmortgage: pick(checkUnmortgage),
    trade: own && canOfferTrade(v, id),
    answerTrade: act && !!v.trade,
    bankrupt: own && canDeclareBankruptcy(v, b, id),
    endTurn: own && v.phase === 'postRoll',
  };
}
const priceOf = (b: BoardConfig, ref: string) => (b.properties[ref] ?? b.transports[ref] ?? b.utilities[ref]).price;
