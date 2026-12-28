import type { RoomSnapshot } from '@server/network/room';
import type { RoomSummary, SaveSummary } from '@shared/types/network';
import { type Cluster, Conflict, MAX_SAVES, type Profiles, type Store, ownersOf, roomSummary } from './store';

interface Person { settings: unknown; settingsAt: number; saves: Map<string, { s: SaveSummary; data: Buffer }> }
export class MemoryProfiles implements Profiles {
  protected people = new Map<string, Person>();
  constructor(private rooms: (owner: string) => Promise<RoomSummary[]>) {}
  protected person(o: string): Person { let p = this.people.get(o); if (!p) this.people.set(o, (p = { settings: null, settingsAt: 0, saves: new Map() })); return p; }
  async me(o: string) { const p = this.person(o); return { settings: p.settings, settingsAt: p.settingsAt, saves: [...p.saves.values()].map(x => x.s).sort((a, b) => b.at - a.at), rooms: await this.rooms(o) }; }
  async putSettings(o: string, settings: unknown, at: number) { const p = this.person(o); if (at >= p.settingsAt) { p.settings = settings; p.settingsAt = at; } }
  async putSave(o: string, s: SaveSummary, data: Buffer) {
    const p = this.person(o), old = p.saves.get(s.id);
    if (!old && p.saves.size >= MAX_SAVES) return false;
    if (!old || s.version >= old.s.version) p.saves.set(s.id, { s, data });
    return true;
  }
  async getSave(o: string, id: string) { return this.person(o).saves.get(id)?.data ?? null; }
  async prune(ms: number) { for (const p of this.people.values()) for (const [id, x] of p.saves) if (x.s.at < Date.now() - ms) p.saves.delete(id); }
  async delSave(o: string, id: string) { this.person(o).saves.delete(id); }
}

/** Пам'ять процесу. shared: true імітує кілька процесів зі спільною базою (для тестів). */
export class MemoryStore implements Store {
  private rooms = new Map<string, string>();
  private online = new Map<string, Map<string, string>>();
  private left = new Map<string, number>();
  readonly cluster?: Cluster;
  readonly profiles = new MemoryProfiles(async o => this.all().filter(r => r.status !== 'over' && ownersOf(r).includes(o)).map(roomSummary));
  constructor(shared = false) {
    if (shared) this.cluster = {
      peek: async codes => new Map(codes.filter(c => this.rooms.has(c)).map(c => [c, { rev: this.get(c)!.rev, online: new Map(this.online.get(c)) }])),
      enter: async s => { const m = this.online.get(s.code) ?? new Map<string, string>(); this.online.set(s.code, m.set(s.seat, s.conn)); },
      beat: async () => { /* процес один, сигнали не застарівають */ },
      gone: async s => { const m = this.online.get(s.code); if (m?.get(s.seat) === s.conn) { m.delete(s.seat); this.left.set(s.code, Date.now()); } },
    };
  }
  private get(code: string): RoomSnapshot | null { const x = this.rooms.get(code); return x ? (JSON.parse(x) as RoomSnapshot) : null; }
  private all(): RoomSnapshot[] { return [...this.rooms.keys()].map(k => this.get(k)!); }
  async init() { /* нічого готувати */ }
  async save(r: RoomSnapshot) { if ((this.get(r.code)?.rev ?? 0) !== r.rev - 1) throw new Conflict(); this.rooms.set(r.code, JSON.stringify(r)); }
  async load(code: string) { return this.get(code); }
  async exists(code: string) { return this.rooms.has(code); }
  async prune(ms: number, live: string[]) {
    const dead = this.all().filter(r => !live.includes(r.code) && !this.online.get(r.code)?.size && Math.max(r.updatedAt, this.left.get(r.code) ?? 0) < Date.now() - ms).map(r => r.code);
    for (const c of dead) { this.rooms.delete(c); this.online.delete(c); this.left.delete(c); }
    await this.profiles.prune(ms);
    return dead;
  }
  async close() { /* нічого закривати */ }
}
