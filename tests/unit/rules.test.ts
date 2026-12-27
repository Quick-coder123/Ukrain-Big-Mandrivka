import { describe, expect, it } from 'vitest';
import { RuleError, applyAction, createGame, finishByTime, viewOf } from '../../server/game-engine/engine';
import { cellIndexOf, unmortgageCost } from '../../shared/config';
import { legalActions, rentOf } from '../../server/rules/queries';
import { ledgerBalances, scripted, side, start, topCard } from '../helpers';

const code = (f: () => void) => { try { f(); } catch (e) { return (e as RuleError).code; } return 'ok'; };

describe('початок партії', () => {
  it('перший — той, хто викинув найбільше; нічия перекидається', () => {
    const rng = scripted(), s = createGame({ boardId: 'b32', startingCash: 15000, timeLimitMin: 0 },
      (['tryzub', 'kalyna', 'kozak'] as const).map(token => ({ name: token, token, color: '#000', bot: null })), rng);
    rng.push(5, 5, 1, 1, 5, 5);
    for (const p of ['p0', 'p1', 'p2']) applyAction(s, p, { type: 'rollOrder' }, rng);
    expect(s.orderPending).toEqual(['p0', 'p2']);
    rng.push(1, 1, 6, 5);
    applyAction(s, 'p0', { type: 'rollOrder' }, rng); applyAction(s, 'p2', { type: 'rollOrder' }, rng);
    expect(s.current).toBe('p2'); expect(s.phase).toBe('preRoll');
  });
  it('ходи йдуть за годинниковою стрілкою', () => {
    const g = start(3);
    const seen = [g.s.current];
    for (let i = 0; i < 3; i++) { g.P(g.s.current).pos = 18; g.roll(1, 1); g.s.extraRoll = false; g.s.phase = 'postRoll'; g.s.pendingBuy = null; g.act(g.s.current, { type: 'endTurn' }); seen.push(g.s.current); }
    expect(seen).toEqual(['p0', 'p1', 'p2', 'p0']); expect(g.s.round).toBe(2);
  });
});

describe('переміщення і Старт', () => {
  it('сума кубиків визначає рух', () => { const g = start(); g.roll(1, 2); expect(g.P('p0').pos).toBe(3); expect(g.s.phase).toBe('buy'); });
  it('прохід Старту дає 2 000 ₴', () => { const g = start(); g.P('p0').pos = 38; g.roll(1, 4); expect(g.P('p0').pos).toBe(3); expect(g.P('p0').cash).toBe(17000); });
  it('зупинка на Старті дає 2 000 ₴ один раз', () => { const g = start(); g.P('p0').pos = 35; g.roll(2, 3); expect(g.P('p0').pos).toBe(0); expect(g.P('p0').cash).toBe(17000); });
  it('до в\'язниці — без винагороди', () => { const g = start(); g.P('p0').pos = 27; g.roll(1, 2); expect(g.P('p0')).toMatchObject({ pos: 10, inJail: true, cash: 15000 }); expect(g.s.phase).toBe('postRoll'); });
  it('безкоштовна стоянка нейтральна', () => { const g = start(); g.P('p0').pos = 17; g.roll(1, 2); expect(g.P('p0').cash).toBe(15000); expect(g.s.phase).toBe('postRoll'); });
  it('податки 1 000 і 750 ₴', () => {
    for (const [tax, sum] of [['city', 1000], ['luxury', 750]] as const) {
      const g = start(), i = g.b.cells.findIndex(c => c.type === 'tax' && c.tax === tax);
      g.P('p0').pos = i - 3; g.roll(1, 2); expect(g.P('p0').cash).toBe(15000 - sum);
    }
  });
});

describe('дублі', () => {
  it('дубль дає ще один кидок', () => { const g = start(); g.P('p0').pos = 18; g.roll(1, 1); expect(g.s.phase).toBe('preRoll'); expect(g.s.current).toBe('p0'); expect(code(() => g.act('p0', { type: 'endTurn' }))).toBe('wrong_phase'); });
  it('три дублі — в\'язниця, третій рух не виконується', () => {
    const g = start(); g.P('p0').pos = 18; g.roll(1, 1); g.P('p0').pos = 18; g.roll(1, 1); const n = g.s.events.length; g.roll(3, 3);
    expect(g.P('p0')).toMatchObject({ inJail: true, pos: 10 }); expect(g.s.phase).toBe('postRoll');
    expect(g.s.events.slice(n).filter(e => e.type === 'move' && !e.jump)).toHaveLength(0);
  });
});

