/** Дуелі рівнів складності: tsx tools/duel.ts [ігор]. Повертає частку перемог першого рівня. */
import { applyAction, createGame, viewOf } from '../server/game-engine/engine';
import { seededRng } from '../server/game-engine/rng';
import { actorOf } from '../server/rules/queries';
import { decide } from '../server/bots/bot';
import { TOKENS } from '../shared/constants';
import type { BoardId, BotStyle, Difficulty } from '../shared/types';

const ST: BotStyle[] = ['aggressive', 'cautious', 'trader', 'builder'];
/** Рівні чергуються за столом; повертає нормовану частку (0,5 — рівність). */
export function duel(a: Difficulty, z: Difficulty, games: number, players = 2, board: BoardId = 'b32'): number {
  let win = 0;
  for (let k = 0; k < games; k++) {
    const rng = seededRng(k + 1), mind = seededRng(k + 9999);
    const prof = Array.from({ length: players }, (_, i) => ({ difficulty: (i + k) % 2 ? z : a, style: ST[(k + (i >> 1)) % 4] }));
    const s = createGame({ boardId: board, startingCash: 15000, timeLimitMin: 0 }, prof.map((bot, i) => ({ name: `${i}`, token: TOKENS[i].id, color: '#000', bot })), rng);
    while (s.phase !== 'over' && s.round < 120) { const id = actorOf(s)!; applyAction(s, id, decide(viewOf(s), id, prof[Number(id[1])], mind), rng); }
    // Нерозіграна партія зараховується за капіталом, як у режимі з таймером.
    const w = s.history.at(-1)!.worth, lead = s.winner ?? s.players.map(p => p.id).sort((x, y) => w[y] - w[x])[0];
    if (prof[Number(lead[1])].difficulty === a) win++;
  }
  return win / games;
}
if (process.argv[1]?.endsWith('duel.ts')) {
  const n = Number(process.argv[2] ?? 300);
  for (const [a, z] of [['normal', 'easy'], ['hard', 'normal'], ['expert', 'hard'], ['expert', 'easy']] as [Difficulty, Difficulty][]) console.log(a, '>', z, duel(a, z, n).toFixed(3), '4 гравці:', duel(a, z, n >> 1, 4, 'b36').toFixed(3));
}
