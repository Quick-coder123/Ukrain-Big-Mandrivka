/** Наскрізні перевірки в справжньому браузері. Запуск: npm run build && npm run test:e2e [-- назва]. */
import { createRequire } from 'node:module';
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdirSync, rmSync } from 'node:fs';
import { GameServer } from '../../server/network/server';
import { MemoryStore } from '../../server/persistence/memory-store';
import type { GameState } from '../../shared/types';
import { BOARDS } from '../../shared/config';
import { actorOf, legalActions } from '../../server/rules/queries';
import { find, saveOf } from '../fixture';

/* eslint-disable @typescript-eslint/no-explicit-any */
const { chromium } = createRequire(import.meta.url)('playwright') as any;
const OUT = new URL('../../test-results/', import.meta.url).pathname;
const only = process.argv[2];
const server = new GameServer({ store: new MemoryStore(), staticDir: 'dist/client', timing: { botMs: 300, graceMs: 1500 } });
const URL0 = `http://127.0.0.1:${await server.listen(0, '127.0.0.1')}/`;
// Окремий браузер на потік: програмний рендер не ділить один процес.
const launch = () => chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, PC = { viewport: { width: 1280, height: 800 } };

const ok = (cond: unknown, what: string): void => { if (!cond) throw new Error(what); };
const errors: string[] = [];
const scope = new AsyncLocalStorage<{ browser: any; open: Set<any> }>();
async function page(ctx: any, opts: { save?: string; speed?: number; path?: string; quality?: string; dialog?: 'accept' | 'dismiss' } = {}): Promise<any> {
  const w = scope.getStore()!, c = await w.browser.newContext({ serviceWorkers: 'block', ...ctx }), p = await c.newPage();
  w.open.add(c); c.on('close', () => w.open.delete(c));
  p.setDefaultTimeout(15000);
  if (opts.dialog) p.on('dialog', (d: any) => d[opts.dialog!]());
  p.on('pageerror', (e: Error) => errors.push(e.message));
  p.on('console', (m: any) => { if (m.type() === 'error' && !/WebSocket|ERR_INTERNET/.test(m.text())) errors.push(m.text()); });
  await c.addInitScript(([s, speed, quality]: any) => { if (location.protocol === 'about:' || sessionStorage.getItem('ready')) return; sessionStorage.setItem('ready', '1'); localStorage.setItem('mandrivka.settings', JSON.stringify({ state: { quality, speed }, version: 0 })); if (s) localStorage.setItem('mandrivka.local', s); }, [opts.save ?? null, opts.speed ?? 3, opts.quality ?? 'low']);
  await p.goto(URL0 + (opts.path ?? ''));
  return p;
}
const btn = (p: any, name: string | RegExp) => p.getByRole('button', { name }).first();
const saved = (p: any): Promise<GameState> => p.evaluate(() => JSON.parse(localStorage.getItem('mandrivka.local')!).state);
const resume = async (state: GameState, ctx: any = PC, o: any = {}) => { const p = await page(ctx, { save: saveOf(state, o.hide), ...o }); await btn(p, /Продовжити партію/).click(); await p.locator('.players').waitFor(); return p; };
const num = (s: string) => Number(s.replace(/[^\d−-]/g, '').replace('−', '-'));
const cashShown = async (p: any): Promise<number[]> => (await p.locator('.player-cash').allInnerTexts()).map(num);
const settle = async (p: any, f: (s: GameState) => boolean, what: string) => { for (let i = 0; i < 80; i++) { if (f(await saved(p))) return; await p.waitForTimeout(150); } throw new Error(what); };
const L = (s: GameState) => legalActions(s, BOARDS[s.options.boardId], actorOf(s)!);
/** Натискає доступні кнопки ходу, як гравець. */
async function step(p: any): Promise<void> {
  for (const n of ['Гаразд', 'Кинути кубики', 'Кинути на дубль', /^Придбати за/, 'Відмовитися', 'Пас', 'Відхилити', 'Завершити хід']) { const b = btn(p, n); if (await b.isVisible() && await b.isEnabled({ timeout: 400 }).catch(() => false)) { await b.click({ timeout: 4000 }).catch(() => undefined); return; } }
  await p.waitForTimeout(80);
}
const noScroll = async (p: any, where: string) => { const [a, b] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); ok(a <= b, `${where}: горизонтальне прокручування ${a} > ${b}`); };

