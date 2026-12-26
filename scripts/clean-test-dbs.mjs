#!/usr/bin/env node
// Lists, and with --drop removes, the unit tests' leftover databases (`shawarma_test_*`) in the LOCAL test Postgres:
// the Docker container `shawarma-postgres` that `pnpm db:up` starts. Only ones made more than a day ago (another
// checkout's tests may be running now: theirs are younger).
//
//   node scripts/clean-test-dbs.mjs            dry run: lists what would be dropped, drops nothing
//   node scripts/clean-test-dbs.mjs --drop     drops them
//   node scripts/clean-test-dbs.mjs --hours 48 (with or without --drop) another age than 24 hours
//
// It talks to that container only (docker exec), never to a database named by a URL, so it cannot reach the live one.
import { execFileSync } from 'node:child_process';

const CONTAINER = 'shawarma-postgres';
const args = process.argv.slice(2);
const drop = args.includes('--drop');
const hoursAt = args.indexOf('--hours');
const hours = hoursAt >= 0 ? Number(args[hoursAt + 1]) : 24;
if (!Number.isFinite(hours) || hours < 1) {
  console.error('--hours needs a number of hours, 1 or more');
  process.exit(2);
}

const psql = (sql) => execFileSync('docker', ['exec', CONTAINER, 'psql', '-U', 'shawarma', '-d', 'postgres', '-At', '-F', '\t', '-c', sql], { encoding: 'utf8' }).trim();

let rows;
try {
  // a database's folder holds PG_VERSION from the moment it is made: its time is the database's age
  rows = psql(`select datname, extract(epoch from (pg_stat_file('base/' || oid || '/PG_VERSION')).modification)::bigint
                 from pg_database where datname like 'shawarma\\_test\\_%' order by 2`);
} catch (e) {
  console.error(`Could not read the databases in the ${CONTAINER} container (is it up? \`pnpm db:up\`):\n${e.stderr?.toString() ?? e.message}`);
  process.exit(1);
}
const cutoff = Date.now() / 1000 - hours * 3600;
const all = rows ? rows.split('\n').map((l) => { const [name, made] = l.split('\t'); return { name, made: Number(made) }; }) : [];
// only names the test helper makes (server/src/db/testing.ts): nothing else can match by accident
const old = all.filter((d) => /^shawarma_test_[0-9a-f_]+$/.test(d.name) && d.made < cutoff);
console.log(`${all.length} test database(s); ${old.length} made more than ${hours} h ago${drop ? '' : ' (dry run: add --drop to drop them)'}`);
for (const d of old) {
  console.log(`${drop ? 'dropping' : 'would drop'} ${d.name} (made ${new Date(d.made * 1000).toISOString()})`);
  if (drop) psql(`drop database if exists ${d.name} with (force)`);
}
