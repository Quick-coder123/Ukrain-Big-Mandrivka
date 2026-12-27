import type { RoomSnapshot } from '@server/network/room';
import type { Store } from './store';

export class MemoryStore implements Store {
  private rooms = new Map<string, string>();
  async init() { /* нічого готувати */ }
  async save(r: RoomSnapshot) { this.rooms.set(r.code, JSON.stringify(r)); }
  async load(code: string) { const x = this.rooms.get(code); return x ? (JSON.parse(x) as RoomSnapshot) : null; }
  async exists(code: string) { return this.rooms.has(code); }
  async active() { return [...this.rooms.values()].map(x => JSON.parse(x) as RoomSnapshot).filter(r => r.status === 'playing').map(r => r.code); }
  async prune(ms: number) {
    let n = 0;
    for (const [k, v] of this.rooms) if ((JSON.parse(v) as RoomSnapshot).updatedAt < Date.now() - ms) { this.rooms.delete(k); n++; }
    return n;
  }
  async close() { /* нічого закривати */ }
}
