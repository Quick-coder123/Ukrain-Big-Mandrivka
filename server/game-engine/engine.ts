import type { BoardConfig, GameAction, GameOptions, GameState, GameView, PlayerId, PlayerSetup, Rng } from '@shared/types';
import { BOARDS, CARD_LIST, assetPrice } from '@shared/config';
import { type Ctx, alive, clockwiseAfter, emit, ensure, playerOf } from './context';
import { shuffle } from './rng';
import { transfer } from '@server/economy/bank';
import { worthOf } from '@server/economy/worth';
import { moveBy, sendToJail } from '@server/rules/movement';
import { applyEffect, returnJailCard } from '@server/rules/cards';
import { actorOf, canDeclareBankruptcy } from '@server/rules/queries';
import * as property from '@server/rules/property';
import { bankrupt } from '@server/rules/bankruptcy';
import * as auction from '@server/auction/auction';
import * as trading from '@server/trading/trading';

export { RuleError } from './context';

export function createGame(options: GameOptions, setups: PlayerSetup[], rng: Rng): GameState {
  const b = BOARDS[options.boardId];
  ensure(b, 'bad_board', 'Невідоме поле');
  ensure(setups.length >= 2 && setups.length <= 8, 'bad_players', 'Потрібно від 2 до 8 гравців');
  ensure(new Set(setups.map(p => p.token)).size === setups.length, 'bad_tokens', 'Фішки мають бути різними');
  ensure(Number.isSafeInteger(options.startingCash) && options.startingCash >= 1000 && options.startingCash <= 100000, 'bad_cash', 'Некоректний стартовий капітал');
  const players = setups.map((p, i) => ({
    id: p.id ?? `p${i}`, name: p.name, token: p.token, color: p.color, bot: p.bot,
    cash: 0, pos: 0, inJail: false, jailTries: 0, jailCards: [], bankrupt: false,
  }));
  const deck = (d: 'chance' | 'chest') => shuffle(CARD_LIST.filter(x => x.deck === d).map(x => x.id), rng);
  const refs = [...Object.keys(b.properties), ...Object.keys(b.transports), ...Object.keys(b.utilities)];
  const s: GameState = {
    options: { ...options }, version: 0, phase: 'order', players, current: players[0].id, turn: 0, round: 0, first: players[0].id,
    orderPending: players.map(p => p.id), orderRolls: {}, dice: null, doubles: 0, extraRoll: false, rolled: false, pendingBuy: null,
    assets: Object.fromEntries(refs.map(r => [r, { owner: null, level: 0, mortgaged: false }])),
    bank: { ...b.bank }, auction: null, auctionQueue: [], debts: [], trade: null, tradesThisTurn: 0, tradeRefusals: {},
    eliminated: [], ranking: null, winner: null, endReason: null, history: [], deckCounts: { chance: 16, chest: 16 },
    steps: [], decks: { chance: deck('chance'), chest: deck('chest') }, ledger: [], events: [],
  };
  const c: Ctx = { s, b, rng };
  for (const p of players) transfer(c, 'bank', p.id, options.startingCash, 'initial');
  return s;
}

/**
 * Застосовує дію. Змінює переданий стан; якщо кинуто RuleError, хост має відкинути робочу копію.
 * Випадковість надходить лише з rng хоста, тож клієнт не може на неї вплинути.
 */
export function applyAction(s: GameState, by: PlayerId, action: GameAction, rng: Rng): void {
  const c: Ctx = { s, b: BOARDS[s.options.boardId], rng };
  ensure(s.phase !== 'over', 'over', 'Партію завершено');
  ensure(!playerOf(s, by).bankrupt, 'bankrupt', 'Ви вибули з гри');
  if (action.type === 'cancelTrade') trading.cancelTrade(c, by);
  else {
    ensure(actorOf(s) === by, 'not_your_turn', 'Зараз хід іншого гравця');
    if (s.trade) ensure(['acceptTrade', 'declineTrade', 'counterTrade'].includes(action.type), 'trade_pending', 'Спершу дайте відповідь на угоду');
    dispatch(c, by, action);
  }
  advance(c);
  s.version++;
}

const need = (c: Ctx, ...phases: GameState['phase'][]) =>
  ensure(phases.includes(c.s.phase), 'wrong_phase', 'Зараз ця дія недоступна');