const tests: Record<string, () => Promise<void>> = {
  async 'гра проти комп\'ютера: хід, збереження, продовження'() {
    const p = await page(PC);
    await btn(p, 'Проти комп\'ютера').click();
    await p.getByRole('slider', { name: 'Суперників' }).fill('1');
    await p.getByRole('radio', { name: 'Експертний' }).check({ force: true });
    await btn(p, 'Почати партію').click();
    const t = Date.now(); while (Date.now() - t < 35000 && (await saved(p).catch(() => null))?.turn !== 7) await step(p);
    const s = await saved(p); ok(s.turn >= 3, `Партія не просувається: хід ${s.turn}`); ok(s.players[1].bot?.difficulty === 'expert', 'Рівень бота не збережено');
    await p.reload(); await btn(p, /Продовжити партію/).click(); await p.locator('.players').waitFor();
    ok((await cashShown(p)).join() === (await saved(p)).players.map(x => x.cash).join(), 'Після перезапуску браузера баланси відрізняються');
    await btn(p, 'Вийти').click(); await btn(p, 'До головного меню').click(); await btn(p, /Продовжити партію/).waitFor();
  },
  async 'один пристрій: передавання з прихованими фінансами'() {
    const p = await page(PHONE);
    await btn(p, 'Разом на одному пристрої').click(); await p.getByText('Приховувати фінанси').click(); await btn(p, 'Почати партію').click();
    await p.getByText(/Передайте пристрій/).waitFor(); await btn(p, 'Це я').click();
    const shown = await p.locator('.player-cash').allInnerTexts(); ok(shown.filter((x: string) => /Приховано/.test(x)).length === 1, `Баланс суперника видно: ${shown}`);
    await btn(p, 'Кинути кубики').click(); await p.getByText('Передайте пристрій: Гравець 2').waitFor();
    ok(await p.locator('.handoff').evaluate((e: HTMLElement) => { const r = e.getBoundingClientRect(); return r.width >= innerWidth && r.height >= innerHeight; }), 'Екран передавання не закриває гру');
    await btn(p, 'Це я').click(); await btn(p, 'Кинути кубики').click();
    await settle(p, s => s.phase !== 'order' || s.orderPending.length > 0, 'Черговість не визначено');
  },
  async 'онлайн: кімната, посилання, чат, розрив, відновлення'() {
    const a = await page(PC), b = await page(PHONE);
    await btn(a, 'Створити онлайн-кімнату').click(); await a.getByRole('textbox', { name: 'Ваше ім\'я' }).fill('Господар'); await btn(a, 'Створити кімнату').click();
    const code = (await a.locator('.room-code').innerText()).trim(); ok(/^[A-Z2-9]{6}$/.test(code), `Код кімнати: ${code}`);
    await b.goto(`${URL0}?room=${code}`); await b.getByRole('textbox', { name: 'Ваше ім\'я' }).fill('Гість'); await btn(b, 'Приєднатися').click();
    await b.getByRole('radio', { name: 'Кавун' }).click(); await b.getByRole('textbox', { name: 'Повідомлення' }).fill('Вітаю!'); await btn(b, 'Надіслати').click(); await a.getByText('Вітаю!').waitFor();
    ok(await a.getByRole('radio', { name: /Кавун/ }).isDisabled(), 'Зайняту фішку можна обрати вдруге'); ok(await btn(a, 'Почати партію').isDisabled(), 'Старт доступний без готовності');
    await btn(b, 'Готовність').click(); await btn(a, 'Почати партію').click();
    await a.locator('.players').waitFor(); await b.locator('.players').waitFor();
    const play = async (n: number) => { const t = Date.now(); while (Date.now() - t < n) { await step(a); await step(b); } };
    await play(9000);
    await b.context().setOffline(true); await b.evaluate(() => dispatchEvent(new Event('offline'))); await b.goto('about:blank'); // вкладку закрито без мережі
    await a.getByText(/Не в мережі|Грає бот/).first().waitFor();
    await b.context().setOffline(false); await b.goto(URL0); await btn(b, /Повернутися в кімнату/).click(); await b.locator('.players').waitFor();
    await play(6000);
    for (let i = 0; i < 40 && (await cashShown(a)).join() !== (await cashShown(b)).join(); i++) await a.waitForTimeout(200);
    ok((await cashShown(a)).join() === (await cashShown(b)).join(), 'Клієнти бачать різні баланси');
  },
  async 'хмара: партія з ботами переживає закриття й інший пристрій'() {
    const s = find(2, x => x.phase === 'preRoll' && x.turn > 8 && x.turn < 40 && L(x).roll), a = await resume(s, PC);
    const id = await a.evaluate(() => JSON.parse(localStorage.getItem('mandrivka.local')!).id), sent = a.waitForResponse((r: any) => r.url().includes(`/api/saves/${id}`) && r.request().method() === 'PUT' && r.ok());
    await step(a); await sent; await a.waitForTimeout(6000);
    const last = await saved(a), key = await a.evaluate(() => localStorage.getItem('mandrivka.key')); await a.context().close(); // раптове закриття
    const no = await page(PHONE, { path: `#key=${key}`, dialog: 'dismiss' }); await btn(no, /Проти комп/).waitFor(); ok(await no.evaluate(() => localStorage.getItem('mandrivka.key')) !== key, 'Ключ прийнято без згоди'); await no.context().close();
    const b = await page(PHONE, { path: `#key=${key}`, dialog: 'accept' }); ok(!b.url().includes(key), 'Ключ лишився в адресі');
    await btn(b, /Продовжити партію, хід/).click(); await b.locator('.players').waitFor();
    const got = await saved(b); ok(got.version >= last.version - 8 && got.players[0].name === last.players[0].name, `Повернулася версія ${got.version}, була ${last.version}`);
    await btn(b, 'Меню').click().catch(() => undefined);
  },
  async 'хмара: список незавершених партій і налаштування'() {
    const s = find(2, x => x.phase === 'preRoll' && x.turn > 8 && L(x).roll), p = await page(PHONE, { save: saveOf(s) });
    await btn(p, /Продовжити партію/).waitFor();
    await btn(p, /проти комп/i).click(); await btn(p, /^Почати/).click(); await p.locator('.players').waitFor(); await p.waitForTimeout(1500);
    await p.reload(); await btn(p, /Усі незавершені партії: 2/).click();
    const d = p.getByRole('dialog', { name: 'Незавершені партії' }); await p.screenshot({ path: `${OUT}unfinished.png` });
    await d.getByRole('button', { name: 'Видалити' }).last().click(); await d.getByRole('button', { name: 'Видалити назавжди' }).click();
    ok(await d.getByRole('button', { name: 'Продовжити' }).count() === 1, 'Партію не видалено');
    await d.getByRole('button', { name: 'Продовжити' }).click(); await p.locator('.players').waitFor(); ok((await saved(p)).turn < 5, 'Відкрито не ту партію');
  },
  async 'партія без гравця зникає через 30 хвилин'() {
    const s = find(2, x => x.phase === 'preRoll' && x.turn > 8 && L(x).roll), old = (min: number) => JSON.stringify({ ...JSON.parse(saveOf(s)), id: 'old-game-01', at: Date.now() - min * 60000 });
    const a = await page(PHONE, { save: old(29) }); await btn(a, /Продовжити партію, хід/).waitFor(); await a.context().close();
    const b = await page(PHONE, { save: old(31) }); await btn(b, /Проти комп/).waitFor(); ok(!(await btn(b, /Продовжити партію/).isVisible()) && !(await b.evaluate(() => localStorage.getItem('mandrivka.local'))), 'Стара партія лишилася');
    await b.context().close();
  },
  async 'камера: свої кубики, потім фішка, чужий хід — усе поле'() {
    // Висоту камери над полем читаємо з самої сцени: що нижче, то ближчий план.
    const s = find(2, x => x.phase === 'preRoll' && x.turn > 8 && L(x).roll && !x.players.find(q => q.id === actorOf(x))!.inJail), me = actorOf(s)!;
    for (const [name, ctx] of [['phone', PHONE], ['pc', PC]] as const) {
      const p = await resume({ ...s, players: s.players.map(q => ({ ...q, bot: q.id === me ? null : q.bot ?? { difficulty: 'easy', style: 'builder' } })) } as GameState, ctx, { speed: 1 });
      const cam = (): Promise<{ y: number; whole: number; kind: string }> => p.evaluate(() => (window as any).__camera());
      await p.waitForFunction(() => (window as any).__camera, null, { timeout: 15000 }); await p.waitForTimeout(1500);
      await btn(p, 'Кинути кубики').click();
      await p.waitForFunction(() => (window as any).__camera().kind === 'dice'); await p.waitForTimeout(1900); const dice = await cam(); await p.screenshot({ path: `${OUT}camera-${name}-dice.png` });
      ok(dice.kind === 'dice' && dice.y < dice.whole * 0.6, `${name}: кубики не крупним планом (${JSON.stringify(dice)})`);
      await p.waitForFunction(() => (window as any).__camera().kind === 'token', null, { timeout: 15000 }); await p.waitForTimeout(900); const tok = await cam(); await p.screenshot({ path: `${OUT}camera-${name}-token.png` });
      ok(tok.y < tok.whole * 0.75, `${name}: камера не біля фішки`);
      // Кожен кадр: під час чужого кидка все нерухоме, а в переходах немає ривків.
      await p.evaluate(`window.__log = []; (function f() { const c = __camera(); __log.push({ t: performance.now(), r: c.rolling && c.kind === 'board', f: c.frame }); requestAnimationFrame(f); })()`);
      for (let i = 0; i < 200 && (await saved(p)).current === me; i++) await step(p);
      await p.waitForFunction(() => (window as any).__camera().kind === 'board'); await p.waitForTimeout(1500); await p.screenshot({ path: `${OUT}camera-${name}-other.png` });
      const far = await cam();
      await p.waitForFunction(() => (window as any).__log.some((x: any) => x.r) && !(window as any).__camera().rolling, null, { timeout: 15000 });
      const log: { t: number; r: boolean; f: number[] }[] = await p.evaluate(() => (window as any).__log), roll = log.filter(x => x.r), drift = Math.max(...[0, 1, 2, 3, 4].map(i => Math.max(...roll.map(x => x.f[i])) - Math.min(...roll.map(x => x.f[i])))), grow = Math.max(...[5, 6, 7, 8].map(i => Math.max(...roll.map(x => x.f[i])) - Math.min(...roll.map(x => x.f[i]))));
      // Швидкість між намальованими кадрами: за ривка вона стрибнула б до десятків висот поля за секунду.
      const drawn = log.filter((x, i) => !i || x.f[1] !== log[i - 1].f[1]), jump = Math.max(...drawn.slice(1).map((x, i) => Math.abs(x.f[1] - drawn[i].f[1]) / Math.max(33, x.t - drawn[i].t) * 1000 / far.whole));
      console.log(`   ${name}: кадрів чужого кидка ${roll.length}, зсув камери ${drift.toFixed(3)}, поля ${grow.toFixed(1)} px, найбільша швидкість ${jump.toFixed(2)} висоти/с`);
      ok(roll.length > 5 && drift < 0.25 && grow < 2, `${name}: камера рухається під час чужого кидка`); ok(jump < 3, `${name}: ривок камери`);
      ok(Math.abs(far.y - far.whole) < far.whole * 0.05, `${name}: на чужому ході видно не все поле`); await p.context().close();
    }
  },
  async 'аукціон: ставка й пас'() {
    const s = find(4, x => x.phase === 'auction' && x.turn > 8 && L(x).bid && x.auction!.bid > 0), p = await resume(s, PHONE), bid = L(s).minBid;
    await btn(p, 'Збільшити на 50 гривень').click(); await btn(p, 'Зробити ставку').click();
    await settle(p, x => x.events.some(e => e.type === 'bid' && e.amount === bid + 50 && e.seq > s.events.at(-1)!.seq), 'Ставку не прийнято');
  },
  async 'будівництво, продаж, застава, погашення'() {
    const s = find(6, x => x.phase === 'postRoll' && x.turn > 60 && L(x).build.length > 0 && L(x).mortgage.length > 0), p = await resume(s), me = s.current;
    await btn(p, 'Побудувати').click(); await p.getByRole('button', { name: /^(Будинок|Готель),/ }).first().click();
    await settle(p, x => x.events.some(e => e.type === 'built' && e.seq > s.events.at(-1)!.seq), 'Не побудовано');
    await p.getByRole('button', { name: /^Продати, / }).first().click(); await settle(p, x => x.events.some(e => e.type === 'sold' && e.seq > s.events.at(-1)!.seq), 'Не продано');
    await p.getByRole('radio', { name: 'Застава' }).check({ force: true }); await p.getByRole('button', { name: /^Заставити, / }).first().click();
    await settle(p, x => x.events.some(e => e.type === 'mortgaged' && e.seq > s.events.at(-1)!.seq), 'Не заставлено');
    await p.getByRole('button', { name: /^Погасити, / }).first().click(); await settle(p, x => x.events.some(e => e.type === 'unmortgaged' && e.seq > s.events.at(-1)!.seq), 'Не погашено');
    const now = await saved(p); await p.waitForTimeout(700); ok((await cashShown(p))[now.players.findIndex(x => x.id === me)] === now.players.find(x => x.id === me)!.cash, 'Баланс на екрані не збігається');
  },
  async 'торгівля між людьми: пропозиція, зустрічна, згода'() {
    const s = find(4, x => x.phase === 'postRoll' && x.current === x.players[0].id && L(x).trade && Object.values(x.assets).some(a => a.owner === x.players[0].id && !a.level), [0, 1]);
    const [A, B] = s.players, mine = Object.keys(s.assets).find(r => s.assets[r].owner === A.id && legalActions(s, BOARDS[s.options.boardId], A.id).mortgage.includes(r))!, p = await resume(s, PHONE);
    await btn(p, 'Запропонувати угоду').click(); await p.getByRole('radio', { name: B.name }).click();
    await p.locator('.trade-side').nth(0).getByRole('checkbox').and(p.locator(':enabled')).first().check(); await p.locator('.trade-side').nth(1).getByRole('spinbutton').fill('100'); await btn(p, 'Надіслати пропозицію').click();
    await btn(p, 'Зустрічна пропозиція').click(); await p.locator('.trade-side').nth(0).getByRole('spinbutton').fill('50'); await btn(p, 'Надіслати пропозицію').click();
    await btn(p, 'Прийняти').click(); await settle(p, x => x.events.some(e => e.type === 'tradeAccepted' && e.offer.round === 2 && e.seq > s.events.at(-1)!.seq), 'Угоду не укладено');
    ok(mine, 'Немає об\'єкта для обміну');
  },
  async 'в\'язниця: вихід за карткою'() {
    const s = find(4, x => x.phase === 'preRoll' && L(x).useJailCard && L(x).payJail), p = await resume(s, PHONE);
    ok(await btn(p, /^Сплатити 500/).isVisible(), 'Немає сплати штрафу'); await btn(p, '«Квиток на волю»').click();
    await settle(p, x => x.events.some(e => e.type === 'freed' && e.how === 'card' && e.seq > s.events.at(-1)!.seq), 'Картка не звільнила');
  },
  async 'банкрутство й підсумки партії'() {
    const s = find(3, x => x.phase === 'debt' && L(x).bankrupt && x.players.filter(q => !q.bankrupt).length === 2), p = await resume(s, PHONE);
    await btn(p, 'Оголосити банкрутство').click(); await btn(p, 'Так, вийти з гри').click(); await p.getByText(/^Перемагає/).waitFor({ timeout: 15000 });
    await p.waitForTimeout(800);
    const left = await p.evaluate(async () => (await (await fetch('/api/me', { headers: { authorization: `Bearer ${localStorage.getItem('mandrivka.key')}` } })).json()).saves.length); ok(left === 0, 'Завершена партія лишилася серед незавершених');
    await noScroll(p, 'Підсумки'); await btn(p, 'Зіграти ще раз').click(); await btn(p, 'Кинути кубики').waitFor();
  },
  async 'автопартія 8 ботів: показ не відстає від стану'() {
    const s = find(8, x => x.phase === 'preRoll' && x.turn > 60, []), p = await resume(s, PC);
    // Дванадцять дій без жодної паузи понад 12 с: темп залежить від подій, а зупинка — це помилка.
    for (let v = s.version, t = Date.now(); v < s.version + 12; await p.waitForTimeout(200)) { const x = await saved(p); if (x.version > v) { v = x.version; t = Date.now(); } ok(Date.now() - t < 12000, `Партія стоїть: хід ${x.turn}, дій ${v - s.version}`); }
    for (let i = 0; i < 100; i++) { const [c, st] = [await cashShown(p), await saved(p)]; if (c.join() === st.players.map(q => q.cash).join()) return; await p.waitForTimeout(60); }
    throw new Error('Баланси на екрані не сходяться зі станом');
  },
  async 'налаштування: окрема гучність і графіка зберігаються'() {
    const p = await page(PHONE); await btn(p, 'Налаштування').click(); await p.getByRole('slider', { name: 'Музика' }).fill('0.2'); await p.getByRole('slider', { name: 'Ефекти' }).fill('0.9');
    await p.getByRole('radio', { name: 'Графіка' }).check({ force: true }); await p.getByRole('radio', { name: 'Середня' }).check({ force: true }); await p.reload();
    const s = await p.evaluate(() => JSON.parse(localStorage.getItem('mandrivka.settings')!).state); ok(s.music === 0.2 && s.effects === 0.9 && s.quality === 'medium', JSON.stringify(s));
  },
  async 'без WebGL гра лишається робочою'() {
    const s = find(4, x => x.phase === 'preRoll' && x.turn > 10 && L(x).roll), c = { ...PC }, p = await page(c, { save: saveOf(s) });
    await p.context().addInitScript(() => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, t: string, ...a: any[]) { return /webgl/.test(t) ? null : (g as any).call(this, t, ...a); } as any; });
    await p.reload(); await btn(p, /Продовжити партію/).click(); await p.getByText('Пристрій не підтримує 3D').waitFor(); await btn(p, 'Кинути').click(); await settle(p, x => x.version > s.version, 'Хід не виконано');
  },
  ...Object.fromEntries(['320x568', '360x740', '844x390', '768x1024', '1024x768', '1366x768', '1920x1080'].map(part => [`екран ${part}: усе вміщується`, async () => {
    const states = { play: find(8, x => x.phase === 'preRoll' && x.turn > 80 && L(x).build.length + L(x).sellGroup.length > 0), auction: find(4, x => x.phase === 'auction' && x.turn > 12 && L(x).bid) };
    const sizes: [string, any][] = [['320x568', { viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true }], ['360x740', { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true }], ['844x390', { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true }], ['768x1024', { viewport: { width: 768, height: 1024 }, hasTouch: true }], ['1024x768', { viewport: { width: 1024, height: 768 } }], ['1366x768', { viewport: { width: 1366, height: 768 } }], ['1920x1080', { viewport: { width: 1920, height: 1080 } }]];
    const one = async ([name, ctx]: [string, any]) => {
      const m = await page(ctx); await noScroll(m, `${name} меню`); await m.screenshot({ path: `${OUT}${name}-menu.png` });
      for (const b of ['Проти комп\'ютера', 'Створити онлайн-кімнату', 'Приєднатися за кодом']) { await btn(m, b).click(); await noScroll(m, `${name} ${b}`); if (b.startsWith('Проти')) await m.screenshot({ path: `${OUT}${name}-create.png` }); await btn(m, 'Назад').click(); }
      await m.context().close();
      for (const [k, s] of Object.entries(states)) {
        const p = await resume(s, ctx); await p.waitForTimeout(1500); await noScroll(p, `${name} ${k}`);
        const small = await p.evaluate(() => [...document.querySelectorAll<HTMLElement>('.g-actions button, .g-tools button')].filter(e => e.offsetParent).map(e => ({ t: e.innerText || e.ariaLabel, r: e.getBoundingClientRect() })).filter(x => x.r.height < 40 || x.r.width < 36 || x.r.left < 0 || x.r.right > innerWidth + 1).map(x => `${x.t} ${Math.round(x.r.width)}×${Math.round(x.r.height)} @${Math.round(x.r.left)}`));
        ok(!small.length, `${name} ${k}: замалі або обрізані кнопки: ${small.join('; ')}`);
        const board = await p.locator('.g-board').boundingBox(); ok(Math.min(board.width, board.height) >= Math.min(ctx.viewport.width, ctx.viewport.height) * 0.42, `${name} ${k}: полю лишилося ${Math.round(board.width)}×${Math.round(board.height)}`);
        await p.screenshot({ path: `${OUT}${name}-${k}.png` });
        if (k === 'play') { for (const d of ['Власність', 'Фінансова статистика', 'Налаштування']) { await btn(p, d).click(); await p.locator('dialog[open]').waitFor(); await noScroll(p, `${name} ${d}`); ok(await p.locator('.sheet-body').evaluate((e: HTMLElement) => e.scrollWidth <= e.clientWidth + 1), `${name} ${d}: вміст ширший за вікно`); if (d !== 'Налаштування') await p.screenshot({ path: `${OUT}${name}-${d === 'Власність' ? 'assets' : 'stats'}.png` }); await btn(p, 'Закрити').click(); } }
        await p.context().close();
      }
    };
    for (const z of sizes) if (z[0] === part) await one(z);
  }])),
  async 'продуктивність: обсяг сцени на 8 гравців і витоки'() {
    const s = find(8, x => x.phase === 'preRoll' && x.turn > 110);
    for (const [q, ctx, maxCalls, maxTri] of [['low', PHONE, 140, 90000], ['high', PC, 320, 400000]] as const) {
      const p = await resume(s, ctx, { quality: q }); await p.waitForFunction(() => (window as any).__render?.render.triangles > 5000, null, { timeout: 25000 }); await p.waitForTimeout(q === 'high' ? 4000 : 1500);
      const r = await p.evaluate(() => { const i = (window as any).__render; return { calls: i.render.calls, tri: i.render.triangles, tex: i.memory.textures, geo: i.memory.geometries }; });
      console.log(`   ${q}: викликів ${r.calls}, трикутників ${r.tri}, текстур ${r.tex}, геометрій ${r.geo}`);
      ok(r.calls <= maxCalls && r.tri <= maxTri, `Сцена завелика: ${JSON.stringify(r)}`); await p.context().close();
    }
  },
};

rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true });
let failed = 0;
const list = Object.entries(tests).filter(([n]) => !only || new RegExp(only).test(n));
const work = async () => {
  const w = { browser: await launch(), open: new Set<any>() };
  await scope.run(w, async () => {
    for (let t = list.shift(); t; t = list.shift()) {
      const at = Date.now();
      try { await t[1](); console.log(`✓ ${t[0]} (${((Date.now() - at) / 1000).toFixed(1)} с)`); }
      catch (e) { failed++; await [...w.open].at(-1)?.pages()[0]?.screenshot({ path: `${OUT}fail-${failed}.png` }).catch(() => undefined); console.log(`✗ ${t[0]} → fail-${failed}.png\n   ${(e as Error).message.slice(0, 500)}`); }
      for (const c of [...w.open]) await c.close();
    }
  });
  await w.browser.close();
};
await Promise.all([work(), work()]);
if (errors.length) { failed++; console.log('Помилки в консолі браузера:\n', [...new Set(errors)].slice(0, 10).join('\n ')); }
await server.close();
console.log(failed ? `Не пройдено: ${failed}` : 'Усі наскрізні перевірки пройдено');
process.exit(failed ? 1 : 0);
