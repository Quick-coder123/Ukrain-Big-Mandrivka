/**
 * Масові симуляції балансу: npm run simulate [-- ігор_на_серію].
 * На кожну конфігурацію — дві незалежні серії:
 *  «однакові»  — усі за столом мають той самий стиль: різниця місць = чиста перевага черговості;
 *  «змішані»   — стилі ротуються по місцях: різниця стилів = чиста перевага стратегії.
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { cpus } from 'node:os';
import { mkdirSync, writeFileSync } from 'node:fs';
import { playGame, type SimResult, type SimSpec } from '../../server/economy/balance';
import { BOARDS, BOARD_IDS } from '../../shared/config';
import type { BoardId, BotStyle } from '../../shared/types';
import { writeReport, summarize, type Summary } from '../balance/report';

const STYLES: BotStyle[] = ['aggressive', 'cautious', 'trader', 'builder'];
type Series = 'same' | 'mixed';
const specOf = (board: BoardId, series: Series, i: number): SimSpec => {
  const b = BOARDS[board], span = b.maxPlayers - b.minPlayers + 1;
  const players = b.minPlayers + (i % span), k = Math.floor(i / span);
  return {
    board, players, seed: (i + 1) * 2654435 + (series === 'same' ? 11 : 77) + b.size * 1e6, difficulty: 'hard',
    styles: series === 'same' ? [STYLES[k % 4]] : Array.from({ length: players }, (_, j) => STYLES[(j + k) % 4]),
  };
};

if (isMainThread) {
  const n = Number(process.argv[2] ?? 10000), t0 = Date.now(), jobs: { board: BoardId; series: Series; from: number; to: number }[] = [];
  const chunk = Math.max(20, Math.ceil(n / 40));
  for (const board of BOARD_IDS) for (const series of ['same', 'mixed'] as Series[]) for (let from = 0; from < n; from += chunk) jobs.push({ board, series, from, to: Math.min(n, from + chunk) });
  const out: Record<string, SimResult[]> = {}, total = jobs.length;
  let left = total;
  await Promise.all(Array.from({ length: Math.min(cpus().length, total) }, () => new Promise<void>((ok, fail) => {
    const w = new Worker(new URL(import.meta.url), { execArgv: ['--import', 'tsx'], workerData: {} });
    const next = () => { const j = jobs.shift(); if (j) w.postMessage(j); else { void w.terminate(); ok(); } };
    w.on('message', (m: { board: BoardId; series: Series; r: SimResult[] }) => {
      (out[`${m.board}/${m.series}`] ??= []).push(...m.r);
      if (--left % 20 === 0) console.log(`${total - left}/${total} · ${Math.round((Date.now() - t0) / 1000)} с`);
      next();
    });
    w.on('error', fail);
    next();
  })));
  const sums: Summary[] = BOARD_IDS.map(b => summarize(b, out[`${b}/same`], out[`${b}/mixed`]));
  mkdirSync('docs/economy', { recursive: true });
  writeFileSync('docs/economy/balance-report.json', JSON.stringify(sums, null, 1));
  writeReport(sums, 'docs/economy/BALANCE.md');
  console.log(`Готово за ${Math.round((Date.now() - t0) / 1000)} с → docs/economy/BALANCE.md`);
} else {
  void workerData;
  parentPort!.on('message', (j: { board: BoardId; series: Series; from: number; to: number }) => {
    const r: SimResult[] = [];
    for (let i = j.from; i < j.to; i++) r.push(playGame(specOf(j.board, j.series, i)));
    parentPort!.postMessage({ board: j.board, series: j.series, r });
  });
}
