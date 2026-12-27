import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GameServer } from '../../server/network/server';
import { MemoryStore } from '../../server/persistence/memory-store';
import { FileStore } from '../../server/persistence/file-store';
import { PostgresStore } from '../../server/persistence/postgres-store';
import type { Store } from '../../server/persistence/store';
import { actorOf } from '../../server/rules/queries';
import { decide } from '../../server/bots/bot';
import { seededRng } from '../../server/game-engine/rng';
import type { BotStyle } from '../../shared/types';
import { TestClient, settings } from '../client';

let open: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const f of open.reverse()) await f(); open = []; });
async function boot(store: Store = new MemoryStore(), timing = { botMs: 5, graceMs: 60 }, rate?: [number, number]) {
  const s = new GameServer({ store, timing, rate }), port = await s.listen(0, '127.0.0.1');
  let done = false; const stop = async () => { if (!done) { done = true; await s.close(); } };
  open.push(stop);
  const url = `ws://127.0.0.1:${port}/ws`;
  return { s, port, url, stop, client: async () => { const c = await new TestClient(url).open(); open.push(async () => c.ws.terminate()); return c; } };
}
async function table(srv: Awaited<ReturnType<typeof boot>>, n: number, o = {}) {
  const cs = [await srv.client()];
  await cs[0].ask({ t: 'create', name: 'Господар', settings: settings({ seats: n, ...o }) }, 'welcome');
  for (let i = 1; i < n; i++) { const c = await srv.client(); await c.ask({ t: 'join', code: cs[0].code, name: `Гість ${i}` }, 'welcome'); c.send({ t: 'ready', ready: true }); cs.push(c); }
  await cs[0].until(c => c.room!.seats.length === n && c.room!.seats.every(s => s.ready));
  cs[0].send({ t: 'start' });
  await Promise.all(cs.map(c => c.until(x => !!x.view)));
  return cs;
}
const active = (cs: TestClient[]) => cs.find(c => c.seat === actorOf(cs[0].view!))!;
const err = (m: unknown) => (m as { code: string }).code;

describe('кімната', () => {
  it('код, фішки, готовність, правила господаря', async () => {
    const srv = await boot(), a = await srv.client(), b = await srv.client();
    await a.ask({ t: 'create', name: 'Оля', settings: settings({ seats: 2 }) }, 'welcome');
    expect(a.code).toMatch(/^[A-Z2-9]{6}$/);
    await b.ask({ t: 'join', code: a.code.toLowerCase(), name: 'Оля' }, 'welcome');
    expect(b.room!.seats.map(s => s.name)).toEqual(['Оля', 'Оля 2']);
    expect(err(await b.ask({ t: 'token', token: a.room!.seats[0].token }, 'error'))).toBe('token_taken');
    expect(err(await b.ask({ t: 'start' }, 'error'))).toBe('not_host');
    expect(err(await a.ask({ t: 'start' }, 'error'))).toBe('not_ready');
    b.send({ t: 'ready', ready: true }); await a.until(c => c.room!.seats[1]?.ready);
    a.send({ t: 'settings', settings: settings({ seats: 3, onDisconnect: 'bot' }) }); await a.until(c => c.room!.settings.seats === 3 && !c.room!.seats[1].ready);
    const x = await srv.client(); expect(err(await x.ask({ t: 'join', code: 'ZZZZZZ', name: 'Х' }, 'error'))).toBe('no_room');
    expect(JSON.stringify(b.msgs)).not.toContain('secretHash');
  });
  it('повна кімната й партія, що вже триває, закриті для входу', async () => {
    const srv = await boot(), cs = await table(srv, 2), x = await srv.client();
    expect(err(await x.ask({ t: 'join', code: cs[0].code, name: 'Х' }, 'error'))).toBe('started');
    expect(err(await x.ask({ t: 'resume', code: cs[0].code, secret: 'x'.repeat(32) }, 'error'))).toBe('denied');
  });
  it('чат', async () => { const srv = await boot(), cs = await table(srv, 2); cs[0].send({ t: 'chat', text: 'Вітаю!' }); await cs[1].until(c => c.msgs.some(m => m.t === 'chat' && m.line.text === 'Вітаю!')); });
});

