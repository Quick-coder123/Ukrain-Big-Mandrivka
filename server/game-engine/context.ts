import type { BoardConfig, GameEventBody, GameState, PlayerId, PlayerState, Rng } from '@shared/types';

/** Порушення правил. Кидається до будь-якої зміни стану. */
export class RuleError extends Error {
  constructor(public code: string, message: string) { super(message); this.name = 'RuleError'; }
}
export function ensure(cond: unknown, code: string, message: string): asserts cond {
  if (!cond) throw new RuleError(code, message);
}

export interface Ctx { s: GameState; b: BoardConfig; rng: Rng }

export const emit = (c: Ctx, e: GameEventBody): void => {
  c.s.events.push({ seq: c.s.events.length + 1, turn: c.s.turn, ...e });
};
export const playerOf = (s: Pick<GameState, 'players'>, id: PlayerId): PlayerState => {
  const p = s.players.find(x => x.id === id);
  if (!p) throw new RuleError('no_player', 'Невідомий гравець');
  return p;
};
export const alive = (s: Pick<GameState, 'players'>): PlayerState[] => s.players.filter(p => !p.bankrupt);
/** Живі гравці за годинниковою стрілкою, починаючи з наступного після id. */
export function clockwiseAfter(s: Pick<GameState, 'players'>, id: PlayerId): PlayerState[] {
  const i = s.players.findIndex(p => p.id === id);
  return [...s.players.slice(i + 1), ...s.players.slice(0, i + 1)].filter(p => !p.bankrupt);
}