describe('купівля й аукціон', () => {
  it('купівля списує ціну й передає власність', () => { const g = start(); g.roll(1, 2); g.act('p0', { type: 'buy' }); expect(g.s.assets.poltava.owner).toBe('p0'); expect(g.P('p0').cash).toBe(15000 - g.b.properties.poltava.price); expect(g.s.phase).toBe('postRoll'); });
  it('без грошей купити не можна, але аукціон доступний', () => { const g = start(); g.P('p0').cash = 100; g.roll(1, 2); expect(code(() => g.act('p0', { type: 'buy' }))).toBe('no_cash'); g.act('p0', { type: 'decline' }); expect(g.s.phase).toBe('auction'); });
  it('відмова відкриває аукціон для всіх, перемагає найвища ставка', () => {
    const g = start(); g.roll(1, 2); g.act('p0', { type: 'decline' });
    expect(g.s.auction!.active).toEqual(['p0', 'p1', 'p2']);
    g.act('p0', { type: 'bid', amount: 100 }); g.act('p1', { type: 'bid', amount: 300 }); g.act('p2', { type: 'pass' });
    expect(code(() => g.act('p0', { type: 'bid', amount: 320 }))).toBe('low_bid');
    g.act('p0', { type: 'bid', amount: 400 }); g.act('p1', { type: 'pass' });
    expect(g.s.assets.poltava.owner).toBe('p0'); expect(g.P('p0').cash).toBe(14600); expect(g.s.phase).toBe('postRoll');
  });
  it('ставка не може перевищувати готівку; не можна ставити поза чергою', () => {
    const g = start(); g.roll(1, 2); g.act('p0', { type: 'decline' });
    expect(code(() => g.act('p0', { type: 'bid', amount: 15001 }))).toBe('no_cash');
    expect(code(() => g.act('p1', { type: 'bid', amount: 500 }))).toBe('not_your_turn');
    expect(code(() => g.act('p0', { type: 'bid', amount: 100.5 }))).toBe('bad_amount');
  });
  it('усі спасували — об\'єкт лишається в банку', () => { const g = start(); g.roll(1, 2); g.act('p0', { type: 'decline' }); for (const p of ['p0', 'p1', 'p2']) g.act(p, { type: 'pass' }); expect(g.s.assets.poltava.owner).toBeNull(); expect(g.s.phase).toBe('postRoll'); });
});

describe('оренда', () => {
  it('база, повний набір, будинки, готель', () => {
    const g = start(), f = g.b.properties.poltava.rents; g.give('p1', 'poltava');
    expect(rentOf(g.s, g.b, 'poltava', 7)).toBe(f[0]); g.give('p1', 'chernihiv'); expect(rentOf(g.s, g.b, 'poltava', 7)).toBe(f[1]);
    for (let l = 1; l <= 5; l++) { g.s.assets.poltava.level = l; expect(rentOf(g.s, g.b, 'poltava', 7)).toBe(f[l + 1]); }
  });
  it('платіж проводиться автоматично', () => { const g = start(); g.give('p1', 'poltava'); g.roll(1, 2); const r = g.b.properties.poltava.rents[0]; expect(g.P('p0').cash).toBe(15000 - r); expect(g.P('p1').cash).toBe(15000 + r); });
  it('заставлене не приносить оренди', () => { const g = start(); g.give('p1', 'poltava'); g.s.assets.poltava.mortgaged = true; g.roll(1, 2); expect(g.P('p0').cash).toBe(15000); });
  it('транспорт 250/500/1000/2000', () => { const g = start(); ['kyiv_station', 'lviv_station', 'odesa_port', 'boryspil'].forEach((r, i) => { g.give('p1', r); expect(rentOf(g.s, g.b, 'kyiv_station', 7)).toBe([250, 500, 1000, 2000][i]); }); });
  it('інфраструктура: сума × 4 та × 10', () => { const g = start(); g.give('p1', 'energy'); g.at('p0', 'energy', 5); g.roll(2, 3); expect(g.P('p0').cash).toBe(15000 - 20); g.give('p1', 'digital'); expect(rentOf(g.s, g.b, 'energy', 9)).toBe(90); });
  it('власник у в\'язниці отримує оренду', () => { const g = start(); g.give('p1', 'poltava'); g.P('p1').inJail = true; g.roll(1, 2); expect(g.P('p1').cash).toBeGreaterThan(15000); });
});

