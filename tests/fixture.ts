/** Готує збережену локальну партію заданої фази: для наскрізних перевірок інтерфейсу. */
import type { BotStyle, GameState } from '@shared/types';
import { BOARDS, boardForPlayers } from '@shared/config';
import { BOT_NAMES, BOT_STYLES, PLAYER_COLORS, TOKENS } from '@shared/constants';
import { applyAction, createGame, viewOf } from '@server/game-engine/engine';
import { seededRng } from '@server/game-engine/rng';
import { actorOf } from '@server/rules/queries';
import { decide } from '@server/bots/bot';

/** Грає ботами, доки умова не справдиться, і передає людині місця з humans (за замовчуванням — тому, хто вирішує). */
export function playUntil(players: number, seed: number, ok: (s: GameState) => boolean, humans?: number[]): GameState | null {
  const rng = seededRng(seed), boardId = boardForPlayers(players);
  const s = createGame({ boardId, startingCash: BOARDS[boardId].startingCash, timeLimitMin: 0 }, BOT_NAMES.slice(0, players).map((name, i) => ({ name, token: TOKENS[i].id, color: PLAYER_COLORS[i], bot: { difficulty: 'normal', style: BOT_STYLES[i % 4].id as BotStyle } })), rng);
  for (let n = 0; n < 20000 && s.phase !== 'over'; n++) {
    if (ok(s)) {
      const id = actorOf(s), who = humans ?? [s.players.findIndex(p => p.id === id)];
      who.forEach(i => { s.players[i].bot = null; });
      return s;
    }
    const id = actorOf(s)!;
    applyAction(s, id, decide(viewOf(s), id, s.players.find(p => p.id === id)!.bot!, rng), rng);
  }
  return ok(s) ? s : null;
}
export function find(players: number, ok: (s: GameState) => boolean, humans?: number[]): GameState {
  for (let seed = 1; seed < 400; seed++) { const s = playUntil(players, seed, ok, humans); if (s) return s; }
  throw new Error('Не знайдено партії з такою умовою');
}
export const saveOf = (state: GameState, hideFinance = false): string => JSON.stringify({ v: 1, state, elapsed: 0, hideFinance });
