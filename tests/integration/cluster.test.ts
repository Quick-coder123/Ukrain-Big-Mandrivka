import { afterEach, describe, expect, it } from 'vitest';
import { gzipSync } from 'node:zlib';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GameServer } from '../../server/network/server';
import { FileStore } from '../../server/persistence/file-store';
import { MemoryStore } from '../../server/persistence/memory-store';
import { PostgresStore } from '../../server/persistence/postgres-store';
import { Conflict, type Store } from '../../server/persistence/store';
import { createGame } from '../../server/game-engine/engine';
import { actorOf } from '../../server/rules/queries';
import { decide } from '../../server/bots/bot';
import { seededRng } from '../../server/game-engine/rng';
import { TestClient, settings } from '../client';

const PG = process.env.TEST_DATABASE_URL;
let open: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const f of open.reverse()) await f(); open = []; });
async function boot(store: Store, o: Partial<ConstructorParameters<typeof GameServer>[0]> = {}) {
  const s = new GameServer({ store, timing: { botMs: 5, graceMs: 80 }, pollMs: 40, rate: [1e6, 1e6], ...o }), port = await s.listen(0, '127.0.0.1');
  let done = false; const stop = async () => { if (!done) { done = true; await s.close(); } };
  open.push(stop);
  return { stop, http: `http://127.0.0.1:${port}`, client: async () => { const c = await new TestClient(`ws://127.0.0.1:${port}/ws`).open(); open.push(async () => c.ws.terminate()); return c; } };
}
const key = (c: string) => c.repeat(43);
/** Два процеси над одним сховищем: гравці кімнати сидять на різних. */
async function pair(mk: () => Store, o = {}) {
  const x = await boot(mk()), y = await boot(mk()), a = await x.client(), b = await y.client();
  await a.ask({ t: 'create', name: 'Оля', settings: settings({ seats: 3, ...o }), key: key('a') }, 'welcome');
  await b.ask({ t: 'join', code: a.code, name: 'Ігор', key: key('b') }, 'welcome');
  return { x, y, a, b };
}
async function begin(a: TestClient, b: TestClient) { b.send({ t: 'ready', ready: true }); await a.until(c => !!c.room!.seats[1]?.ready); a.send({ t: 'start' }); await Promise.all([a, b].map(c => c.until(z => !!z.view))); }
async function play(cs: TestClient[], n: number) {
  for (let i = 0; i < n && cs[0].view!.phase !== 'over'; i++) {
    const p = cs.find(c => c.seat === actorOf(cs[0].view!));
    if (!p) { const v = cs[0].view!.version; await cs[0].until(c => c.view!.version > v); } // хід бота
    else { const r = await p.act(decide(p.view!, p.seat, { difficulty: 'hard', style: 'builder' }, seededRng(i))); if (!r.ok && r.code !== 'stale') throw new Error(r.code); }
    const v = Math.max(...cs.map(c => c.view!.version)); await Promise.all(cs.map(c => c.until(z => z.view!.version >= v)));
  }
}
const mem = () => { const s = new MemoryStore(true); return () => s; };
const kinds: [string, () => () => Store][] = [['пам\'ять', mem], ...(PG ? [['PostgreSQL', () => () => new PostgresStore(PG)] as [string, () => () => Store]] : [])];