function dispatch(c: Ctx, by: PlayerId, a: GameAction): void {
  const { s, b } = c, p = playerOf(s, by);
  switch (a.type) {
    case 'rollOrder': need(c, 'order'); return rollOrder(c, by);
    case 'roll': need(c, 'preRoll'); return roll(c, by);
    case 'payJail':
      need(c, 'preRoll');
      ensure(p.inJail, 'not_in_jail', 'Ви не у в\'язниці');
      transfer(c, by, 'bank', b.jailFine, 'jailFine');
      p.inJail = false; p.jailTries = 0;
      return emit(c, { type: 'freed', player: by, how: 'fine' });
    case 'useJailCard':
      need(c, 'preRoll');
      ensure(p.inJail, 'not_in_jail', 'Ви не у в\'язниці');
      ensure(p.jailCards.length, 'no_card', 'Немає картки «Квиток на волю»');
      returnJailCard(c, p.jailCards.shift()!);
      p.inJail = false; p.jailTries = 0;
      return emit(c, { type: 'freed', player: by, how: 'card' });
    case 'buy': {
      need(c, 'buy');
      const ref = s.pendingBuy!, price = assetPrice(b, ref);
      transfer(c, by, 'bank', price, 'purchase', ref);
      s.assets[ref].owner = by;
      s.pendingBuy = null;
      return emit(c, { type: 'bought', player: by, asset: ref, price, auction: false });
    }
    case 'decline':
      need(c, 'buy');
      emit(c, { type: 'declined', player: by, asset: s.pendingBuy! });
      s.auctionQueue.push(s.pendingBuy!);
      s.pendingBuy = null;
      return;
    case 'bid': need(c, 'auction'); return auction.bid(c, by, a.amount);
    case 'pass': need(c, 'auction'); return auction.pass(c, by);
    case 'build': return property.build(c, by, a.asset);
    case 'sellBuilding': return property.sellBuilding(c, by, a.asset);
    case 'sellGroup': return property.sellGroup(c, by, a.asset);
    case 'mortgage': return property.mortgage(c, by, a.asset);
    case 'unmortgage': return property.unmortgage(c, by, a.asset);
    case 'offerTrade': return trading.offerTrade(c, by, a.to, a.give, a.get);
    case 'acceptTrade': return trading.acceptTrade(c, by);
    case 'declineTrade': return trading.declineTrade(c, by);
    case 'counterTrade': return trading.counterTrade(c, by, a.give, a.get);
    case 'cancelTrade': return;
    case 'declareBankruptcy':
      need(c, 'debt');
      ensure(canDeclareBankruptcy(s, b, by), 'solvent', 'Борг ще можна погасити: продайте будівлі або заставте власність');
      return bankrupt(c, by, s.debts[0].creditor);
    case 'endTurn': need(c, 'postRoll'); return nextTurn(c);
    default: ensure(false, 'bad_action', 'Невідома дія');
  }
}

const throwDice = (rng: Rng): [number, number] => [1 + rng.int(6), 1 + rng.int(6)];

function rollOrder(c: Ctx, by: PlayerId): void {
  const { s } = c, dice = throwDice(c.rng);
  s.dice = dice;
  s.orderRolls[by] = dice[0] + dice[1];
  s.orderPending.shift();
  emit(c, { type: 'orderRoll', player: by, dice });
  if (s.orderPending.length) return;
  const best = Math.max(...Object.values(s.orderRolls));
  const top = s.players.filter(p => s.orderRolls[p.id] === best).map(p => p.id);
  if (top.length > 1) { s.orderPending = top; s.orderRolls = {}; return; } // нічия — перекидають лише лідери
  s.first = s.current = top[0];
  emit(c, { type: 'orderDecided', player: top[0] });
  beginTurn(c);
}

function roll(c: Ctx, by: PlayerId): void {
  const { s, b } = c, p = playerOf(s, by);
  const dice = throwDice(c.rng), double = dice[0] === dice[1], sum = dice[0] + dice[1];
  s.dice = dice;
  s.rolled = true;
  s.extraRoll = false;
  emit(c, { type: 'dice', player: by, dice, double });
  if (p.inJail) {
    if (double) {
      // Дубль звільняє, але додаткового кидка не дає.
      p.inJail = false; p.jailTries = 0;
      emit(c, { type: 'freed', player: by, how: 'double' });
      return moveBy(c, p, sum);
    }
    p.jailTries++;
    emit(c, { type: 'jailMiss', player: by, tries: p.jailTries });
    if (p.jailTries >= b.jailMaxTries) {
      p.inJail = false; p.jailTries = 0;
      s.debts.push({ debtor: by, creditor: 'bank', amount: b.jailFine, kind: 'jailFine' });
      s.steps.push({ type: 'move', steps: sum });
      emit(c, { type: 'freed', player: by, how: 'forced' });
    }
    return;
  }
  if (double && ++s.doubles === 3) return sendToJail(c, p, 'doubles');
  s.extraRoll = double;
  moveBy(c, p, sum);
}

