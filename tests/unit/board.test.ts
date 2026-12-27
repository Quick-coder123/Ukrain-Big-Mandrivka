import { describe, expect, it } from 'vitest';
import { BOARDS, BOARD_IDS, CARD_LIST, GROUPS, LOCATIONS, boardForPlayers, cellRef, unmortgageCost } from '../../shared/config';
import type { GroupId } from '../../shared/types';

describe('кількість гравців → поле', () => {
  it.each([[2, 'b32'], [3, 'b32'], [4, 'b36'], [5, 'b36'], [6, 'b40'], [7, 'b44'], [8, 'b44']])('%i → %s', (n, id) => expect(boardForPlayers(n)).toBe(id));
});
describe.each(BOARD_IDS)('поле %s', id => {
  const b = BOARDS[id], refs = b.cells.map(cellRef).filter((x): x is string => !!x);
  it('коректна кількість клітинок', () => { expect(b.cells).toHaveLength(Number(id.slice(1))); expect(b.size).toBe(b.cells.length); });
  it('кути на своїх місцях', () => {
    const q = b.size / 4;
    expect([0, q, 2 * q, 3 * q].map(i => b.cells[i].type)).toEqual(['start', 'jail', 'parking', 'goToJail']);
    for (const t of ['start', 'jail', 'parking', 'goToJail']) expect(b.cells.filter(c => c.type === t)).toHaveLength(1);
  });
  it('без дубльованих ідентифікаторів і з чинними посиланнями', () => {
    expect(new Set(refs).size).toBe(refs.length);
    refs.forEach(r => expect(LOCATIONS[r], r).toBeTruthy());
    expect([...Object.keys(b.properties), ...Object.keys(b.transports), ...Object.keys(b.utilities)].sort()).toEqual([...refs].sort());
  });
  it('лише повні кольорові групи', () => {
    for (const g of Object.keys(GROUPS) as GroupId[]) {
      const n = GROUPS[g].members.filter(m => b.properties[m]).length;
      expect([0, GROUPS[g].members.length]).toContain(n);
    }
  });
  it('усі обов\'язкові типи клітинок', () => {
    for (const t of ['transport', 'utility', 'chance', 'chest', 'tax', 'property']) expect(b.cells.some(c => c.type === t), t).toBe(true);
    expect(b.cells.filter(c => c.type === 'tax').map(c => c.type === 'tax' && c.tax).sort()).toEqual(['city', 'luxury']);
  });
  it('фінансові параметри', () => {
    for (const [r, f] of Object.entries(b.properties)) {
      expect(f.rents, r).toHaveLength(7);
      for (let i = 1; i < 7; i++) expect(f.rents[i]).toBeGreaterThan(f.rents[i - 1]);
      expect(f.rents[1]).toBe(f.rents[0] * 2);
      expect(f.mortgage).toBe(Math.floor(f.price / 2));
      expect(unmortgageCost(b, r)).toBe(Math.ceil(f.mortgage * 1.1 - 1e-9));
      [f.price, f.houseCost, ...f.rents].forEach(x => expect(Number.isInteger(x) && x > 0).toBe(true));
    }
    expect(b.transportRent).toEqual([250, 500, 1000, 2000]);
    expect(b.utilityMultiplier).toEqual([4, 10]);
    expect(b.taxes).toEqual({ city: 1000, luxury: 750 });
    expect([b.startBonus, b.jailFine, b.bank.houses, b.bank.hotels]).toEqual([2000, 500, 32, 12]);
  });
});
it('нерухомості більшає разом із полем', () => {
  const n = BOARD_IDS.map(i => Object.keys(BOARDS[i].properties).length);
  expect(n).toEqual([...n].sort((a, b) => a - b));
  expect(new Set(n).size).toBe(4);
});
it('велике поле має стартовий капітал 15 000 ₴', () => expect(BOARDS.b40.startingCash).toBe(15000));
it('колоди: по 16 унікальних карток, усі посилання є на кожному полі', () => {
  for (const d of ['chance', 'chest']) expect(CARD_LIST.filter(c => c.deck === d)).toHaveLength(16);
  expect(new Set(CARD_LIST.map(c => c.id)).size).toBe(32);
  for (const c of CARD_LIST) {
    expect(c.effects.length).toBeGreaterThan(0);
    expect(c.title && c.text && c.effectLabel).toBeTruthy();
    for (const e of c.effects) if (e.type === 'moveTo') for (const b of BOARD_IDS) expect(BOARDS[b].cells.some(x => cellRef(x) === e.ref), `${c.id}/${b}`).toBe(true);
  }
  for (const d of ['chance', 'chest']) { const t = CARD_LIST.filter(c => c.deck === d).map(c => c.title); expect(new Set(t).size).toBe(16); }
  // «Квиток на волю» названий у ТЗ однаково для обох колод; решта назв унікальні.
  const all = CARD_LIST.map(c => c.title).filter(t => t !== 'Квиток на волю');
  expect(new Set(all).size).toBe(all.length);
});
