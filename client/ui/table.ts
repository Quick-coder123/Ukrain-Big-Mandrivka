import { useMemo } from 'react';
import type { GameAction, GameEvent, GameView, PlayerId, PlayerState } from '@shared/types';
import { BOARDS } from '@shared/config';
import { DIFFICULTIES } from '@shared/constants';
import { actorOf, legalActions } from '@server/rules/queries';
import { game, useGame } from '@client/game/store';

/** Усе, що потрібно панелям партії. Викликати лише коли view існує. */
export function useTable() {
  const v = useGame(s => s.view)!, viewer = useGame(s => s.viewer), busy = useGame(s => s.busy || s.pending), hide = useGame(s => s.hideFinance), mine = useGame(s => s.mine);
  const board = BOARDS[v.options.boardId], actor = actorOf(v), me = v.players.find(p => p.id === viewer) ?? null;
  const legal = useMemo(() => legalActions(v, board, viewer ?? ''), [v, board, viewer]);
  /** Чи можна показувати гроші цього гравця тому, хто дивиться на екран. */
  const sees = (id: PlayerId) => !hide || id === viewer || v.phase === 'over' || (!!viewer && !!v.players.find(p => p.id === id)?.bankrupt);
  return { v, board, actor, me, viewer, legal, busy, hide, mine, sees, player: (id: PlayerId): PlayerState => v.players.find(p => p.id === id)! };
}
export const act = (a: GameAction): void => game().session?.send(a);
export const levelName = (id: string): string => DIFFICULTIES.find(d => d.id === id)?.name ?? '';
/** У режимі прихованих фінансів чужі платежі не потрапляють в історію. */
export const visibleEvent = (e: GameEvent, hide: boolean, viewer: PlayerId | null, over: boolean): boolean => !hide || over || e.type !== 'pay' || e.from === viewer || e.to === viewer;
export const buildingsText = (level: number): string => (level === 5 ? 'готель' : level === 1 ? '1 будинок' : level ? `${level} будинки` : '');
export const playersWord = (n: number): string => (n < 5 ? 'гравці' : 'гравців');
export type { GameView };
