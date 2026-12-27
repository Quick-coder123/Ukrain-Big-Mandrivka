import { writeFileSync } from 'node:fs';
import { BOARDS } from '../../shared/config';
import { BOT_STYLES } from '../../shared/constants';
import type { BoardId, BotStyle, TxKind } from '../../shared/types';
import type { SimResult } from '../../server/economy/balance';

export interface BySize {
  players: number; games: number; medianRounds: number; meanMinutes: number; medianMinutes: number; p10Minutes: number; p90Minutes: number;
  meanRounds: number; firstBankruptcy: number; bankruptPerGame: number; avgCash: number; avgWorth: number; bought: number;
  /** Частка перемог за місцем у черзі ходів, серія однакових гравців. */ seatWins: number[]; seatError: number;
  /** Перемоги стилю відносно очікуваних (1 = нейтрально), змішана серія. */ styleIndex: Record<BotStyle, number>;
}
export interface Summary {
  board: BoardId; name: string; games: number; capped: number; bySize: BySize[]; groupRate: number; firstGroup: number; mortgagesPerGame: number; gamesWithMortgage: number;
  tradesPerGame: number; auctionsPerGame: number; buildsPerGame: number; rentPerRound: number; purchaseAvg: number; flow: Partial<Record<TxKind, number>>;
}
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const q = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))];
const r1 = (n: number) => Math.round(n * 10) / 10;
const STY: BotStyle[] = ['aggressive', 'cautious', 'trader', 'builder'];

export function summarize(board: BoardId, same: SimResult[], mixed: SimResult[]): Summary {
  const all = [...same, ...mixed], b = BOARDS[board], sizes: BySize[] = [];
  for (let n = b.minPlayers; n <= b.maxPlayers; n++) {
    const s = same.filter(x => x.styles.length === n), m = mixed.filter(x => x.styles.length === n), a = [...s, ...m];
    const styleIndex = Object.fromEntries(STY.map(st => {
      const expected = m.reduce((t, g) => t + g.styles.filter(x => x === st).length / n, 0);
      return [st, m.filter(g => g.winnerStyle === st).length / expected];
    })) as Record<BotStyle, number>;
    sizes.push({
      players: n, games: a.length, medianRounds: q(a.map(x => x.rounds), 0.5), meanRounds: r1(mean(a.map(x => x.rounds))), meanMinutes: r1(mean(a.map(x => x.minutes))),
      medianMinutes: r1(q(a.map(x => x.minutes), 0.5)), p10Minutes: r1(q(a.map(x => x.minutes), 0.1)), p90Minutes: r1(q(a.map(x => x.minutes), 0.9)),
      firstBankruptcy: r1(mean(a.filter(x => x.firstBankruptcyRound !== null).map(x => x.firstBankruptcyRound!))), bankruptPerGame: r1(mean(a.map(x => x.bankruptcies))),
      avgCash: Math.round(mean(a.map(x => x.avgCash))), avgWorth: Math.round(mean(a.map(x => x.avgWorth))), bought: r1(mean(a.map(x => x.bought))),
      seatWins: Array.from({ length: n }, (_, i) => s.filter(x => x.winnerSeat === i).length / s.length), seatError: 1.96 * Math.sqrt((1 / n) * (1 - 1 / n) / s.length), styleIndex,
    });
  }
  const flow: Summary['flow'] = {};
  for (const x of all) for (const [k, v] of Object.entries(x.flow) as [TxKind, number][]) flow[k] = (flow[k] ?? 0) + v / all.length;
  return {
    board, name: b.name, games: all.length, capped: all.filter(x => x.capped).length, bySize: sizes, groupRate: mean(all.map(x => x.groupsCompleted / x.groupsTotal)),
    firstGroup: r1(mean(all.filter(x => x.firstGroupRound !== null).map(x => x.firstGroupRound!))), mortgagesPerGame: r1(mean(all.map(x => x.mortgages))), gamesWithMortgage: mean(all.map(x => +(x.mortgages > 0))),
    tradesPerGame: r1(mean(all.map(x => x.trades))), auctionsPerGame: r1(mean(all.map(x => x.auctions))), buildsPerGame: r1(mean(all.map(x => x.built))), rentPerRound: r1(mean(all.map(x => x.rentPayments / x.rounds))),
    purchaseAvg: Math.round(mean(all.map(x => x.purchaseValue))), flow,
  };
}

