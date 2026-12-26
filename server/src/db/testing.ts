// Test helper: a fresh, migrated database per test file on the local Postgres (pnpm db:up).
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { createDb, migrate, type Db } from './index';

const ADMIN_URL = process.env.SHAWARMA_TEST_DATABASE_URL ?? 'postgres://shawarma:shawarma@127.0.0.1:54329/postgres';

export interface TestDb { db: Db; url: string; drop(): Promise<void> }

/** This unit run's id (check/globalSetup.ts sets it): every database of the run is named with it, so the run's end drops them all. */
const runPart = () => (/^[0-9a-f]{8}$/.test(process.env.SHAWARMA_TEST_RUN ?? '') ? `${process.env.SHAWARMA_TEST_RUN}_` : '');

export async function createTestDb(): Promise<TestDb> {
  const name = `shawarma_test_${runPart()}${randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  try {
    await admin.connect();
  } catch (e) {
    throw new Error(`Tests need the local Postgres: run \`pnpm db:up\` (${(e as Error).message})`, { cause: e });
  }
  await admin.query(`create database ${name}`);
  await admin.end();
  const url = ADMIN_URL.replace(/\/[^/]*$/, `/${name}`);
  const db = createDb(url, 4);
  const slowMs = Number(process.env.SHAWARMA_TEST_SLOW_DB_MS ?? 0);
  let slow = false;
  if (slowMs > 0) db.on('connect', (client) => slowDown(client, slowMs, () => slow));
  await migrate(db);
  slow = slowMs > 0;
  return {
    db,
    url,
    async drop() {
      await db.end();
      const a = new pg.Client({ connectionString: ADMIN_URL });
      await a.connect();
      await a.query(`drop database if exists ${name} with (force)`);
      await a.end();
    },
  };
}

/**
 * SHAWARMA_TEST_SLOW_DB_MS=<ms> (tests only): every query a test's database runs after its migrations waits that
 * long first, like a slow CI runner. A test that depends on one thing taking longer than another (a fixed wait, a
 * model turn's delay) fails under it; one that waits on conditions passes.
 */
function slowDown(client: pg.PoolClient, ms: number, on: () => boolean) {
  const query = client.query.bind(client) as (...a: unknown[]) => unknown;
  (client as unknown as { query: (...a: unknown[]) => unknown }).query = (...a: unknown[]) => {
    if (!on()) return query(...a);
    if (typeof a[a.length - 1] === 'function') { setTimeout(() => query(...a), ms); return undefined; }
    return new Promise((r) => setTimeout(r, ms)).then(() => query(...a));
  };
}

/**
 * Drops every database of one unit run (`shawarma_test_<run>_*`). The run's end calls it (check/globalSetup.ts), so a
 * file whose hooks timed out (its beforeAll still making the database when vitest gave up, or its drop never reached),
 * or a worker that crashed, leaves no database behind. Other runs' databases (another checkout's tests at the same
 * time) have another run id and are never touched. Returns how many were dropped.
 */
export async function dropRunDatabases(run: string): Promise<number> {
  if (!/^[0-9a-f]{8}$/.test(run)) return 0;
  const a = new pg.Client({ connectionString: ADMIN_URL });
  await a.connect();
  try {
    const r = await a.query<{ datname: string }>(`select datname from pg_database where datname like $1`, [`shawarma\\_test\\_${run}\\_%`]);
    for (const { datname } of r.rows) {
      if (!/^shawarma_test_[0-9a-f]{8}_[0-9a-f]{12}$/.test(datname)) continue;
      await a.query(`drop database if exists ${datname} with (force)`);
    }
    return r.rows.length;
  } finally { await a.end(); }
}