describe('будівництво', () => {
  const G = ['sumy', 'rivne', 'ternopil'];
  it('потрібен повний набір', () => { const g = start(); g.give('p0', 'sumy', 'rivne'); expect(code(() => g.act('p0', { type: 'build', asset: 'sumy' }))).toBe('no_group'); });
  it('рівномірність, 4 будинки, готель повертає 4 будинки банку', () => {
    const g = start(); g.P('p0').cash = 99999; g.give('p0', ...G);
    g.act('p0', { type: 'build', asset: 'sumy' }); expect(code(() => g.act('p0', { type: 'build', asset: 'sumy' }))).toBe('uneven');
    g.act('p0', { type: 'build', asset: 'rivne' }); g.act('p0', { type: 'build', asset: 'ternopil' });
    for (let l = 2; l <= 4; l++) for (const r of G) g.act('p0', { type: 'build', asset: r });
    expect(g.s.bank).toEqual({ houses: 20, hotels: 12 });
    g.act('p0', { type: 'build', asset: 'sumy' }); expect(g.s.bank).toEqual({ houses: 24, hotels: 11 });
    g.act('p0', { type: 'build', asset: 'rivne' }); g.act('p0', { type: 'build', asset: 'ternopil' });
    expect(code(() => g.act('p0', { type: 'build', asset: 'sumy' }))).toBe('max_level');
  });
  it('застава в наборі забороняє будівництво', () => { const g = start(); g.give('p0', ...G); g.s.assets.rivne.mortgaged = true; expect(code(() => g.act('p0', { type: 'build', asset: 'sumy' }))).toBe('group_mortgaged'); });
  it('дефіцит будинків і готелів', () => {
    const g = start(); g.give('p0', ...G); g.s.bank.houses = 0; expect(code(() => g.act('p0', { type: 'build', asset: 'sumy' }))).toBe('no_houses');
    G.forEach(r => { g.s.assets[r].level = 4; }); g.s.bank.hotels = 0; expect(code(() => g.act('p0', { type: 'build', asset: 'sumy' }))).toBe('no_hotels');
  });
  it('продаж за половину; рівномірність; готель без запасу будинків — лише весь набір', () => {
    const g = start(), h = g.b.properties.sumy.houseCost; g.give('p0', ...G); G.forEach(r => { g.s.assets[r].level = 5; }); g.s.bank = { houses: 3, hotels: 9 };
    expect(code(() => g.act('p0', { type: 'sellBuilding', asset: 'sumy' }))).toBe('no_houses');
    g.act('p0', { type: 'sellGroup', asset: 'sumy' });
    expect(g.P('p0').cash).toBe(15000 + (15 * h) / 2); expect(g.s.bank).toEqual({ houses: 3, hotels: 12 });
    G.forEach(r => { g.s.assets[r].level = 1; }); g.s.assets.sumy.level = 2; g.s.bank.houses = 28;
    expect(code(() => g.act('p0', { type: 'sellBuilding', asset: 'rivne' }))).toBe('uneven');
    g.act('p0', { type: 'sellBuilding', asset: 'sumy' }); expect(g.s.bank.houses).toBe(29);
  });
  it('не можна будувати на транспорті та поза своїм ходом', () => { const g = start(); g.give('p0', 'kyiv_station'); expect(code(() => g.act('p0', { type: 'build', asset: 'kyiv_station' }))).toBe('not_buildable'); g.give('p1', ...G); expect(code(() => g.act('p1', { type: 'build', asset: 'sumy' }))).toBe('not_your_turn'); });
});

describe('застава', () => {
  it('застава й погашення з 10 % і округленням угору', () => {
    const g = start(); g.give('p0', 'poltava', 'energy'); const m = g.b.properties.poltava.mortgage;
    g.act('p0', { type: 'mortgage', asset: 'poltava' }); expect(g.P('p0').cash).toBe(15000 + m); expect(code(() => g.act('p0', { type: 'mortgage', asset: 'poltava' }))).toBe('already');
    g.act('p0', { type: 'unmortgage', asset: 'poltava' }); expect(g.P('p0').cash).toBe(15000 + m - unmortgageCost(g.b, 'poltava'));
    expect(g.b.utilities.energy.mortgage).toBe(175); expect(unmortgageCost(g.b, 'energy')).toBe(193); // 192,5 → 193
  });
  it('спершу продати будівлі набору', () => { const g = start(); g.give('p0', 'poltava', 'chernihiv'); g.s.assets.poltava.level = 1; expect(code(() => g.act('p0', { type: 'mortgage', asset: 'chernihiv' }))).toBe('has_buildings'); });
  it('чуже заставити не можна', () => { const g = start(); g.give('p1', 'poltava'); expect(code(() => g.act('p0', { type: 'mortgage', asset: 'poltava' }))).toBe('not_owner'); });
});