describe.each(kinds)('кілька процесів, %s', (_n, make) => {
  it('лобі, чат і хід бачать усі; стан однаковий; ходи ботів не дублюються', async () => {
    const { a, b } = await pair(make());
    await a.until(c => c.room!.seats.length === 2 && c.room!.seats[1].online); expect(b.room!.seats[0].online).toBe(true);
    b.send({ t: 'chat', text: 'Привіт' }); await a.until(c => c.msgs.some(m => m.t === 'chat' && m.line.text === 'Привіт'));
    a.send({ t: 'addBot', difficulty: 'hard' }); await b.until(c => c.room!.seats.length === 3);
    await begin(a, b); await play([a, b], 120);
    const v = Math.max(a.view!.version, b.view!.version); await Promise.all([a, b].map(c => c.until(z => z.view!.version >= v)));
    if (a.view!.version === b.view!.version) { expect(a.view).toEqual(b.view); expect(a.ledger).toEqual(b.ledger); }
    for (const c of [a, b]) { expect(c.events.map(e => e.seq)).toEqual(c.events.map((_, i) => i + 1)); expect(c.ledger.map(t => t.id)).toEqual(c.ledger.map((_, i) => i + 1)); }
  });
  it('повернення на інший процес за ключем: той самий стан, старе з\'єднання витіснено', async () => {
    const { a, b, x } = await pair(make()); await begin(a, b); await play([a, b], 6);
    const gone = new Promise<number>(ok => b.ws.once('close', ok)), again = await x.client();
    await again.ask({ t: 'resume', code: a.code, secret: key('b') }, 'sync');
    expect(again.seat).toBe(b.seat); expect(again.view).toEqual(b.view); expect(await gone).toBe(4000);
    await play([a, again], 6); expect(a.view).toEqual(again.view); expect(a.room!.seats[1].online).toBe(true);
  });
  it('зник на одному процесі — бот замінює на іншому, після повернення місце звільняється', async () => {
    const { a, b, y } = await pair(make(), { onDisconnect: 'bot' }); await begin(a, b);
    await b.drop(); await a.until(c => c.room!.seats[1].replaced);
    const back = await y.client(); await back.ask({ t: 'join', code: a.code, name: 'Ігор', key: key('b') }, 'sync');
    expect(back.seat).toBe(b.seat); await a.until(c => !c.room!.seats[1].replaced && c.room!.seats[1].online);
  });
  it('усі вийшли, процеси зникли: партію знайдено за ключем і продовжено', async () => {
    const mk = make(), { a, b, x, y } = await pair(mk); await begin(a, b); await play([a, b], 8); const before = a.view;
    await x.stop(); await y.stop();
    const z = await boot(mk()), me = await (await fetch(`${z.http}/api/me`, { headers: { authorization: `Bearer ${key('a')}` } })).json() as { rooms: { code: string; names: string[] }[] };
    expect(me.rooms.find(r => r.code === a.code)?.names).toEqual(['Оля', 'Ігор']);
    const c = await z.client(); await c.ask({ t: 'resume', code: a.code, secret: key('a') }, 'sync'); expect(c.view).toEqual(before);
  });
  it('запис зі старою версією відхиляється', async () => {
    const mk = make(), { a } = await pair(mk), s = mk(); const r = (await s.load(a.code))!;
    await expect(s.save({ ...r })).rejects.toBeInstanceOf(Conflict); await expect(s.save({ ...r, rev: r.rev + 2 })).rejects.toBeInstanceOf(Conflict);
    if (s instanceof PostgresStore) await s.close();
  });
});

describe('ліміт часу на рішення спільний для процесів', () => {
  it('залишок часу однаковий', async () => {
    const { a, b } = await pair(mem(), { turnSeconds: 45 }); await begin(a, b); expect(a.room!.decisionLeft).toBeGreaterThan(40000);
    await play([a, b], 1); expect(Math.abs(a.room!.decisionLeft! - b.room!.decisionLeft!)).toBeLessThan(1500);
  });
  it('клієнт дізнається, коли змінити з\'єднання', async () => {
    const x = await boot(new MemoryStore(), { connectionMs: 240000 }), a = await x.client();
    expect(await a.ask({ t: 'create', name: 'Я', settings: settings() }, 'welcome')).toMatchObject({ ttl: 240000 });
  });
});