describe('авторитетність сервера', () => {
  it('відкидає підроблені поля, чужий хід і застарілу версію', async () => {
    const srv = await boot(), cs = await table(srv, 2), me = active(cs), other = cs.find(c => c !== me)!;
    expect(err(await me.ask({ t: 'action', id: 'fake-dice-1', version: me.view!.version, action: { type: 'roll', dice: [6, 6] } }, 'error'))).toBe('bad_message');
    expect(err(await me.ask({ t: 'action', id: 'fake-bid-01', version: me.view!.version, action: { type: 'bid', amount: -100 } }, 'error'))).toBe('bad_message');
    expect(await other.act({ type: 'rollOrder' })).toMatchObject({ ok: false, code: 'not_your_turn' });
    expect(await me.act({ type: 'rollOrder' }, 'stale-0001', 999)).toMatchObject({ ok: false, code: 'stale' });
    for (const k of ['"decks"', '"steps"']) expect(JSON.stringify(me.msgs)).not.toContain(k);
  });
  it('повторний запит не виконується двічі', async () => {
    const srv = await boot(), cs = await table(srv, 2);
    while (cs[0].view!.phase === 'order') await active(cs).act({ type: 'rollOrder' }).then(() => cs[0].until(c => c.view!.version === Math.max(...cs.map(x => x.view!.version))));
    for (let i = 0; i < 60 && cs[0].view!.phase !== 'buy'; i++) {
      const p = active(cs), t = p.view!.phase; await p.act(t === 'preRoll' ? { type: 'roll' } : t === 'postRoll' ? { type: 'endTurn' } : { type: 'decline' });
      await Promise.all(cs.map(c => c.until(x => x.view!.version === p.view!.version)));
    }
    const p = active(cs), v = p.view!.version, cash = p.view!.players.find(x => x.id === p.seat)!.cash;
    p.send({ t: 'action', id: 'double-buy-1', version: v, action: { type: 'buy' } });
    expect(await p.act({ type: 'buy' }, 'double-buy-1', v)).toMatchObject({ ok: true });
    await p.until(c => c.msgs.filter(m => m.t === 'ack' && m.id === 'double-buy-1').length === 2);
    const buys = p.ledger.filter(t => t.kind === 'purchase' && t.from === p.seat); expect(buys).toHaveLength(1);
    expect(p.view!.players.find(x => x.id === p.seat)!.cash).toBe(cash - buys[0].amount);
  });
  it('обмежує частоту запитів і розмір повідомлень', async () => {
    const srv = await boot(), c = await srv.client(); for (let i = 0; i < 80; i++) c.send({ t: 'ping' });
    await c.until(x => x.msgs.some(m => m.t === 'error' && m.code === 'rate'));
    const d = await srv.client(), closed = new Promise(ok => d.ws.once('close', ok)); d.ws.send('x'.repeat(20000)); await closed;
  });
});

describe('перепідключення', () => {
  it('повний стан після втрати з\'єднання та після перезапуску сервера', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mandrivka-')), srv = await boot(new FileStore(dir)), cs = await table(srv, 2);
    for (let i = 0; i < 2; i++) { const p = active(cs); await p.act({ type: 'rollOrder' }); await Promise.all(cs.map(c => c.until(x => x.view!.version === p.view!.version))); }
    const before = cs[0].view!, ledger = cs[0].ledger;
    await cs[1].drop();
    const back = await srv.client(); await back.ask({ t: 'resume', code: cs[1].code, secret: cs[1].secret }, 'sync');
    expect(back.view).toEqual(before); expect(back.ledger).toEqual(ledger);
    await srv.stop();
    const again = await boot(new FileStore(dir)), c = await again.client(); await c.ask({ t: 'resume', code: cs[0].code, secret: cs[0].secret }, 'sync');
    expect(c.view).toEqual(before); expect(c.seat).toBe(cs[0].seat);
  });
  it('бот підміняє гравця після паузи й повертає місце', async () => {
    const srv = await boot(), cs = await table(srv, 2, { onDisconnect: 'bot' });
    await cs[1].drop(); await cs[0].until(c => c.room!.seats[1].replaced);
    if (actorOf(cs[0].view!) === cs[0].seat) await cs[0].act({ type: 'rollOrder' });
    await cs[0].until(c => c.events.some(e => e.type === 'orderRoll' && e.player === cs[1].seat));
    const back = await srv.client(); await back.ask({ t: 'resume', code: cs[1].code, secret: cs[1].secret }, 'sync'); expect(back.room!.seats[1].replaced).toBe(false);
  });
  it('голосування за бота; вихід із партії', async () => {
    const srv = await boot(), cs = await table(srv, 3, { onDisconnect: 'vote' });
    await cs[2].drop(); await cs[0].until(c => !c.room!.seats[2].online);
    cs[0].send({ t: 'voteBot', seat: cs[2].seat }); await cs[1].until(c => c.room!.seats[2].votes === 1); expect(cs[1].room!.seats[2].replaced).toBe(false);
    cs[1].send({ t: 'voteBot', seat: cs[2].seat }); await cs[0].until(c => c.room!.seats[2].replaced);
    cs[1].send({ t: 'leave' }); await cs[0].until(c => c.room!.seats[1].replaced);
  });
});

