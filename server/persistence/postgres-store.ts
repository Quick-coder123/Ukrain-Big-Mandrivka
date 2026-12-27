import pg from 'pg';
import type { RoomSnapshot } from '@server/network/room';
import type { Store } from './store';

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS rooms (
  code        text PRIMARY KEY,
  status      text NOT NULL CHECK (status IN ('lobby','playing','over')),
  version     integer NOT NULL DEFAULT 0,
  snapshot    jsonb NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rooms_status_idx ON rooms (status, updated_at);
CREATE TABLE IF NOT EXISTS results (
  code        text PRIMARY KEY,
  board       text NOT NULL,
  players     integer NOT NULL,
  winner      text NOT NULL,
  reason      text NOT NULL,
  rounds      integer NOT NULL,
  ranking     jsonb NOT NULL,
  finished_at timestamptz NOT NULL DEFAULT now()
);`;

export class PostgresStore implements Store {
  private pool: pg.Pool;
  constructor(url: string) { this.pool = new pg.Pool({ connectionString: url, max: 10 }); }
  async init() { await this.pool.query(SCHEMA); }
  async save(r: RoomSnapshot) {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(
        `INSERT INTO rooms (code, status, version, snapshot) VALUES ($1,$2,$3,$4)
         ON CONFLICT (code) DO UPDATE SET status=$2, version=$3, snapshot=$4, updated_at=now()`,
        [r.code, r.status, r.game?.version ?? 0, JSON.stringify(r)]);
      const g = r.game;
      if (r.status === 'over' && g?.winner) {
        await c.query(
          `INSERT INTO results (code, board, players, winner, reason, rounds, ranking) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (code) DO NOTHING`,
          [r.code, g.options.boardId, g.players.length, g.players.find(p => p.id === g.winner)!.name, g.endReason, g.round, JSON.stringify(g.ranking)]);
      }
      await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK').catch(() => undefined); throw e; } finally { c.release(); }
  }
  async load(code: string) {
    const r = await this.pool.query<{ snapshot: RoomSnapshot }>('SELECT snapshot FROM rooms WHERE code=$1', [code]);
    return r.rows[0]?.snapshot ?? null;
  }
  async exists(code: string) { return (await this.pool.query('SELECT 1 FROM rooms WHERE code=$1', [code])).rowCount! > 0; }
  async active() { return (await this.pool.query<{ code: string }>(`SELECT code FROM rooms WHERE status='playing'`)).rows.map(r => r.code); }
  async prune(ms: number) { return (await this.pool.query(`DELETE FROM rooms WHERE updated_at < now() - ($1 || ' milliseconds')::interval`, [String(ms)])).rowCount ?? 0; }
  async close() { await this.pool.end(); }
}
