import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RoomSnapshot } from '@server/network/room';
import type { SaveSummary } from '@shared/types/network';
import { MemoryProfiles } from './memory-store';
import { type Store, ownersOf, roomSummary } from './store';

async function write(p: string, data: string): Promise<void> { const tmp = `${p}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`; await writeFile(tmp, data); await rename(tmp, p); }
const read = async <T>(p: string): Promise<T | null> => {
  try { return JSON.parse(await readFile(p, 'utf8')) as T; } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
};

/** Профілі у файлах: один файл на гравця. */
class FileProfiles extends MemoryProfiles {
  private known = new Map<string, Promise<void>>();
  constructor(private dir: string, rooms: ConstructorParameters<typeof MemoryProfiles>[0]) { super(rooms); }
  private ready(o: string): Promise<void> {
    let p = this.known.get(o);
    if (!p) this.known.set(o, (p = read<{ settings: unknown; settingsAt: number; saves: { s: SaveSummary; data: string }[] }>(join(this.dir, `${o}.json`)).then(d => {
      if (d) this.people.set(o, { settings: d.settings, settingsAt: d.settingsAt, saves: new Map(d.saves.map(x => [x.s.id, { s: x.s, data: Buffer.from(x.data, 'base64') }])) });
    })));
    return p;
  }
  private async flush(o: string): Promise<void> {
    const p = this.person(o);
    await mkdir(this.dir, { recursive: true });
    await write(join(this.dir, `${o}.json`), JSON.stringify({ ...p, saves: [...p.saves.values()].map(x => ({ s: x.s, data: x.data.toString('base64') })) }));
  }
  override async me(o: string) { await this.ready(o); return super.me(o); }
  override async putSettings(o: string, s: unknown, at: number) { await this.ready(o); await super.putSettings(o, s, at); await this.flush(o); }
  override async putSave(o: string, s: SaveSummary, data: Buffer) { await this.ready(o); const ok = await super.putSave(o, s, data); if (ok) await this.flush(o); return ok; }
  override async getSave(o: string, id: string) { await this.ready(o); return super.getSave(o, id); }
  override async prune(ms: number) {
    for (const f of await readdir(this.dir).catch(() => [] as string[])) if (/^[0-9a-f]{64}\.json$/.test(f)) await this.ready(f.slice(0, 64));
    const before = new Map([...this.people].map(([o, p]) => [o, p.saves.size]));
    await super.prune(ms);
    for (const [o, p] of this.people) if (p.saves.size !== before.get(o)) await this.flush(o);
  }
  override async delSave(o: string, id: string) { await this.ready(o); await super.delSave(o, id); await this.flush(o); }
}

/** JSON-файли з атомарною заміною: для розробки та невеликих серверів без PostgreSQL. Один процес. */
export class FileStore implements Store {
  readonly profiles: FileProfiles;
  constructor(private dir: string) {
    this.profiles = new FileProfiles(join(dir, 'profiles'), async o => {
      const out = [];
      for (const c of await this.codes()) { const r = await this.load(c); if (r && r.status !== 'over' && ownersOf(r).includes(o)) out.push(roomSummary(r)); }
      return out;
    });
  }
  private path(code: string) {
    if (!/^[A-Z0-9]{6}$/.test(code)) throw new Error('Некоректний код кімнати');
    return join(this.dir, `${code}.json`);
  }
  async init() { await mkdir(this.dir, { recursive: true }); }
  async save(r: RoomSnapshot) { await write(this.path(r.code), JSON.stringify(r)); }
  async load(code: string) { return read<RoomSnapshot>(this.path(code)); }
  async exists(code: string) { return stat(this.path(code)).then(() => true, () => false); }
  private async codes() { return (await readdir(this.dir)).filter(f => /^[A-Z0-9]{6}\.json$/.test(f)).map(f => f.slice(0, 6)); }
  async prune(ms: number, live: string[]) {
    const dead: string[] = [];
    for (const c of await this.codes()) if (!live.includes(c) && (await stat(this.path(c))).mtimeMs < Date.now() - ms) { await unlink(this.path(c)); dead.push(c); }
    await this.profiles.prune(ms);
    return dead;
  }
  async close() { /* файли закриваються одразу */ }
}
