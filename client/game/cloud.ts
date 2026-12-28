import { create } from 'zustand';
import type { RoomSummary, SaveSummary } from '@shared/types/network';
import { type SyncedSettings, deviceKey, playerSettings } from '@shared/schemas';
import { serverUrl, useSettings } from './settings';
import type { Save } from './local';

/** Хмарна копія партій і налаштувань. Без мережі гра працює як раніше, а копія наздоганяє згодом. */
const KEY = 'mandrivka.key', DONE = 'mandrivka.done', AT = 'mandrivka.settings.at';
const get = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k: string, v: string): void => { try { localStorage.setItem(k, v); } catch { /* приватний режим: діє до закриття вкладки */ } };

let memo = '';
/** Таємний ключ гравця. Замінює реєстрацію: хто має ключ, той має партії. */
export function playerKey(): string {
  memo ||= get(KEY) ?? '';
  if (!deviceKey.safeParse(memo).success) { memo = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); put(KEY, memo); }
  return memo;
}
/** Посилання #key=… переносить партії на інший пристрій. Фрагмент адреси не потрапляє на сервер чи в його журнали. */
export function adoptKey(): boolean {
  const k = /^#key=(.+)$/.exec(location.hash)?.[1];
  if (!k) return false;
  history.replaceState(null, '', location.pathname + location.search);
  if (!deviceKey.safeParse(k).success) return false;
  const old = get(KEY);
  if (old === k) return false;
  // Чуже посилання підмінило б гравця, і його власник бачив би партії. Тому лише за згодою, а попередній ключ лишаємо.
  if (!confirm('Перенести на цей пристрій партії та налаштування з посилання?\n\nПогоджуйтеся, лише якщо ви самі скопіювали його на своєму пристрої. Той, хто має це посилання, матиме доступ і до ваших наступних партій.')) return false;
  if (old) put(`${KEY}.old`, old);
  memo = k; put(KEY, k); put(AT, '0');
  return true;
}
const base = (): string => serverUrl().replace(/^ws/, 'http').replace(/\/ws$/, '');
export const returnLink = (): string => `${base() || location.origin}/#key=${playerKey()}`;

interface Cloud { state: 'idle' | 'ok' | 'offline'; saves: SaveSummary[]; rooms: RoomSummary[] }
export const useCloud = create<Cloud>()(() => ({ state: 'idle', saves: [], rooms: [] }));

async function call(method: string, path: string, body?: BodyInit, type = 'application/json', keepalive = false): Promise<Response> {
  const b = base();
  if (!b) throw new Error('Сервер не вказано');
  const r = await fetch(`${b}/api/${path}`, { method, body, keepalive, signal: AbortSignal.timeout(15000), headers: { authorization: `Bearer ${playerKey()}`, ...(body ? { 'content-type': type } : {}) } });
  if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status });
  return r;
}
const done = (): string[] => { try { return JSON.parse(get(DONE) ?? '[]') as string[]; } catch { return []; } };
export const isDone = (id: string): boolean => done().includes(id);

/* ---------- Партії ---------- */

const EVERY = 4000;
let next: Save | null = null, timer = 0, sending = false;
async function flush(): Promise<void> {
  clearTimeout(timer); timer = 0;
  if (sending || !next) return;
  const s = next;
  next = null; sending = true;
  try {
    const zipped = await new Response(new Blob([JSON.stringify(s)]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
    if (!isDone(s.id)) await call('PUT', `saves/${s.id}`, zipped, 'application/gzip', zipped.size < 60000);
    if (isDone(s.id)) await call('DELETE', `saves/${s.id}`); // завершили, доки надсилали
    useCloud.setState({ state: 'ok' });
  } catch (e) {
    useCloud.setState({ state: 'offline' });
    const st = (e as { status?: number }).status;
    if (!next && !(st && st >= 400 && st < 429)) { next = s; timer = window.setTimeout(() => void flush(), 20000); } // тимчасова помилка: повторимо
  } finally { sending = false; }
  if (next && !timer) timer = window.setTimeout(() => void flush(), EVERY);
}
/** Копіює партію: перша дія — одразу, далі не частіше ніж раз на кілька секунд. */
export function pushSave(s: Save, now = false): void {
  if (!base() || isDone(s.id)) return;
  const first = !timer && !sending;
  next = s;
  if (now) void flush(); else if (first) timer = window.setTimeout(() => void flush(), EVERY);
}
/** Партію завершено або вилучено: прибрати копію, навіть якщо зараз немає мережі. */
export function dropSave(id: string): void {
  if (next?.id === id) next = null;
  put(DONE, JSON.stringify([...done().filter(x => x !== id), id].slice(-60)));
  useCloud.setState(s => ({ saves: s.saves.filter(x => x.id !== id) }));
  if (base()) void call('DELETE', `saves/${id}`).catch(() => undefined);
}
export async function fetchSave(id: string): Promise<Save> { return (await call('GET', `saves/${id}`)).json() as Promise<Save>; }

/* ---------- Налаштування ---------- */

const FIELDS = ['music', 'effects', 'muted', 'quality', 'shadows', 'speed', 'autoCamera', 'reducedMotion', 'name', 'rules'] as const;
const pick = (): SyncedSettings => { const s = useSettings.getState(); return Object.fromEntries(FIELDS.map(k => [k, s[k]])) as SyncedSettings; };
let applying = false, setTimer = 0, sentAs = '';
function sendSettings(): void {
  clearTimeout(setTimer);
  setTimer = window.setTimeout(() => {
    const settings = pick(), text = JSON.stringify(settings);
    if (text === sentAs || !base()) return;
    void call('PUT', 'settings', JSON.stringify({ at: Number(get(AT)) || Date.now(), settings })).then(() => { sentAs = text; }, () => undefined);
  }, 1200);
}

/** Звірка під час запуску, у меню та після появи мережі. */
export async function syncCloud(): Promise<void> {
  if (!base()) return;
  try {
    const me = (await (await call('GET', 'me')).json()) as { settings: unknown; settingsAt: number; saves: SaveSummary[]; rooms: RoomSummary[] };
    const left = me.saves.filter(s => isDone(s.id));
    useCloud.setState({ state: 'ok', saves: me.saves.filter(s => !isDone(s.id)), rooms: me.rooms });
    for (const s of left) void call('DELETE', `saves/${s.id}`).catch(() => undefined);
    const mine = Number(get(AT)), s = playerSettings.shape.settings.safeParse(me.settings);
    if (s.success && me.settings && me.settingsAt > mine) {
      applying = true; useSettings.setState(s.data as Partial<ReturnType<typeof useSettings.getState>>); applying = false;
      put(AT, String(me.settingsAt)); sentAs = JSON.stringify(pick());
    } else if (mine > me.settingsAt) sendSettings();
  } catch { useCloud.setState({ state: 'offline' }); }
}
export function startCloud(): void {
  useSettings.subscribe((a, b) => { if (applying || FIELDS.every(k => a[k] === b[k])) return; put(AT, String(Date.now())); sendSettings(); });
  addEventListener('online', () => { void syncCloud(); void flush(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) void flush(); });
  void syncCloud();
}
