// Test kit for store and route tests: one migrated database per test file (createTestDb), emptied
// before each test, a fresh temp folder for the file store, and the local owner user.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { MiddlewareHandler } from 'hono';
import { afterAll, beforeAll, beforeEach } from 'vitest';
import { UsageLedger } from './ai/usage';
import { ensureUser, type AppEnv, type SessionUser } from './auth/context';
import type { Db } from './db';
import { createTestDb, type TestDb } from './db/testing';
import { LocalFileStore } from './files';
import { ProjectStore } from './projects/store';
import { tempDir } from './testing/tmp';

export interface Kit {
  db: Db;
  /** The file store's root folder (a fresh temp dir per test). */
  root: string;
  files: LocalFileStore;
  store: ProjectStore;
  ledger: UsageLedger;
  /** The local owner (owner@localhost). */
  owner: SessionUser;
  /** createApp deps for this kit: db, files, store and ledger (cap `cap`, default 5). */
  deps(cap?: number): { db: Db; files: LocalFileStore; store: ProjectStore; ledger: UsageLedger };
  /** The on-disk folder of one of the owner's projects. */
  dir(id: string, owner?: string): Promise<string>;
}

/** Registers the hooks; call the returned function inside tests to get the current kit. */
export function useKit(): () => Kit {
  let t: TestDb | undefined;
  let making: Promise<TestDb> | undefined;
  let kit: Kit;
  beforeAll(async () => { making = createTestDb(); t = await making; });
  // the database is dropped even when beforeAll timed out while it was still being made (a loaded machine)
  afterAll(async () => { await (t ?? await making?.catch(() => undefined))?.drop(); });
  beforeEach(async () => {
    const db = t!.db;
    await db.query('truncate users, tests, jobs, free_downloads, webhook_events, search_chunks, rate_limits, email_history, sign_in_codes, laptop_links, usage_events, budget_boosts, visitor_songs, source_visits, error_events, oauth_clients, api_usage_days, daily_tracks, daily_track_runs, machine_tracks, library_pages, machine_runs, loop_packs, loop_pack_terms, app_settings cascade');
    // the admin's daily budgets start from migration 024's seeds in every test
    await db.query(`delete from daily_budgets; insert into daily_budgets (pool, daily_usd, updated_by) values ('visitor', 1, 'seed'), ('free', 3, 'seed'), ('trial', 2, 'seed'), ('global', 5, 'seed')`);
    const root = await tempDir('shawarma-files-');
    const files = new LocalFileStore(root);
    const store = new ProjectStore(db, files);
    const owner = await ensureUser(db, 'owner@localhost');
    kit = {
      db, root, files, store, owner,
      ledger: new UsageLedger(db, 5),
      deps: (cap = 5) => ({ db, files, store, ledger: new UsageLedger(db, cap) }),
      dir: (id, who = owner.id) => store.projectDir(who, id),
    };
  });
  return () => kit;
}

/** Test auth: the user named in the `x-test-user` header (an email), else `fallback`. */
export function headerUser(db: Db, fallback: string): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    c.set('user', await ensureUser(db, c.req.header('x-test-user') ?? fallback));
    await next();
  };
}