const pc = (x: number) => `${(x * 100).toFixed(1)} %`;
const uah = (n: number) => `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ₴`;
const KIND: Record<TxKind, string> = {
  initial: 'Стартовий капітал', startBonus: 'Винагорода за Старт', purchase: 'Купівля в банку', auction: 'Купівля на аукціоні', rent: 'Оренда (між гравцями)', tax: 'Податки', build: 'Будівництво',
  sellBuilding: 'Продаж будівель', mortgage: 'Отримано за застави', unmortgage: 'Погашення застав', jailFine: 'Штрафи у в\'язниці', card: 'Картки подій', trade: 'Гроші в угодах', bankruptcy: 'Передано після банкрутства',
};
const table = (head: string[], rows: (string | number)[][]) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map(r => `| ${r.join(' | ')} |`)].join('\n');

export function writeReport(sums: Summary[], path: string): void {
  const o: string[] = ['# Звіт Economy Balance', '',
    `Згенеровано \`npm run simulate\`. Усього партій: **${sums.reduce((a, s) => a + s.games, 0).toLocaleString('uk')}**, по ${sums[0].games.toLocaleString('uk')} на кожну конфігурацію поля. Симулятор використовує той самий рушій і тих самих ботів (рівень «Складний»), що й гра.`, '',
    'Хвилини — оцінка за темпом 9 с на хід і 2,5 с на рішення; живі гравці думають довше. Кола пораховано точно.', '', '## Тривалість', '',
    table(['Поле', 'Гравці', 'Партій', 'Кіл: середнє', 'Кіл: медіана', 'Хв: середнє', 'Хв: медіана', 'Хв: 10–90 %', 'Перше банкрутство, коло', 'Банкрутств за партію'],
      sums.flatMap(s => s.bySize.map(z => [`${s.name} (${s.board.slice(1)})`, z.players, z.games, z.meanRounds, z.medianRounds, z.meanMinutes, z.medianMinutes, `${z.p10Minutes}–${z.p90Minutes}`, z.firstBankruptcy, z.bankruptPerGame]))), '',
    '## Капітал і власність', '',
    table(['Поле', 'Гравці', 'Середня готівка', 'Середній капітал', 'Придбано об\'єктів на гравця'], sums.flatMap(s => s.bySize.map(z => [s.name, z.players, uah(z.avgCash), uah(z.avgWorth), z.bought]))), '',
    table(['Поле', 'Завершено наборів', 'Перший набір, коло', 'Будівництв', 'Угод', 'Аукціонів', 'Застав', 'Партій із заставами', 'Оренд за коло', 'Середня ціна купівлі', 'Не завершено за 200 кіл'],
      sums.map(s => [s.name, pc(s.groupRate), s.firstGroup, s.buildsPerGame, s.tradesPerGame, s.auctionsPerGame, s.mortgagesPerGame, pc(s.gamesWithMortgage), s.rentPerRound, uah(s.purchaseAvg), s.capped])), '',
    '## Перевага черговості ходів', '', 'Серія «однакові гравці»: усі мають той самий стиль, тож різниця між місцями походить лише від черги. У дужках — відхилення від рівної частки у відсоткових пунктах.', '',
    table(['Поле', 'Гравці', 'Рівна частка', 'Перемоги за місцем (1-ше, 2-ге, …)', 'Похибка 95 %'],
      sums.flatMap(s => s.bySize.map(z => [s.name, z.players, pc(1 / z.players), z.seatWins.map(w => `${(w * 100).toFixed(1)} (${w * z.players >= 1 ? '+' : '−'}${Math.abs((w - 1 / z.players) * 100).toFixed(1)})`).join(', '), `±${(z.seatError * 100).toFixed(1)}`]))), '',
    '## Перевага стратегії', '', 'Серія «змішані»: стилі ротуються по місцях. 1,00 — стиль виграє рівно свою частку.', '',
    table(['Поле', 'Гравці', ...STY.map(s => BOT_STYLES.find(x => x.id === s)!.name)], sums.flatMap(s => s.bySize.map(z => [s.name, z.players, ...STY.map(k => z.styleIndex[k].toFixed(2))]))), '',
    '## Доходи й витрати (середнє за партію)', '',
    table(['Операція', ...sums.map(s => s.name)], (Object.keys(KIND) as TxKind[]).map(k => [KIND[k], ...sums.map(s => uah(s.flow[k] ?? 0))])), ''];
  writeFileSync(path, o.join('\n'));
}