const stores: [string, () => Promise<Store>][] = [['пам\'ять', async () => new MemoryStore()], ['файли', async () => new FileStore(await mkdtemp(join(tmpdir(), 'mandrivka-')))], ...(PG ? [['PostgreSQL', async () => new PostgresStore(PG)] as [string, () => Promise<Store>]] : [])];
describe.each(stores)('партії та налаштування, %s', (_n, make) => {
  it('зберігає, віддає лише власникові, не затирає новішу, прибирає завершену', async () => {
    const srv = await boot(await make()), k = [...Array(43)].map(() => 'abcdefghjk'[Math.floor(Math.random() * 10)]).join('');
    const call = (m: string, p: string, body?: BodyInit, who = k) => fetch(`${srv.http}/api/${p}`, { method: m, body, headers: { authorization: `Bearer ${who}` } });
    const st = createGame({ boardId: 'b32', startingCash: 12000, timeLimitMin: 0 }, [{ name: 'Я', token: 'tryzub', color: '#111111', bot: null }, { name: 'Бот', token: 'kalyna', color: '#222222', bot: { difficulty: 'easy', style: 'builder' } }], seededRng(1));
    const save = (version: number, id = 'game-0001') => gzipSync(JSON.stringify({ v: 1, id, at: 1, elapsed: 0, hideFinance: false, state: { ...st, version } }));
    expect((await call('PUT', 'saves/game-0001', save(5))).status).toBe(204); expect((await call('PUT', 'saves/game-0001', save(3))).status).toBe(204);
    expect((await (await call('GET', 'saves/game-0001')).json() as { state: { version: number } }).state.version).toBe(5);
    expect((await call('GET', 'saves/game-0001', undefined, key('z'))).status).toBe(404); expect((await fetch(`${srv.http}/api/me`)).status).toBe(401);
    expect((await call('PUT', 'saves/game-0002', save(1))).status).toBe(400); expect((await call('PUT', 'saves/game-0001', 'сміття')).status).toBe(400);
    const good = { at: 100, settings: { music: 0.2, name: 'Я', speed: 3, rules: settings() } };
    expect((await call('PUT', 'settings', JSON.stringify(good))).status).toBe(204); expect((await call('PUT', 'settings', JSON.stringify({ at: 50, settings: { music: 1 } }))).status).toBe(204);
    expect((await call('PUT', 'settings', JSON.stringify({ at: 200, settings: { music: 9 } }))).status).toBe(400);
    const me = await (await call('GET', 'me')).json(); expect(me).toMatchObject({ settings: good.settings, settingsAt: 100, saves: [{ id: 'game-0001', version: 5, names: ['Я', 'Бот'], humans: 1 }], rooms: [] });
    expect((await call('DELETE', 'saves/game-0001')).status).toBe(204); expect((await (await call('GET', 'me')).json() as { saves: unknown[] }).saves).toEqual([]);
  });
});
describe.each(stores)('партія без гравців видаляється, %s', (_n, make) => {
  it('кімната з гравцем лишається, порожня зникає через заданий час після виходу', async () => {
    const st = await make(), srv = await boot(st, { emptyMs: 500 }), a = await srv.client(), k = [...Array(43)].map(() => 'abcdefghjk'[Math.floor(Math.random() * 10)]).join('');
    const me = async () => await (await fetch(`${srv.http}/api/me`, { headers: { authorization: `Bearer ${k}` } })).json() as { rooms: unknown[] };
    await a.ask({ t: 'create', name: 'Я', settings: settings({ seats: 2, onDisconnect: 'wait' }), key: k }, 'welcome');
    a.send({ t: 'ready', ready: true }); a.send({ t: 'addBot', difficulty: 'easy' }); await a.until(c => c.room!.seats.length === 2); a.send({ t: 'start' }); await a.until(c => !!c.view);
    await new Promise(r => setTimeout(r, 900)); expect((await me()).rooms).toHaveLength(1); // гравець думає довше за межу
    await a.drop(); await new Promise(r => setTimeout(r, 260)); const b = await srv.client(); await b.ask({ t: 'resume', code: a.code, secret: k }, 'sync'); // встиг повернутися
    await b.drop(); await new Promise(r => setTimeout(r, 1000)); expect((await me()).rooms).toHaveLength(0); expect(await st.exists(a.code)).toBe(false);
    const c = await srv.client(); expect(await c.ask({ t: 'resume', code: a.code, secret: k }, 'error')).toMatchObject({ code: 'no_room' });
  });
  it('збережена партія зникає, якщо її ніхто не підтверджує', async () => {
    const s = await make(), o = Math.random().toString(16).slice(2).padEnd(64, '0'), one = (id: string) => ({ id, version: 1, turn: 1, names: ['Я'], humans: 1, at: Date.now() });
    await s.init(); await s.profiles.putSave(o, one('stale-0001'), Buffer.from('x')); await new Promise(r => setTimeout(r, 350)); await s.profiles.putSave(o, one('fresh-0001'), Buffer.from('y'));
    await s.prune(200, []); expect((await s.profiles.me(o)).saves.map(x => x.id)).toEqual(['fresh-0001']); await s.close();
  });
});
it('спільна база: кімнату видалив один процес, другий із нею в пам\'яті не відновлює її', async () => {
  const mk = mem()(), x = await boot(mk, { emptyMs: 400 }), y = await boot(mk, { emptyMs: 400 }), a = await x.client(); await a.ask({ t: 'create', name: 'Я', settings: settings(), key: key('q') }, 'welcome');
  await a.drop(); await new Promise(r => setTimeout(r, 700)); await fetch(`${y.http}/api/cleanup`); expect(await mk.exists(a.code)).toBe(false);
  const c = await x.client(); expect(await c.ask({ t: 'join', code: a.code, name: 'Я', key: key('q') }, 'error')).toMatchObject({ code: 'no_room' }); expect(await mk.exists(a.code)).toBe(false);
});
