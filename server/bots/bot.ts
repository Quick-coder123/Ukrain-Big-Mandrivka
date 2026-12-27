import type { BotProfile, BotStyle, BoardConfig, Difficulty, GameAction, GameView, PlayerId, Rng, TradeSide } from '@shared/types';
import { assetMortgage, assetPrice, groupOf, unmortgageCost } from '@shared/config';
import { boardOf } from '@server/game-engine/engine';
import { type Legal, checkTrade, groupHasBuildings, groupRefs, legalActions, ownedBy, ownsGroup, sellPrice } from '@server/rules/queries';
import { boardRisk, faceValue, income, marginal, ownersOf, portfolio, rollRisk } from './valuation';

/** Характер стилю. Однакова складність + різні стилі = різні стратегії. */
interface Style { reserve: number; buy: number; auction: number; build: number; trade: number; margin: number }
const STYLES: Record<BotStyle, Style> = {
  aggressive: { reserve: 0.35, buy: 1.35, auction: 1.12, build: 1.0, trade: 0.5, margin: 0.05 },
  cautious: { reserve: 1.1, buy: 1.05, auction: 0.95, build: 0.9, trade: 0.45, margin: 0.1 },
  trader: { reserve: 0.8, buy: 1.1, auction: 1.0, build: 0.9, trade: 1.0, margin: 0.02 },
  builder: { reserve: 0.55, buy: 1.1, auction: 1.0, build: 1.5, trade: 0.6, margin: 0.06 },
};
interface Skill { risk: boolean; threat: number; /** Ймовірність шукати угоду наприкінці ходу. */ trades: number; jail: boolean; noise: number; block: boolean }
export const SKILL: Record<Difficulty, Skill> = {
  easy: { risk: false, threat: 0, trades: 0.15, jail: false, noise: 0.35, block: false },
  normal: { risk: false, threat: 0.25, trades: 0.25, jail: false, noise: 0.25, block: false },
  hard: { risk: true, threat: 0.5, trades: 1, jail: true, noise: 0.04, block: false },
  expert: { risk: true, threat: 0.65, trades: 1, jail: true, noise: 0, block: true },
};
const r50 = (n: number) => Math.round(n / 50) * 50;

interface Mind { v: GameView; b: BoardConfig; id: PlayerId; l: Legal; st: Style; sk: Skill; p: BotProfile; cash: number; rng: Rng; rnd: () => number }

/**
 * Рішення бота. Приймає лише GameView — тип, у якому немає колод, черги кроків і майбутніх кидків.
 * rng — власний генератор бота для «характеру», не пов'язаний із кубиками партії.
 */
export function decide(v: GameView, id: PlayerId, profile: BotProfile, rng: Rng): GameAction {
  const b = boardOf(v), l = legalActions(v, b, id);
  const m: Mind = {
    v, b, id, l, st: STYLES[profile.style], sk: SKILL[profile.difficulty], p: profile,
    cash: v.players.find(p => p.id === id)!.cash, rng, rnd: () => rng.int(10000) / 10000,
  };
  if (l.answerTrade) return answerTrade(m);
  if (l.rollOrder) return { type: 'rollOrder' };
  if (v.phase === 'auction') return auctionMove(m);
  if (v.phase === 'debt') return raiseFunds(m);
  if (v.phase === 'buy') return purchase(m);
  return manage(m) ?? (l.endTurn ? { type: 'endTurn' } : jailOrRoll(m));
}

/** Вагові коефіцієнти резерву; підібрані дуелями рівнів (tools/duel.ts). */
export const TUNE = { base: 100, expected: 1, worst: 0.15, far: 0.05, buy: 0.1, normal: 1500, easy: 1800 };
/** Недоторканний запас готівки. */
function reserve(m: Mind): number {
  if (m.p.difficulty === 'easy') return TUNE.easy;
  if (!m.sk.risk) return Math.round(TUNE.normal * m.st.reserve);
  const near = rollRisk(m.v, m.b, m.id), far = boardRisk(m.v, m.b, m.id);
  return Math.round((TUNE.base + near.expected * TUNE.expected + near.worst * TUNE.worst + far.worst * TUNE.far) * (0.5 + m.st.reserve * 0.5));
}
function worthTo(m: Mind, ref: string): number {
  if (m.p.difficulty === 'easy') return assetPrice(m.b, ref);
  let val = marginal(m.v, m.b, ref, m.id);
  if (m.sk.block) {
    // Експерт цінує й те, що не дає супернику завершити набір.
    const rivals = m.v.players.filter(p => !p.bankrupt && p.id !== m.id).map(p => marginal(m.v, m.b, ref, p.id));
    val = Math.max(val, 0.55 * Math.max(0, ...rivals));
  }
  return val * (1 + (m.rnd() - 0.5) * m.sk.noise);
}

