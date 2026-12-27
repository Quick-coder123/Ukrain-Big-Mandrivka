import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { RoomSnapshot } from '@server/network/room';
import type { Store } from './store';

/** JSON-файли з атомарною заміною: для розробки та невеликих серверів без PostgreSQL. */
export class FileStore implements Store {
  constructor(private dir: string) {}
  private path(code: string) {
    if (!/^[A-Z0-9]{6}$/.test(code)) throw new Error('Некоректний код кімнати');
    return join(this.dir, `${code}.json`);
  }
  async init() { await mkdir(this.dir, { recursive: true }); }
  async save(r: RoomSnapshot) {
    const p = this.path(r.code), tmp = `${p}.tmp`;
    await writeFile(tmp, JSON.stringify(r));
    await rename(tmp, p);
  }
  async load(code: string) {
    try { return JSON.parse(await readFile(this.path(code), 'utf8')) as RoomSnapshot; }
    catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
  }
  async exists(code: string) { return stat(this.path(code)).then(() => true, () => false); }
  private async codes() { return (await readdir(this.dir)).filter(f => /^[A-Z0-9]{6}\.json$/.test(f)).map(f => f.slice(0, 6)); }
  async active() {
    const out: string[] = [];
    for (const c of await this.codes()) if ((await this.load(c))?.status === 'playing') out.push(c);
    return out;
  }
  async prune(ms: number) {
    let n = 0;
    for (const c of await this.codes()) if ((await stat(this.path(c))).mtimeMs < Date.now() - ms) { await unlink(this.path(c)); n++; }
    return n;
  }
  async close() { /* файли закриваються одразу */ }
}