describe('торгівля', () => {
  it('обмін майном, грошима й картками після згоди другої сторони', () => {
    const g = start(); g.give('p0', 'poltava'); g.give('p1', 'lviv'); g.P('p1').jailCards = ['ch10'];
    g.act('p0', { type: 'offerTrade', to: 'p1', give: side(1000, ['poltava']), get: side(0, ['lviv'], 1) });
    expect(g.s.assets.lviv.owner).toBe('p1'); expect(code(() => g.act('p0', { type: 'roll' }))).toBe('not_your_turn'); expect(code(() => g.act('p2', { type: 'acceptTrade' }))).toBe('not_your_turn');
    g.act('p1', { type: 'acceptTrade' });
    expect(g.s.assets).toMatchObject({ lviv: { owner: 'p0' }, poltava: { owner: 'p1' } }); expect(g.P('p0')).toMatchObject({ cash: 14000, jailCards: ['ch10'] }); expect(g.P('p1').cash).toBe(16000);
  });
  it('відхилення, зустрічна пропозиція, скасування', () => {
    const g = start(); g.give('p0', 'poltava'); const offer = { type: 'offerTrade' as const, to: 'p1', give: side(0, ['poltava']), get: side(500) };
    g.act('p0', offer); g.act('p1', { type: 'declineTrade' }); expect(g.s.trade).toBeNull();
    g.act('p0', offer); g.act('p0', { type: 'cancelTrade' }); expect(g.s.trade).toBeNull();
    g.act('p0', offer); g.act('p1', { type: 'counterTrade', give: side(300), get: side(0, ['poltava']) }); expect(g.s.trade).toMatchObject({ from: 'p1', to: 'p0' }); g.act('p0', { type: 'acceptTrade' }); expect(g.P('p0').cash).toBe(15300);
  });
  it('не можна: чуже майно, більше грошей, ніж є, порожня сторона, набір із будівлями, дублікати', () => {
    const g = start(); g.give('p0', 'poltava', 'chernihiv'); const t = (give: ReturnType<typeof side>, get: ReturnType<typeof side>) => code(() => g.act('p0', { type: 'offerTrade', to: 'p1', give, get }));
    expect(t(side(0, ['lviv']), side(100))).toBe('not_owner'); expect(t(side(99999), side(100))).toBe('no_cash'); expect(t(side(-5, ['poltava']), side(100))).toBe('no_cash'); expect(t(side(), side(100))).toBe('empty');
    expect(t(side(0, ['poltava', 'poltava']), side(100))).toBe('dup_asset'); g.s.assets.poltava.level = 1; expect(t(side(0, ['chernihiv']), side(100))).toBe('has_buildings');
  });
  it('атомарність: якщо умови змінилися, нічого не передається', () => {
    const g = start(); g.give('p0', 'poltava'); g.give('p1', 'lviv'); g.act('p0', { type: 'offerTrade', to: 'p1', give: side(5000), get: side(0, ['lviv']) }); g.P('p0').cash = 100;
    expect(code(() => g.act('p1', { type: 'acceptTrade' }))).toBe('no_cash'); expect(g.s.assets.lviv.owner).toBe('p1'); expect(g.P('p0').cash).toBe(100);
  });
});

describe('в\'язниця', () => {
  const jailed = () => { const g = start(); Object.assign(g.P('p0'), { inJail: true, pos: 10 }); return g; };
  it('штраф 500 ₴', () => { const g = jailed(); g.act('p0', { type: 'payJail' }); expect(g.P('p0')).toMatchObject({ cash: 14500, inJail: false }); expect(g.s.phase).toBe('preRoll'); });
  it('картка «Квиток на волю» повертається в колоду', () => { const g = jailed(); g.s.decks.chance = g.s.decks.chance.filter(x => x !== 'ch10'); g.P('p0').jailCards = ['ch10']; g.act('p0', { type: 'useJailCard' }); expect(g.P('p0')).toMatchObject({ inJail: false, jailCards: [] }); expect(g.s.decks.chance.at(-1)).toBe('ch10'); });
  it('дубль звільняє', () => { const g = jailed(); g.roll(5, 5); expect(g.P('p0')).toMatchObject({ inJail: false, pos: 20 }); expect(g.s.phase).toBe('postRoll'); });
  it('третя невдача: 500 ₴ і рух за третім кидком', () => {
    const g = jailed();
    for (let i = 1; i <= 2; i++) { g.roll(1, 2); expect(g.P('p0')).toMatchObject({ inJail: true, jailTries: i, pos: 10 }); expect(g.s.phase).toBe('postRoll'); g.s.current = 'p0'; g.s.phase = 'preRoll'; g.s.rolled = false; }
    g.roll(4, 6 - 2 + 1); expect(g.P('p0')).toMatchObject({ inJail: false, pos: 19, cash: 14500 });
  });
  it('у в\'язниці можна керувати майном і торгувати', () => { const g = jailed(); g.give('p0', 'poltava'); expect(legalActions(viewOf(g.s), g.b, 'p0')).toMatchObject({ mortgage: ['poltava'], trade: true, payJail: true }); });
});