function purchase(m: Mind): GameAction {
  const ref = m.v.pendingBuy!, price = assetPrice(m.b, ref);
  if (m.p.difficulty === 'easy') return m.l.buy && m.cash - price > 1000 && m.rnd() < 0.8 ? { type: 'buy' } : { type: 'decline' };
  const val = worthTo(m, ref) * m.st.buy;
  const left = m.cash - price, r = reserve(m) * TUNE.buy;
  const wanted = val >= price * 0.8 && (left >= r || val > price * 1.7);
  if (m.l.buy) return { type: wanted ? 'buy' : 'decline' };
  // Бракує готівки на завершення набору — заставляємо другорядне.
  if (wanted && m.sk.risk && val > price * 1.7) {
    const spare = mortgageOrder(m).filter(x => !ownsGroup(m.v, m.b, x, m.id));
    if (m.cash + spare.reduce((s, x) => s + assetMortgage(m.b, x), 0) >= price && spare[0]) return { type: 'mortgage', asset: spare[0] };
  }
  return { type: 'decline' };
}

function auctionMove(m: Mind): GameAction {
  const a = m.v.auction!;
  if (!m.l.bid) return { type: 'pass' };
  // «Настрій» ставки сталий у межах торгів, щоб бот не змінював оцінку щокола.
  const price = assetPrice(m.b, a.asset);
  let cap = m.p.difficulty === 'easy' ? price * 0.75 : worthNoNoise(m, a.asset) * m.st.auction;
  cap = Math.min(cap, m.cash - (m.p.difficulty === 'easy' ? 200 : reserve(m) * 0.5));
  if (m.l.minBid > cap) return { type: 'pass' };
  const jump = a.bid < cap * 0.4 ? cap * 0.12 : a.bid < cap * 0.75 ? cap * 0.06 : 0;
  return { type: 'bid', amount: Math.max(m.l.minBid, Math.min(r50(a.bid + jump), Math.floor(cap))) };
}
const worthNoNoise = (m: Mind, ref: string) => worthTo({ ...m, sk: { ...m.sk, noise: 0 } }, ref);

/** Порядок застав: від найменш корисного. */
function mortgageOrder(m: Mind): string[] {
  const { v, b, id } = m;
  const score = (r: string) => {
    const f = b.properties[r];
    if (ownsGroup(v, b, r, id)) return 5 + assetPrice(b, r) / 1000;
    if (!f) return 2 + assetPrice(b, r) / 4000;
    return groupRefs(b, r).filter(x => v.assets[x].owner === id).length > 1 ? 1.5 : 0.5;
  };
  return m.l.mortgage.slice().sort((x, y) => score(x) - score(y));
}
function raiseFunds(m: Mind): GameAction {
  if (m.l.bankrupt) return { type: 'declareBankruptcy' };
  const order = mortgageOrder(m);
  const cheap = order.find(r => !ownsGroup(m.v, m.b, r, m.id));
  if (cheap) return { type: 'mortgage', asset: cheap };
  // Далі — будівлі з найменшою втратою оренди на гривню.
  const f = (r: string) => {
    const lvl = m.v.assets[r].level, x = m.b.properties[r].rents;
    return (x[lvl + 1] - (lvl > 1 ? x[lvl] : x[1])) / sellPrice(m.b, r);
  };
  const sell = m.l.sell.slice().sort((x, y) => f(x) - f(y))[0];
  if (sell && !order.length) return { type: 'sellBuilding', asset: sell };
  if (order[0]) return { type: 'mortgage', asset: order[0] };
  if (sell) return { type: 'sellBuilding', asset: sell };
  if (m.l.sellGroup[0]) return { type: 'sellGroup', asset: m.l.sellGroup[0] };
  return { type: 'declareBankruptcy' };
}

