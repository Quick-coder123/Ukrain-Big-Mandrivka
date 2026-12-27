/**
 * Генератор шаблонів полів. Кожне поле має власний порядок клітинок і власні таблиці цін та оренди.
 * Результат — shared/config/boards/*.json; саме JSON є джерелом параметрів для гри.
 * Коефіцієнти підібрані симуляціями (docs/economy/BALANCE.md).
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import locations from '../shared/config/locations.json';
import type { BoardConfig, CellDef, GroupId, PropertyFinance } from '../shared/types';

type Tier = { prices: number[]; rents: number[][]; house: number };
/** Базова шкала (поле на 40 клітинок): ціни та [база, 1, 2, 3, 4, готель]. */
const TIERS: Record<GroupId, Tier> = {
  brown: { prices: [600, 700], house: 500, rents: [[30, 150, 420, 1200, 2000, 2900], [50, 240, 700, 1900, 3200, 4500]] },
  sky: { prices: [1000, 1000, 1200], house: 500, rents: [[60, 300, 900, 2700, 4000, 5500], [60, 300, 900, 2700, 4000, 5500], [80, 400, 1000, 3000, 4500, 6000]] },
  pink: { prices: [1400, 1400, 1600], house: 1000, rents: [[100, 500, 1500, 4500, 6300, 7500], [100, 500, 1500, 4500, 6300, 7500], [120, 600, 1800, 5000, 7000, 9000]] },
  orange: { prices: [1800, 1800, 2000], house: 1000, rents: [[140, 700, 2000, 5400, 7400, 9400], [140, 700, 2000, 5400, 7400, 9400], [160, 800, 2200, 5900, 7900, 9900]] },
  teal: { prices: [2000, 2000, 2200], house: 1250, rents: [[160, 800, 2300, 6200, 8000, 9900], [160, 800, 2300, 6200, 8000, 9900], [180, 850, 2450, 6600, 8400, 10200]] },
  red: { prices: [2200, 2200, 2400], house: 1500, rents: [[180, 900, 2500, 7000, 8700, 10500], [180, 900, 2500, 7000, 8700, 10500], [200, 1000, 3000, 7500, 9200, 11000]] },
  yellow: { prices: [2600, 2600, 2800], house: 1500, rents: [[220, 1100, 3300, 8000, 9700, 11500], [220, 1100, 3300, 8000, 9700, 11500], [240, 1200, 3600, 8500, 10200, 12000]] },
  green: { prices: [3000, 3000, 3200], house: 2000, rents: [[260, 1300, 3900, 9000, 11000, 12700], [260, 1300, 3900, 9000, 11000, 12700], [280, 1500, 4500, 10000, 12000, 14000]] },
  navy: { prices: [3500, 4000], house: 2000, rents: [[350, 1750, 5000, 11000, 13000, 15000], [500, 2000, 6000, 14000, 17000, 20000]] },
};

interface Spec {
  id: BoardConfig['id']; name: string; min: number; max: number; startingCash: number;
  priceK: number; rentK: number; transportPrice: number; utilityPrice: number; sides: string[];
}
/** B1 = перша локація групи brown тощо; T1–T4 транспорт, U1–U2 інфраструктура, ? Шанс, $ Скарбниця, % міський збір, ^ розкіш. */
const SPECS: Spec[] = [
  { id: 'b32', name: 'Компактне', min: 2, max: 3, startingCash: 12000, priceK: 1, rentK: 1.1, transportPrice: 2000, utilityPrice: 350,
    sides: ['B1 $ B2 T1 S1 S2 S3', 'O1 U1 O2 T2 % O3 ?', 'Y1 ? Y2 T3 Y3 U2 $', 'G1 G2 G3 T4 N1 ^ N2'] },
  { id: 'b36', name: 'Середнє', min: 4, max: 5, startingCash: 13500, priceK: 1, rentK: 0.95, transportPrice: 2000, utilityPrice: 350,
    sides: ['B1 $ B2 % T1 S1 S2 S3', 'O1 U1 O2 ? T2 O3 U2 $', 'R1 ? R2 R3 T3 Y1 Y2 Y3', 'G1 G2 G3 T4 ? N1 ^ N2'] },
  { id: 'b40', name: 'Велике', min: 6, max: 6, startingCash: 15000, priceK: 1, rentK: 1, transportPrice: 2000, utilityPrice: 350,
    sides: ['B1 $ B2 T1 S1 % S2 ? S3', 'P1 U1 P2 P3 T2 O1 $ O2 O3', 'R1 ? R2 R3 T3 Y1 Y2 U2 Y3', 'G1 G2 $ G3 T4 ? N1 ^ N2'] },
  { id: 'b44', name: 'Розширене', min: 7, max: 8, startingCash: 12000, priceK: 1, rentK: 1.1, transportPrice: 2000, utilityPrice: 350,
    sides: ['B1 $ B2 % T1 S1 S2 ? S3 U1', 'P1 $ P2 P3 T2 ? O1 O2 $ O3', 'C1 C2 ? C3 T3 R1 U2 R2 $ R3', 'Y1 Y2 Y3 T4 G1 G2 G3 N1 ^ N2'] },
];
const LETTER: Record<string, GroupId> = { B: 'brown', S: 'sky', P: 'pink', O: 'orange', C: 'teal', R: 'red', Y: 'yellow', G: 'green', N: 'navy' };
const TRANSPORT = ['kyiv_station', 'lviv_station', 'odesa_port', 'boryspil'];
const UTILITY = ['energy', 'digital'];
const r10 = (n: number) => Math.round(n / 10) * 10;
const r50 = (n: number) => Math.round(n / 50) * 50;