/** Усі клієнти грають рішеннями ботів, але через мережевий протокол. */
async function playOut(cs: TestClient[], limit = 1500) {
  const st: BotStyle[] = ['aggressive', 'builder', 'trader', 'cautious'], lat: number[] = [];
  for (let i = 0; i < limit && cs[0].view!.phase !== 'over'; i++) {
    const p = active(cs), t = performance.now();
    const r = await p.act(decide(p.view!, p.seat, { difficulty: 'hard', style: st[cs.indexOf(p) % 4] }, seededRng(i)));
    if (!r.ok) throw new Error(`${r.code}: ${r.message}`);
    lat.push(performance.now() - t);
    await Promise.all(cs.map(c => c.until(x => x.view!.version >= p.view!.version)));
  }
  return lat.sort((a, b) => a - b);
}
it('8 гравців одночасно: однаковий стан у всіх, швидкі відповіді', async () => {
  const srv = await boot(new MemoryStore(), undefined, [1e6, 1e6]), cs = await table(srv, 8);
  expect(cs[0].view!.options.boardId).toBe('b44');
  const lat = await playOut(cs, 700);
  for (const c of cs) { expect(c.view).toEqual(cs[0].view); expect(c.ledger.map(t => t.id)).toEqual(cs[0].ledger.map((_, i) => i + 1)); expect(c.events.at(-1)!.seq).toBe(c.events.length); }
  console.log(`8 гравців: ${lat.length} дій, медіана ${lat[lat.length >> 1].toFixed(1)} мс, 99 % ${lat[Math.floor(lat.length * 0.99)].toFixed(1)} мс`);
  expect(lat[Math.floor(lat.length * 0.95)]).toBeLessThan(150);
}, 60000);
it('партія з ботами на сервері доходить до кінця', async () => {
  const srv = await boot(new MemoryStore(), { botMs: 0, graceMs: 50 }, [1e6, 1e6]), a = await srv.client(); await a.ask({ t: 'create', name: 'Я', settings: settings({ seats: 2, onDisconnect: 'bot' }) }, 'welcome');
  a.send({ t: 'addBot', difficulty: 'expert' }); await a.until(c => c.room!.seats.length === 2); a.send({ t: 'start' }); await a.until(c => !!c.view);
  for (let i = 0; i < 6000 && a.view!.phase !== 'over'; i++) {
    if (actorOf(a.view!) === a.seat) await a.act(decide(a.view!, a.seat, { difficulty: 'normal', style: 'aggressive' }, seededRng(i)));
    else await a.until(c => c.view!.phase === 'over' || actorOf(c.view!) === c.seat, 20000);
  }
  expect(a.view!.phase).toBe('over'); expect(a.room!.status).toBe('over'); expect(a.view!.ranking).toHaveLength(2);
}, 120000);

it.skipIf(!process.env.TEST_DATABASE_URL)('PostgreSQL: збереження, відновлення, результат', async () => {
  const url = process.env.TEST_DATABASE_URL!, srv = await boot(new PostgresStore(url)), cs = await table(srv, 2);
  await active(cs).act({ type: 'rollOrder' }); const v = Math.max(...cs.map(c => c.view!.version)); await Promise.all(cs.map(c => c.until(x => x.view!.version === v)));
  const before = cs[0].view; await srv.stop();
  const again = await boot(new PostgresStore(url)), c = await again.client(); await c.ask({ t: 'resume', code: cs[0].code, secret: cs[0].secret }, 'sync'); expect(c.view).toEqual(before);
});