function manage(m: Mind): GameAction | null {
  const { l, v, b, id, st } = m;
  const easy = m.p.difficulty === 'easy', keep = reserve(m);
  // Експерт перед останнім кидком спирається на ризик; решта просто тримає резерв.
  if (l.build.length && !(easy && m.rnd() < 0.6)) {
    const gain = (r: string) => {
      const f = b.properties[r], lvl = v.assets[r].level;
      return (f.rents[lvl + 2] - (lvl ? f.rents[lvl + 1] : f.rents[1])) / f.houseCost;
    };
    const best = l.build.slice().sort((x, y) => gain(y) - gain(x))[0];
    const left = m.cash - b.properties[best].houseCost;
    // Готель повертає в банк 4 будинки — експерт притримує дефіцит, якщо банк майже порожній.
    const starve = m.sk.block && v.assets[best].level === 4 && v.bank.houses < 6 && gain(best) < 1;
    if (!starve && left >= keep / st.build) return { type: 'build', asset: best };
  }
  // Експерт фінансує забудову до трьох будинків заставою розрізнених ділянок: там оренда зростає найстрімкіше.
  if (m.sk.block && v.bank.houses > 0) {
    const site = ownedBy(v, id).find(r => b.properties[r] && v.assets[r].level < 3 && ownsGroup(v, b, r, id) && groupRefs(b, r).every(x => !v.assets[x].mortgaged));
    const spare = site && mortgageOrder(m).find(r => b.properties[r] ? !ownsGroup(v, b, r, id) : !!b.utilities[r]);
    if (spare && m.cash < b.properties[site].houseCost + keep) return { type: 'mortgage', asset: spare };
  }
  // Повний набір без будівель через заставу — викупити насамперед.
  const un = l.unmortgage.slice().sort((x, y) => Number(ownsGroup(v, b, y, id)) - Number(ownsGroup(v, b, x, id)) || assetPrice(b, y) - assetPrice(b, x))[0];
  if (un && m.cash - unmortgageCost(b, un) >= keep * (ownsGroup(v, b, un, id) ? 0.8 : 1.6) + 300) return { type: 'unmortgage', asset: un };
  if (l.trade && v.tradesThisTurn < 1 && v.phase === 'postRoll' && m.rnd() < st.trade * m.sk.trades) return proposeTrade(m);
  return null;
}

function jailOrRoll(m: Mind): GameAction {
  const me = m.v.players.find(p => p.id === m.id)!;
  if (me.inJail) {
    const free = Object.values(m.v.assets).filter(a => !a.owner).length;
    // На початку треба купувати; у розвиненій грі в'язниця захищає від оренди.
    const danger = m.sk.jail && free < 4 && rollRisk(m.v, m.b, m.id).expected > income(m.v, m.b, m.id) * 0.5 + 250;
    if (!danger) {
      if (m.l.useJailCard) return { type: 'useJailCard' };
      if (m.l.payJail && m.cash > 500 + (m.sk.jail ? 700 : 1500) && (m.p.difficulty !== 'easy' || m.rnd() < 0.4)) return { type: 'payJail' };
    }
  }
  return { type: 'roll' };
}

/* ---------- Торгівля ---------- */

/** Виграш гравця від обміну: стратегічна цінність майна + гроші + картки. */
function gainFor(m: Mind, who: PlayerId, other: PlayerId, gets: TradeSide, gives: TradeSide): number {
  const own = ownersOf(m.v), after = { ...own };
  gets.assets.forEach(r => { after[r] = who; });
  gives.assets.forEach(r => { after[r] = other; });
  return portfolio(m.v, m.b, after, who) - portfolio(m.v, m.b, own, who) + gets.cash - gives.cash + 400 * (gets.jailCards - gives.jailCards);
}
/**
 * Що менше гравців, то більше виграш партнера шкодить нам: удвох це гра з нульовою сумою.
 * Після 30-го кола обережність слабшає, щоб партія не застигала без повних наборів.
 */
const rivalry = (alive: number, round: number): number =>
  (alive === 2 ? 1.8 : alive === 3 ? 1 : 0.6) * Math.max(0.35, 1 - Math.max(0, round - 30) * 0.02);