/** Доводить автоматичні кроки до точки, де потрібне рішення гравця. */
function advance(c: Ctx): void {
  const { s } = c;
  for (;;) {
    if (s.phase === 'over') return;
    if (alive(s).length === 1) return finish(c, 'lastStanding');
    if (s.trade || s.phase === 'order') return;
    const d = s.debts[0];
    if (d) {
      if (playerOf(s, d.debtor).cash >= d.amount) {
        s.debts.shift();
        transfer(c, d.debtor, d.creditor, d.amount, d.kind, d.ref);
        continue;
      }
      if (s.phase !== 'debt') emit(c, { type: 'debt', player: d.debtor, creditor: d.creditor, amount: d.amount });
      s.phase = 'debt';
      return;
    }
    if (s.auction) { s.phase = 'auction'; return; }
    if (s.auctionQueue.length) { auction.startAuction(c, s.auctionQueue.shift()!); continue; }
    const step = s.steps.shift();
    if (step) {
      const p = playerOf(s, s.current);
      if (step.type === 'move') moveBy(c, p, step.steps); else applyEffect(c, p, step.effect, step.card);
      continue;
    }
    if (s.pendingBuy) { s.phase = 'buy'; return; }
    if (playerOf(s, s.current).bankrupt) { nextTurn(c); continue; }
    if (s.extraRoll) { s.phase = 'preRoll'; return; }
    s.phase = s.rolled ? 'postRoll' : 'preRoll';
    return;
  }
}

function nextTurn(c: Ctx): void {
  const { s } = c, prev = s.players.findIndex(p => p.id === s.current);
  const next = clockwiseAfter(s, s.current)[0];
  // Коло завершено, коли хід перетнув місце першого гравця.
  const first = s.players.findIndex(p => p.id === s.first), n = s.players.length;
  const dist = (i: number) => (i - first + n) % n;
  if (dist(s.players.indexOf(next)) <= dist(prev)) s.round++;
  s.current = next.id;
  beginTurn(c);
}
function beginTurn(c: Ctx): void {
  const { s, b } = c;
  s.turn++;
  if (s.round === 0) s.round = 1;
  Object.assign(s, { phase: 'preRoll', doubles: 0, extraRoll: false, rolled: false, tradesThisTurn: 0, dice: null });
  s.history.push({ turn: s.turn, worth: Object.fromEntries(s.players.map(p => [p.id, p.bankrupt ? 0 : worthOf(s, b, p.id).total])) });
  emit(c, { type: 'turn', player: s.current });
}

function finish(c: Ctx, reason: 'lastStanding' | 'time'): void {
  const { s, b } = c;
  s.ranking = s.players.map(p => worthOf(s, b, p.id)).sort((x, y) =>
    Number(x.bankrupt) - Number(y.bankrupt)
    || (x.bankrupt ? s.eliminated.indexOf(y.player) - s.eliminated.indexOf(x.player) : y.total - x.total || y.cash - x.cash));
  s.winner = s.ranking[0].player;
  s.endReason = reason;
  s.phase = 'over';
  s.trade = null; s.auction = null; s.auctionQueue = []; s.debts = []; s.steps = []; s.pendingBuy = null;
  emit(c, { type: 'over', winner: s.winner, reason });
}

/** Системна дія хоста: ліміт часу вичерпано. */
export function finishByTime(s: GameState, rng: Rng): void {
  if (s.phase === 'over') return;
  finish({ s, b: BOARDS[s.options.boardId], rng }, 'time');
  s.version++;
}

/** Публічний зріз: без колод, черги кроків та повних журналів. */
export function viewOf(s: GameState): GameView {
  const { steps: _s, decks: _d, ledger: _l, events: _e, ...view } = s;
  return view;
}
export const boardOf = (v: Pick<GameView, 'options'>): BoardConfig => BOARDS[v.options.boardId];
