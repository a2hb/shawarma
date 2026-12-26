// Drops and recreates one e2e database (`node server/scripts/e2e-db.mjs shawarma_e2e_8787`). Only names
// starting with shawarma_e2e are accepted, so this can never touch real data. The server migrates the
// empty database when it starts.
import pg from 'pg';

const name = process.argv[2] ?? '';
if (!/^shawarma_e2e[a-z0-9_]*$/.test(name)) {
  console.error(`refusing to reset "${name}": only databases named shawarma_e2e... are reset`);
  process.exit(2);
}
const admin = new pg.Client({ connectionString: process.env.SHAWARMA_TEST_DATABASE_URL ?? 'postgres://shawarma:shawarma@127.0.0.1:54329/postgres' });
try {
  await admin.connect();
} catch (e) {
  console.error(`Could not reach the local Postgres: start it with \`pnpm db:up\` (${e.message})`);
  process.exit(1);
}
await admin.query(`drop database if exists ${name} with (force)`);
await admin.query(`create database ${name}`);
await admin.end();
console.log(`e2e database ${name} is empty`);