function answerTrade(m: Mind): GameAction {
  const t = m.v.trade!; // give — від ініціатора мені, get — від мене ініціаторові
  if (m.p.difficulty === 'easy') {
    const d = faceValue(m.b, t.give.assets) + t.give.cash + 400 * t.give.jailCards - faceValue(m.b, t.get.assets) - t.get.cash - 400 * t.get.jailCards;
    return { type: d >= 0 ? 'acceptTrade' : 'declineTrade' };
  }
  const mine = gainFor(m, m.id, t.from, t.give, t.get);
  const theirs = gainFor(m, t.from, m.id, t.get, t.give);
  const alive = m.v.players.filter(p => !p.bankrupt).length;
  const threat = Math.max(0, theirs) * m.sk.threat * rivalry(alive, m.v.round);
  const size = faceValue(m.b, t.get.assets) + t.get.cash;
  // Не лишаємося без готівки заради угоди.
  if (t.get.cash && m.cash - t.get.cash < reserve(m) * 0.5) return { type: 'declineTrade' };
  return { type: mine - threat > size * m.st.margin ? 'acceptTrade' : 'declineTrade' };
}
/** Шукає обмін, що завершує власний набір і водночас вигідний партнерові. */
function proposeTrade(m: Mind): GameAction | null {
  const { v, b, id } = m, mine = ownedBy(v, id);
  const empty = (): TradeSide => ({ cash: 0, assets: [], jailCards: 0 });
  let best: { score: number; to: PlayerId; give: TradeSide; get: TradeSide } | null = null;
  const seen = new Set<string>();
  for (const r of mine) {
    const g = groupOf(r)?.id;
    if (!g || seen.has(g)) continue;
    seen.add(g);
    const missing = groupRefs(b, r).filter(x => v.assets[x].owner !== id);
    if (!missing.length || missing.length > 1) continue;
    const want = missing[0], to = v.assets[want].owner;
    if (!to || groupHasBuildings(v, b, want)) continue;
    const refused = v.tradeRefusals[`${id}>${to}`];
    if (refused !== undefined && v.turn - refused < v.players.length * 4) continue;
    const partner = v.players.find(p => p.id === to)!;
    const get: TradeSide = { ...empty(), assets: [want] };
    const chips = [null, ...mine.filter(x => !groupRefs(b, r).includes(x) && !ownsGroup(v, b, x, id) && !groupHasBuildings(v, b, x))];
    for (const chip of chips) {
      const give: TradeSide = { ...empty(), assets: chip ? [chip] : [] };
      const deficit = -gainFor(m, to, id, give, get);
      const alive = v.players.filter(p => !p.bankrupt).length;
      const premium = assetPrice(b, want) * 0.2 + Math.max(0, gainFor(m, id, to, get, give)) * 0.65 * rivalry(alive, m.v.round);
      const cash = Math.ceil((deficit + premium) / 50) * 50;
      if (cash >= 0) give.cash = cash; else { get.cash = 0; if (!chip) continue; }
      if (m.cash - give.cash < reserve(m) * 0.4) continue;
      const score = gainFor(m, id, to, get, give) - Math.max(0, gainFor(m, to, id, give, get)) * 0.5 * rivalry(alive, m.v.round);
      if (score > assetPrice(b, want) * m.st.margin && (!best || score > best.score) && !partner.bankrupt && checkTrade(v, b, id, to, give, get).ok) {
        best = { score, to, give, get: { ...get } };
      }
    }
  }
  return best && { type: 'offerTrade', to: best.to, give: best.give, get: best.get };
}

/** Безпечна дія за замовчуванням, коли в людини скінчився час на хід. */
export function autoAction(v: GameView, id: PlayerId, rng: Rng): GameAction {
  const l = legalActions(v, boardOf(v), id);
  if (l.answerTrade) return { type: 'declineTrade' };
  if (l.decline) return { type: 'decline' };
  if (l.pass) return { type: 'pass' };
  if (l.endTurn) return { type: 'endTurn' };
  if (l.rollOrder) return { type: 'rollOrder' };
  if (v.phase === 'debt') return decide(v, id, { difficulty: 'normal', style: 'cautious' }, rng);
  return { type: 'roll' };
}