mkdirSync('shared/config/boards', { recursive: true });
for (const s of SPECS) {
  const corners: CellDef[] = [{ type: 'start' }, { type: 'jail' }, { type: 'parking' }, { type: 'goToJail' }];
  const cells: CellDef[] = [];
  const board: BoardConfig = {
    id: s.id, name: s.name, size: 40, minPlayers: s.min, maxPlayers: s.max, startingCash: s.startingCash,
    startBonus: 2000, jailFine: 500, jailMaxTries: 3, auctionMinStep: 50, unmortgageFeePercent: 10, buildingSellPercent: 50,
    bank: { houses: 32, hotels: 12 }, taxes: { city: 1000, luxury: 750 },
    transportRent: [250, 500, 1000, 2000], utilityMultiplier: [4, 10],
    cells, properties: {}, transports: {}, utilities: {},
  };
  s.sides.forEach((side, i) => {
    cells.push(corners[i]);
    for (const code of side.split(' ')) {
      const n = Number(code[1]) - 1;
      if (code === '$') cells.push({ type: 'chest' });
      else if (code === '?') cells.push({ type: 'chance' });
      else if (code === '%') cells.push({ type: 'tax', tax: 'city' });
      else if (code === '^') cells.push({ type: 'tax', tax: 'luxury' });
      else if (code[0] === 'T') {
        cells.push({ type: 'transport', ref: TRANSPORT[n] });
        board.transports[TRANSPORT[n]] = { price: s.transportPrice, mortgage: s.transportPrice / 2 };
      } else if (code[0] === 'U') {
        cells.push({ type: 'utility', ref: UTILITY[n] });
        board.utilities[UTILITY[n]] = { price: s.utilityPrice, mortgage: Math.floor(s.utilityPrice / 2) };
      } else {
        const g = LETTER[code[0]], t = TIERS[g];
        const ref = locations.groups.find(x => x.id === g)!.members[n];
        cells.push({ type: 'property', ref });
        const price = r50(t.prices[n] * s.priceK), r = t.rents[n].map(x => r10(x * s.rentK));
        board.properties[ref] = {
          price, rents: [r[0], r[0] * 2, r[1], r[2], r[3], r[4], r[5]] as PropertyFinance['rents'],
          houseCost: r50(t.house * s.priceK), mortgage: Math.floor(price / 2),
        };
      }
    }
  });
  board.size = cells.length as BoardConfig['size'];
  writeFileSync(`shared/config/boards/${s.id}.json`, JSON.stringify(board, null, 2)
    .replace(/\[\s+([\d,\s]+?)\s+\]/g, (_, x: string) => `[${x.replace(/\s+/g, ' ')}]`)
    .replace(/\{\s+("type"[^{}]*?)\s+\}/g, (_, x: string) => `{ ${x.replace(/\s+/g, ' ')} }`) + '\n');
  console.log(s.id, cells.length, Object.keys(board.properties).length);
}