describe('картки подій: кожен тип ефекту', () => {
  const draw = (id: string, setup?: (g: ReturnType<typeof start>) => void) => { const g = start(); topCard(g.s, id); const deck = id.startsWith('ch') ? 'chance' : 'chest'; const i = g.b.cells.findIndex(c => c.type === deck); g.P('p0').pos = i - (i > 4 ? 3 : 0); if (i <= 4) g.P('p0').pos = (i - 3 + 40) % 40; setup?.(g); const cash = g.P('p0').cash; const bonus = g.P('p0').pos > i ? 2000 : 0; g.roll(1, 2); return { g, i, delta: g.P('p0').cash - cash - bonus }; };
  it('отримання грошей', () => expect(draw('ch11').delta).toBe(1500));
  it('сплата грошей', () => expect(draw('ch13').delta).toBe(-300));
  it('від кожного', () => { const { g, delta } = draw('gs04'); expect(delta).toBe(400); expect(g.P('p1').cash).toBe(14800); });
  it('кожному', () => { const { g, delta } = draw('ch15'); expect(delta).toBe(-500); expect(g.P('p2').cash).toBe(15250); });
  it('вперед і назад', () => { const f = draw('ch07'); expect(f.g.P('p0').pos).toBe(f.i + 3); const b = draw('ch08'); expect(b.g.P('p0').pos).toBe(b.i - 3); });
  it('до об\'єкта', () => { const { g } = draw('ch02'); expect(g.P('p0').pos).toBe(cellIndexOf(g.b, 'odesa')); expect(g.s.phase).toBe('buy'); });
  it('на Старт', () => { const { g, delta } = draw('ch04'); expect(g.P('p0').pos).toBe(0); expect(delta).toBe(2000); });
  it('до в\'язниці без винагороди', () => { const { g, delta } = draw('ch09'); expect(g.P('p0').inJail).toBe(true); expect(delta).toBe(0); });
  it('картка звільнення лишається у гравця', () => { const { g } = draw('ch10'); expect(g.P('p0').jailCards).toEqual(['ch10']); expect(g.s.decks.chance).toHaveLength(15); });
  it('сплата за будівлі', () => expect(draw('ch14', g => { g.give('p0', 'sumy', 'rivne', 'ternopil'); g.s.assets.sumy.level = 5; g.s.assets.rivne.level = 4; g.s.assets.ternopil.level = 4; }).delta).toBe(-3000));
  it('подвійна оренда на транспорті та інфраструктурі', () => {
    expect(draw('ch05', g => g.give('p1', 'kyiv_station', 'lviv_station', 'odesa_port', 'boryspil')).delta).toBe(-4000);
    expect(draw('ch06', g => g.give('p1', 'energy', 'digital')).delta).toBe(-60);
  });
  it('складена картка: гроші, потім рух', () => { const { g, i, delta } = draw('ch16'); expect(delta).toBe(500); expect(g.P('p0').pos).toBe(i + 1); });
});

