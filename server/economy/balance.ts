/**
 * Economy Balance — модуль аналізу економіки.
 * Грає повні партії тим самим рушієм і тими самими ботами, що й справжня гра, і збирає метрики.
 */
import type { BoardId, BotProfile, BotStyle, Difficulty, GameState, TxKind } from '@shared/types';
import { BOARDS, GROUPS } from '@shared/config';
import { PLAYER_COLORS, TOKENS } from '@shared/constants';
import { applyAction, boardOf, createGame, viewOf } from '@server/game-engine/engine';
import { seededRng } from '@server/game-engine/rng';
import { actorOf, ownedBy, ownsGroup } from '@server/rules/queries';
import { decide } from '@server/bots/bot';

export interface SimSpec {
  board: BoardId; players: number; seed: number; startingCash?: number;
  difficulty?: Difficulty; /** Стилі за місцями; один елемент — однакові гравці. */ styles: BotStyle[]; maxRounds?: number;
}
export interface SimResult {
  turns: number; rounds: number; decisions: number; minutes: number; capped: boolean;
  /** Місце переможця в черговості ходів (0 — ходив першим). */
  winnerSeat: number; winnerStyle: BotStyle; styles: BotStyle[]; bankruptcies: number; firstBankruptcyRound: number | null;
  avgCash: number; avgWorth: number; bought: number; purchaseValue: number; built: number; rentPayments: number; rentTotal: number;
  groupsCompleted: number; groupsTotal: number; firstGroupRound: number | null; mortgages: number; trades: number; auctions: number;
  flow: Partial<Record<TxKind, number>>;
}
/** Темп живої партії: секунди на хід та на кожне рішення. Лише для оцінки тривалості. */
export const PACE = { perTurn: 9, perDecision: 2.5 };

export function playGame(spec: SimSpec, onState?: (s: GameState) => void): SimResult {
  const rng = seededRng(spec.seed), mind = seededRng(spec.seed ^ 0x5bd1e995), b = BOARDS[spec.board];
  const profiles: BotProfile[] = Array.from({ length: spec.players }, (_, i) => ({ difficulty: spec.difficulty ?? 'hard', style: spec.styles[i % spec.styles.length] }));
  const s = createGame({ boardId: spec.board, startingCash: spec.startingCash ?? b.startingCash, timeLimitMin: 0 },
    profiles.map((bot, i) => ({ name: `Бот ${i + 1}`, token: TOKENS[i].id, color: PLAYER_COLORS[i], bot })), rng);
  const cap = spec.maxRounds ?? 200;
  let decisions = 0, cashSum = 0, worthSum = 0, samples = 0, lastRound = 0;
  const groups = Object.values(GROUPS).filter(g => b.properties[g.members[0]]);
  const done = new Set<string>();
  let firstGroupRound: number | null = null, firstBankruptcyRound: number | null = null;
  while (s.phase !== 'over' && s.round <= cap) {
    const id = actorOf(s)!, action = decide(viewOf(s), id, profiles[s.players.findIndex(p => p.id === id)], mind);
    applyAction(s, id, action, rng);
    decisions++;
    if (decisions > 60000) throw new Error(`Зациклення: ${JSON.stringify(spec)}`);
    if (s.eliminated.length && firstBankruptcyRound === null) firstBankruptcyRound = s.round;
    if (s.round !== lastRound) {
      lastRound = s.round;
      const live = s.players.filter(p => !p.bankrupt);
      cashSum += live.reduce((x, p) => x + p.cash, 0) / live.length;
      const w = s.history[s.history.length - 1]?.worth ?? {};
      worthSum += live.reduce((x, p) => x + (w[p.id] ?? 0), 0) / live.length;
      samples++;
      for (const g of groups) {
        const o = s.assets[g.members[0]].owner;
        if (!done.has(g.id) && o && ownsGroup(s, boardOf(s), g.members[0], o)) { done.add(g.id); firstGroupRound ??= s.round; }
      }
    }
    onState?.(s);
  }
  const flow: SimResult['flow'] = {};
  let purchaseValue = 0, bought = 0, mortgages = 0, rentPayments = 0;
  for (const t of s.ledger) {
    flow[t.kind] = (flow[t.kind] ?? 0) + t.amount;
    if (t.kind === 'purchase' || t.kind === 'auction') { purchaseValue += t.amount; bought++; }
    if (t.kind === 'mortgage') mortgages++;
    if (t.kind === 'rent') rentPayments++;
  }
  const ev = (type: string) => s.events.reduce((n, e) => n + Number(e.type === type), 0);
  const winner = s.winner ?? [...s.players].sort((x, y) => (s.history.at(-1)!.worth[y.id]) - (s.history.at(-1)!.worth[x.id]))[0].id;
  const seat = s.players.findIndex(p => p.id === winner), first = s.players.findIndex(p => p.id === s.first);
  return {
    turns: s.turn, rounds: s.round, decisions, minutes: (s.turn * PACE.perTurn + decisions * PACE.perDecision) / 60, capped: s.phase !== 'over',
    winnerSeat: (seat - first + spec.players) % spec.players, winnerStyle: profiles[seat].style, styles: profiles.map(p => p.style),
    bankruptcies: s.eliminated.length, firstBankruptcyRound, avgCash: cashSum / samples, avgWorth: worthSum / samples,
    bought: bought / spec.players, purchaseValue: bought ? purchaseValue / bought : 0, built: ev('built'), rentPayments, rentTotal: flow.rent ?? 0,
    groupsCompleted: done.size, groupsTotal: groups.length, firstGroupRound, mortgages, trades: ev('tradeAccepted'), auctions: ev('auctionStart'), flow,
  };
}
export const ownedCount = (s: GameState, id: string): number => ownedBy(s, id).length;
