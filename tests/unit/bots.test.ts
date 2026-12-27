import { describe, expect, it } from 'vitest';
import { playGame } from '../../server/economy/balance';
import { decide } from '../../server/bots/bot';
import { applyAction, createGame, viewOf } from '../../server/game-engine/engine';
import { seededRng } from '../../server/game-engine/rng';
import { actorOf, groupRefs } from '../../server/rules/queries';
import { BOARDS, BOARD_IDS } from '../../shared/config';
import { TOKENS } from '../../shared/constants';
import type { BotStyle, Difficulty, GameState } from '../../shared/types';
import { ledgerBalances } from '../helpers';
import { duel } from '../../tools/duel';

const STYLES: BotStyle[] = ['aggressive', 'cautious', 'trader', 'builder'];
const LEVELS: Difficulty[] = ['easy', 'normal', 'hard', 'expert'];

/** Незмінні властивості, які мають виконуватися після кожної дії. */
function invariants(s: GameState) {
  const b = BOARDS[s.options.boardId];
  let houses = 0, hotels = 0;
  for (const [r, a] of Object.entries(s.assets)) {
    if (a.level === 5) hotels++; else houses += a.level;
    if (a.level) {
      const g = groupRefs(b, r).map(x => s.assets[x]);
      if (!g.every(x => x.owner === a.owner && !x.mortgaged)) throw new Error('будівлі без повного набору');
      if (Math.max(...g.map(x => x.level)) - Math.min(...g.map(x => x.level)) > 1) throw new Error('нерівномірна забудова');
    }
  }
  if (houses + s.bank.houses !== 32 || hotels + s.bank.hotels !== 12) throw new Error('запас будівель порушено');
  if (s.players.some(p => p.cash < 0 || !Number.isInteger(p.cash))) throw new Error('некоректний баланс');
  const cards = s.decks.chance.length + s.decks.chest.length + s.players.reduce((n, p) => n + p.jailCards.length, 0);
  if (cards !== 32) throw new Error('картки зникли або задвоїлися');
}

describe.each(BOARD_IDS)('повні партії на %s', board => {
  it.each(LEVELS)('рівень %s: правила й гроші без порушень', difficulty => {
    const n = BOARDS[board].maxPlayers;
    for (let i = 0; i < 6; i++) {
      let last!: GameState;
      playGame({ board, players: i % 2 ? n : BOARDS[board].minPlayers, seed: 100 + i, difficulty, styles: STYLES }, s => { invariants(s); last = s; });
      expect(ledgerBalances(last)).toEqual(Object.fromEntries(last.players.map(p => [p.id, p.cash])));
    }
  });
});
it('рішення бота не залежать від прихованих колод', () => {
  const rng = seededRng(5), s = createGame({ boardId: 'b40', startingCash: 15000, timeLimitMin: 0 }, TOKENS.slice(0, 6).map((t, i) => ({ name: t.name, token: t.id, color: '#000', bot: { difficulty: 'expert' as const, style: STYLES[i % 4] } })), rng);
  for (let i = 0; i < 400 && s.phase !== 'over'; i++) {
    const id = actorOf(s)!, p = s.players.find(x => x.id === id)!.bot!;
    const a = decide(viewOf(s), id, p, seededRng(i));
    const other = structuredClone(s); other.decks.chance.reverse(); other.decks.chest.reverse();
    expect(decide(viewOf(other), id, p, seededRng(i))).toEqual(a);
    applyAction(s, id, a, rng);
  }
});
it('стилі поводяться по-різному', () => {
  const runs = STYLES.map(st => playGame({ board: 'b40', players: 6, seed: 42, styles: [st] }));
  expect(new Set(runs.map(r => `${r.turns}/${r.built}/${r.trades}`)).size).toBe(4);
});
it('вищий рівень складності сильніший', () => {
  const r = { normal_easy: duel('normal', 'easy', 200), hard_normal: duel('hard', 'normal', 200), expert_hard: duel('expert', 'hard', 200), expert_easy: duel('expert', 'easy', 200) };
  expect(r.normal_easy).toBeGreaterThan(0.55); expect(r.hard_normal).toBeGreaterThan(0.5); expect(r.expert_hard).toBeGreaterThan(0.48); expect(r.expert_easy).toBeGreaterThan(0.6);
});