describe('банкрутство', () => {
  it('не можна збанкрутувати, доки борг можна погасити; погашення автоматичне', () => {
    const g = start(); g.give('p1', 'poltava'); g.give('p0', 'lviv'); g.P('p0').cash = 10; g.roll(1, 2);
    expect(g.s.phase).toBe('debt'); expect(code(() => g.act('p0', { type: 'declareBankruptcy' }))).toBe('solvent');
    g.act('p0', { type: 'mortgage', asset: 'lviv' }); expect(g.s.debts).toHaveLength(0); expect(g.s.phase).toBe('postRoll');
  });
  it('у борзі можна торгувати', () => { const g = start(); g.give('p1', 'poltava'); g.give('p0', 'lviv'); g.P('p0').cash = 10; g.roll(1, 2); g.act('p0', { type: 'offerTrade', to: 'p2', give: side(0, ['lviv']), get: side(3000) }); g.act('p2', { type: 'acceptTrade' }); expect(g.s.phase).toBe('postRoll'); });
  it('борг гравцеві: кредитор отримує все, застави активні', () => {
    const g = start(); g.give('p1', 'poltava', 'chernihiv'); g.s.assets.poltava.level = 5; g.give('p0', 'sumy'); g.s.assets.sumy.mortgaged = true; g.P('p0').cash = 40; g.P('p0').jailCards = ['ch10']; g.roll(1, 2);
    g.act('p0', { type: 'declareBankruptcy' });
    expect(g.P('p1')).toMatchObject({ cash: 15040, jailCards: ['ch10'] }); expect(g.s.assets.sumy).toEqual({ owner: 'p1', level: 0, mortgaged: true }); expect(g.P('p0')).toMatchObject({ bankrupt: true, cash: 0 }); expect(g.s.current).toBe('p1');
  });
  it('борг банку: майно на аукціон, картки в колоду', () => {
    const g = start(); g.give('p0', 'poltava', 'sumy'); g.s.assets.poltava.mortgaged = g.s.assets.sumy.mortgaged = true; g.P('p0').cash = 10; g.s.decks.chance = g.s.decks.chance.filter(x => x !== 'ch10'); g.P('p0').jailCards = ['ch10'];
    g.P('p0').pos = g.b.cells.findIndex(c => c.type === 'tax') - 3; g.roll(1, 2); g.act('p0', { type: 'declareBankruptcy' });
    expect(g.s.phase).toBe('auction'); expect(g.s.auction).toMatchObject({ asset: 'poltava', active: ['p1', 'p2'] }); expect(g.s.assets.poltava.mortgaged).toBe(false); expect(g.s.decks.chance).toContain('ch10');
    for (let i = 0; i < 2; i++) { g.act('p1', { type: 'bid', amount: 50 }); g.act('p2', { type: 'pass' }); }
    expect(g.s.assets.sumy.owner).toBe('p1'); expect(g.s.current).toBe('p1'); expect(g.s.phase).toBe('preRoll');
  });
  it('останній гравець перемагає', () => { const g = start(2, 'b32'); g.give('p1', 'poltava'); g.P('p0').cash = 0; g.roll(1, 2); g.act('p0', { type: 'declareBankruptcy' }); expect(g.s).toMatchObject({ phase: 'over', winner: 'p1', endReason: 'lastStanding' }); expect(code(() => g.act('p1', { type: 'roll' }))).toBe('over'); });
  it('банкрутство іншого гравця через картку не зупиняє хід', () => {
    const g = start(); g.P('p1').cash = 50; topCard(g.s, 'gs04'); g.P('p0').pos = 39; g.roll(1, 2); expect(g.s.debts[0].debtor).toBe('p1'); g.act('p1', { type: 'declareBankruptcy' });
    expect(g.s.current).toBe('p0'); expect(g.s.phase).toBe('postRoll'); expect(g.P('p0').cash).toBe(15000 + 2000 + 50 + 200);
  });
});

describe('режим із таймером', () => {
  it('капітал: готівка + власність + будівлі + застави за заставною вартістю', () => {
    const g = start(3); g.give('p1', 'sumy', 'rivne', 'ternopil', 'lviv'); g.s.assets.sumy.level = 2; g.s.assets.lviv.mortgaged = true; finishByTime(g.s, g.rng);
    const f = g.b.properties, r = g.s.ranking![0];
    expect(r.player).toBe('p1'); expect(r.total).toBe(15000 + f.sumy.price + f.rivne.price + f.ternopil.price + 2 * f.sumy.houseCost + f.lviv.mortgage); expect(g.s.endReason).toBe('time');
  });
});

it('журнал відтворює баланси', () => { const g = start(); g.roll(1, 2); g.act('p0', { type: 'buy' }); g.act('p0', { type: 'mortgage', asset: 'poltava' }); expect(ledgerBalances(g.s)).toEqual(Object.fromEntries(g.s.players.map(p => [p.id, p.cash]))); });
it('публічний стан не містить колод і черги кроків', () => { const v = viewOf(start().s) as object; for (const k of ['decks', 'steps', 'ledger', 'events']) expect(v).not.toHaveProperty(k); });
