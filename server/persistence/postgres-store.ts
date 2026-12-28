import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import pg from 'pg';
import type { RoomSnapshot } from '@server/network/room';
import type { RoomSummary, SaveSummary } from '@shared/types/network';
import { type Cluster, Conflict, MAX_SAVES, PRESENCE_MS, type Profiles, type Seated, type Store, ownersOf, roomSummary } from './store';

const zip = promisify(gzip), unzip = promisify(gunzip);

/** Окрема схема: гра може жити в одній базі з іншими застосунками. */
export const SCHEMA = `
CREATE SCHEMA IF NOT EXISTS mandrivka;
-- Онлайн-кімнати. Повний стан стиснено (gzip JSON), короткий опис — у summary.
CREATE TABLE IF NOT EXISTS mandrivka.rooms (
  code        text PRIMARY KEY,
  status      text NOT NULL CHECK (status IN ('lobby','playing','over')),
  rev         integer NOT NULL,
  owners      text[] NOT NULL DEFAULT '{}',
  summary     jsonb NOT NULL,
  snapshot    bytea NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rooms_owners_idx ON mandrivka.rooms USING gin (owners);
CREATE INDEX IF NOT EXISTS rooms_status_idx ON mandrivka.rooms (status, updated_at);
-- Хто зараз на зв'язку. Порожній conn: гравець вийшов о цій порі.
CREATE TABLE IF NOT EXISTS mandrivka.presence (
  code  text NOT NULL REFERENCES mandrivka.rooms ON DELETE CASCADE,
  seat  text NOT NULL,
  conn  text NOT NULL,
  at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (code, seat)
);
-- Підсумки завершених онлайн-партій.
CREATE TABLE IF NOT EXISTS mandrivka.results (
  code        text PRIMARY KEY,
  board       text NOT NULL,
  players     integer NOT NULL,
  winner      text NOT NULL,
  reason      text NOT NULL,
  rounds      integer NOT NULL,
  ranking     jsonb NOT NULL,
  finished_at timestamptz NOT NULL DEFAULT now()
);
-- Налаштування гравця. owner — SHA-256 ключа, який знає лише пристрій гравця.
CREATE TABLE IF NOT EXISTS mandrivka.profiles (
  owner        text PRIMARY KEY,
  settings     jsonb NOT NULL,
  settings_at  bigint NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
-- Незавершені партії з ботами та на одному пристрої.
CREATE TABLE IF NOT EXISTS mandrivka.saves (
  owner       text NOT NULL,
  id          text NOT NULL,
  version     integer NOT NULL,
  summary     jsonb NOT NULL,
  data        bytea NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner, id)
);`;

export class PostgresStore implements Store {
  readonly pool: pg.Pool;
  constructor(url: string, o: { max?: number; ca?: string } = {}) {
    this.pool = new pg.Pool({ connectionString: url, max: o.max ?? 10, idleTimeoutMillis: 5000, connectionTimeoutMillis: 10000, ...(o.ca ? { ssl: { ca: o.ca } } : {}) });
    this.pool.on('error', e => console.error('З\'єднання з базою', e.message)); // пул відкриє нове
  }
  /** Таблиці створюються лише за потреби: обліковий запис гри може не мати на це прав. */
  async init() { if (!(await this.pool.query<{ t: string | null }>(`SELECT to_regclass('mandrivka.saves') t`)).rows[0].t) await this.pool.query(SCHEMA); }

