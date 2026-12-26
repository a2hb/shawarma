import fs from 'node:fs/promises';
import { expect, test } from 'vitest';
import { ensureUser } from '../auth/context';
import { setSubscription } from '../billing/testing';
import { PLANS } from '../billing/plans';
import { storageBytes } from '../http/hosted';
import { projectKey } from '../files';
import { useKit } from '../testkit';
import { expireExports } from './exportRetention';

const kit = useKit();
const DAY = 24 * 60 * 60 * 1000;
const now = new Date('2026-11-20T12:00:00Z');

/** A project with one export `stem` (WAV and MP3) whose files were written `daysAgo` before `now`. */
async function exportOf(owner: string, slug: string, stem: string, daysAgo: number) {
  const k = kit();
  const uuid = (await k.db.query('select id from projects where owner_id = $1 and slug = $2', [owner, slug])).rows[0].id as string;
  const at = new Date(now.getTime() - daysAgo * DAY);
  for (const ext of ['wav', 'mp3']) {
    const key = `${projectKey(owner, uuid)}/exports/${stem}.${ext}`;
    await k.files.put(key, 'x'.repeat(1000));
    await fs.utimes(k.files.path(key), at, at);
  }
  await k.store.listExports(owner, slug);   // the exports table follows the files, as after a finished export
}

const stems = async (owner: string, slug: string) => (await kit().store.listExports(owner, slug)).map((e) => e.name).sort();

test('Free: exports older than 30 days go (files, rows and storage); newer ones, the project and its code stay', async () => {
  const k = kit();
  expect(PLANS.free.exportRetentionDays).toBe(30);
  const free = (await ensureUser(k.db, 'free@example.com')).id;
  const p = await k.store.create(free, 'Song', 's("bd")\n');
  await exportOf(free, p.id, 'old', 31);
  await exportOf(free, p.id, 'new', 29);
  expect(await storageBytes(k.db, free)).toBe(4000);

  expect(await expireExports(k.db, k.store, now)).toBe(1);
  expect(await stems(free, p.id)).toEqual(['new']);
  expect(await storageBytes(k.db, free)).toBe(2000);
  expect(await k.store.readCode(free, p.id)).toBe('s("bd")\n');
});

test('Pro, the trial and an operator comp keep every export', async () => {
  const k = kit();
  expect(PLANS.pro.exportRetentionDays).toBeNull();
  const people = {
    pro: (await ensureUser(k.db, 'pro@example.com')).id,
    trial: (await ensureUser(k.db, 'trial@example.com')).id,
    comp: (await ensureUser(k.db, 'comp@example.com')).id,
  };
  await setSubscription(k.db, people.pro, { plan: 'pro', status: 'active', end: new Date(now.getTime() + 10 * DAY) });
  await setSubscription(k.db, people.trial, { plan: 'pro', status: 'trialing', end: new Date(now.getTime() + 3 * DAY), trialEnd: new Date(now.getTime() + 3 * DAY) });
  await k.db.query(`insert into plan_overrides (user_id, until, created_by) values ($1, $2, 'admin@example.com')`, [people.comp, new Date(now.getTime() + DAY)]);
  for (const id of Object.values(people)) {
    const p = await k.store.create(id, 'Song');
    await exportOf(id, p.id, 'old', 90);
  }

  expect(await expireExports(k.db, k.store, now)).toBe(0);
  for (const id of Object.values(people)) expect(await stems(id, 'song')).toEqual(['old']);
});

test('a second run deletes nothing more', async () => {
  const k = kit();
  const free = (await ensureUser(k.db, 'free@example.com')).id;
  const a = await k.store.create(free, 'A');
  const b = await k.store.create(free, 'B');
  await exportOf(free, a.id, 'one', 40);
  await exportOf(free, b.id, 'two', 35);
  await exportOf(free, b.id, 'three', 2);

  expect(await expireExports(k.db, k.store, now)).toBe(2);
  expect(await expireExports(k.db, k.store, now)).toBe(0);
  expect(await stems(free, a.id)).toEqual([]);
  expect(await stems(free, b.id)).toEqual(['three']);
  expect((await k.store.list(free)).map((p) => p.name).sort()).toEqual(['A', 'B']);
});
