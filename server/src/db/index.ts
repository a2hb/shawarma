// Postgres access: one pool per process, SQL migrations from server/migrations applied in order at
// startup, and a transaction helper. Queries use parameters only (never string-built SQL).
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { log } from '../log';

export type Db = pg.Pool;
export type Queryable = pg.Pool | pg.PoolClient;

/** Local Postgres from docker-compose.yml; override with DATABASE_URL. */
export const DEFAULT_DATABASE_URL = 'postgres://shawarma:shawarma@127.0.0.1:54329/shawarma';

// bigint (bigserial ids, counts) comes back as a number; our values stay far below 2^53
pg.types.setTypeParser(20, (v) => Number(v));
// numeric (money) as a number too
pg.types.setTypeParser(1700, (v) => Number(v));

export function createDb(url = process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL, max = 10): Db {
  const pool = new pg.Pool({ connectionString: url, max });
  pool.on('error', (e) => log.warn('postgres pool error', { err: e }));
  return pool;
}

export const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../migrations');

/** Applies every migration not yet recorded in schema_migrations, each in its own transaction. */
export async function migrate(db: Db, dir = MIGRATIONS_DIR): Promise<string[]> {
  await db.query('create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  const done = new Set((await db.query<{ name: string }>('select name from schema_migrations')).rows.map((r) => r.name));
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  const applied: string[] = [];
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = await readFile(path.join(dir, f), 'utf8');
    await tx(db, async (c) => {
      // one migrator at a time, even when two processes start together
      await c.query('select pg_advisory_xact_lock(7347327)');
      if ((await c.query('select 1 from schema_migrations where name = $1', [f])).rowCount) return;
      await c.query(sql);
      await c.query('insert into schema_migrations (name) values ($1)', [f]);
      applied.push(f);
    });
  }
  return applied;
}

/** Runs `fn` in a transaction: commit when it resolves, roll back when it throws. */
export async function tx<T>(db: Db, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await db.connect();
  try {
    await c.query('begin');
    const out = await fn(c);
    await c.query('commit');
    return out;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