  async save(r: RoomSnapshot) {
    const row = [r.code, r.status, r.rev, ownersOf(r), JSON.stringify(roomSummary(r)), await zip(JSON.stringify(r))];
    const q = r.rev === 1
      ? `INSERT INTO mandrivka.rooms (code, status, rev, owners, summary, snapshot) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`
      : `UPDATE mandrivka.rooms SET status=$2, rev=$3, owners=$4, summary=$5, snapshot=$6, updated_at=now() WHERE code=$1 AND rev=$3-1`;
    if ((await this.pool.query(q, row)).rowCount !== 1) throw new Conflict();
    const g = r.game;
    if (r.status === 'over' && g?.winner) {
      await this.pool.query(
        `INSERT INTO mandrivka.results (code, board, players, winner, reason, rounds, ranking) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
        [r.code, g.options.boardId, g.players.length, g.players.find(p => p.id === g.winner)!.name, g.endReason, g.round, JSON.stringify(g.ranking)],
      ).catch(e => console.error('Підсумок партії не записано', r.code, e)); // сам стан уже збережено
    }
  }
  async load(code: string) {
    const r = (await this.pool.query<{ snapshot: Buffer }>('SELECT snapshot FROM mandrivka.rooms WHERE code=$1', [code])).rows[0];
    return r ? (JSON.parse((await unzip(r.snapshot)).toString()) as RoomSnapshot) : null;
  }
  async exists(code: string) { return (await this.pool.query('SELECT 1 FROM mandrivka.rooms WHERE code=$1', [code])).rowCount! > 0; }
  async prune(ms: number, live: string[]) {
    await this.pool.query(`DELETE FROM mandrivka.saves WHERE updated_at < now() - $1 * interval '1 millisecond'`, [ms]);
    return (await this.pool.query<{ code: string }>(
      `DELETE FROM mandrivka.rooms r WHERE updated_at < now() - $1 * interval '1 millisecond' AND r.code <> ALL($2)
         AND NOT EXISTS (SELECT 1 FROM mandrivka.presence p WHERE p.code = r.code AND p.at > now() - $1 * interval '1 millisecond') RETURNING code`, [ms, live])).rows.map(r => r.code);
  }
  async close() { await this.pool.end(); }

  readonly cluster: Cluster = {
    peek: async codes => {
      const q = await this.pool.query<{ code: string; rev: number; online: Record<string, string> | null }>(
        `SELECT r.code, r.rev, (SELECT jsonb_object_agg(p.seat, p.conn) FROM mandrivka.presence p WHERE p.code = r.code AND p.conn <> '' AND p.at > now() - $2 * interval '1 millisecond') online
         FROM mandrivka.rooms r WHERE r.code = ANY($1)`, [codes, PRESENCE_MS]);
      return new Map(q.rows.map(r => [r.code, { rev: r.rev, online: new Map(Object.entries(r.online ?? {})) }]));
    },
    enter: async s => { await this.pool.query(`INSERT INTO mandrivka.presence (code, seat, conn) VALUES ($1,$2,$3) ON CONFLICT (code, seat) DO UPDATE SET conn=$3, at=now()`, [s.code, s.seat, s.conn]); },
    beat: async (l: Seated[]) => {
      await this.pool.query(
        `INSERT INTO mandrivka.presence (code, seat, conn) SELECT x.code, x.seat, x.conn FROM unnest($1::text[], $2::text[], $3::text[]) x(code, seat, conn) JOIN mandrivka.rooms r ON r.code = x.code
         ON CONFLICT (code, seat) DO UPDATE SET at=now() WHERE presence.conn = excluded.conn`, [l.map(s => s.code), l.map(s => s.seat), l.map(s => s.conn)]);
    },
    gone: async s => { await this.pool.query(`UPDATE mandrivka.presence SET conn='', at=now() WHERE code=$1 AND seat=$2 AND conn=$3`, [s.code, s.seat, s.conn]); },
  };

  readonly profiles: Profiles = {
    me: async o => {
      const r = (await this.pool.query<{ settings: unknown; at: string | null; saves: SaveSummary[] | null; rooms: RoomSummary[] | null }>(
        `SELECT (SELECT settings FROM mandrivka.profiles WHERE owner=$1) settings, (SELECT settings_at FROM mandrivka.profiles WHERE owner=$1) at,
           (SELECT jsonb_agg(summary ORDER BY updated_at DESC) FROM mandrivka.saves WHERE owner=$1) saves,
           (SELECT jsonb_agg(summary ORDER BY updated_at DESC) FROM mandrivka.rooms WHERE owners @> ARRAY[$1] AND status <> 'over') rooms`, [o])).rows[0];
      return { settings: r.settings, settingsAt: Number(r.at ?? 0), saves: r.saves ?? [], rooms: r.rooms ?? [] };
    },
    putSettings: async (o, s, at) => {
      await this.pool.query(`INSERT INTO mandrivka.profiles (owner, settings, settings_at) VALUES ($1,$2,$3)
        ON CONFLICT (owner) DO UPDATE SET settings=$2, settings_at=$3, updated_at=now() WHERE profiles.settings_at <= $3`, [o, JSON.stringify(s), at]);
    },
    putSave: async (o, s, data) => {
      const { rowCount } = await this.pool.query(
        `INSERT INTO mandrivka.saves (owner, id, version, summary, data)
         SELECT $1::text,$2::text,$3::int,$4::jsonb,$5::bytea WHERE EXISTS (SELECT 1 FROM mandrivka.saves WHERE owner=$1 AND id=$2) OR (SELECT count(*) FROM mandrivka.saves WHERE owner=$1) < $6
         ON CONFLICT (owner, id) DO UPDATE SET version=$3, summary=$4, data=$5, updated_at=now() WHERE saves.version <= $3`, [o, s.id, s.version, JSON.stringify(s), data, MAX_SAVES]);
      return !!rowCount || ((await this.pool.query('SELECT 1 FROM mandrivka.saves WHERE owner=$1 AND id=$2', [o, s.id])).rowCount ?? 0) > 0;
    },
    getSave: async (o, id) => (await this.pool.query<{ data: Buffer }>('SELECT data FROM mandrivka.saves WHERE owner=$1 AND id=$2', [o, id])).rows[0]?.data ?? null,
    delSave: async (o, id) => { await this.pool.query('DELETE FROM mandrivka.saves WHERE owner=$1 AND id=$2', [o, id]); },
  };
}
