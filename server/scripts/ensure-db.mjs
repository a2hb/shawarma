// Creates a database on the local Postgres when it does not exist yet, and keeps it (and its data)
// when it does: `node server/scripts/ensure-db.mjs shawarma_hosted`. The server migrates it at startup.
import pg from 'pg';

const name = process.argv[2] ?? '';
if (!/^shawarma[a-z0-9_]*$/.test(name)) {
  console.error(`refusing to create "${name}": use a name starting with shawarma (letters, digits, _)`);
  process.exit(2);
}
const admin = new pg.Client({ connectionString: process.env.SHAWARMA_TEST_DATABASE_URL ?? 'postgres://shawarma:shawarma@127.0.0.1:54329/postgres' });
try {
  await admin.connect();
} catch (e) {
  console.error(`Could not reach the local Postgres: start it with \`pnpm db:up\` (${e.message})`);
  process.exit(1);
}
const exists = (await admin.query('select 1 from pg_database where datname = $1', [name])).rowCount;
if (!exists) await admin.query(`create database ${name}`);
await admin.end();
console.log(exists ? `database ${name} is ready` : `database ${name} created`);
