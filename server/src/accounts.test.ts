import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { ensureUser } from './auth/context';
import { addUsage, setSubscription } from './billing/testing';
import { AccountError, deleteAccount, exportAccount } from './accounts';
import { useKit } from './testkit';
import { tempDir } from './testing/tmp';

const kit = useKit();

async function someone() {
  const k = kit();
  const u = await ensureUser(k.db, 'ana@example.com');
  const p = await k.store.create(u.id, 'Beat');
  await k.store.saveVersion(u.id, p.id, 's("bd sd")', 'manual', 'first');
  await k.store.appendChat(u.id, p.id, { role: 'user', text: 'more drums' });
  await k.files.put(`users/${u.id}/projects/${p.id}/exports/song.mp3`, 'mp3 bytes');
  await addUsage(k.db, u.id, 0.25, new Date());
  await k.db.query('insert into table_nights (id, user_id, doc) values ($1, $2, $3)', ['n1', u.id, JSON.stringify({ name: 'Friday', notes: { a: 'the door is a trap' } })]);
  return { u, p };
}

test('export writes the account, every project with versions and chat, and the files', async () => {
  const { u } = await someone();
  const out = path.join(await tempDir('shawarma-export-'), 'ana');
  const s = await exportAccount(kit().db, kit().files, 'ana@example.com', out);
  expect(s).toMatchObject({ userId: u.id, projects: 1, files: 1 });
  const account = JSON.parse(await fs.readFile(path.join(out, 'account.json'), 'utf8'));
  expect(account.account.email).toBe('ana@example.com');
  expect(account.aiUsageByMonth[0].cost_usd).toBeCloseTo(0.25);
  const [file] = await fs.readdir(path.join(out, 'projects'));
  const project = JSON.parse(await fs.readFile(path.join(out, 'projects', file), 'utf8'));
  expect(project.versions.at(-1).code).toBe('s("bd sd")');
  expect(project.chat[0].body.text).toBe('more drums');
  expect(account.gameNights[0].doc.notes.a, 'their game nights, with the private notes').toBe('the door is a trap');
});

test('delete removes the account, its rows and files; other people are untouched', async () => {
  const k = kit();
  const { u } = await someone();
  await deleteAccount(k.db, k.files, 'ana@example.com');
  expect((await k.db.query('select 1 from users where id = $1', [u.id])).rowCount).toBe(0);
  expect((await k.db.query('select 1 from projects where owner_id = $1', [u.id])).rowCount).toBe(0);
  expect((await k.db.query('select 1 from usage_events where user_id = $1', [u.id])).rowCount).toBe(0);
  expect((await k.db.query('select 1 from table_nights where user_id = $1', [u.id])).rowCount).toBe(0);
  expect(await fs.stat(k.files.path(`users/${u.id}`)).catch(() => null)).toBeNull();
  expect((await k.db.query('select 1 from users where id = $1', [k.owner.id])).rowCount).toBe(1);
});

test('delete refuses someone on Pro unless forced, and unknown emails', async () => {
  const k = kit();
  const { u } = await someone();
  const now = new Date();
  await setSubscription(k.db, u.id, { plan: 'pro', status: 'active', start: now, end: new Date(now.getTime() + 864e5 * 20) });
  await expect(deleteAccount(k.db, k.files, 'ana@example.com')).rejects.toThrow(AccountError);
  await deleteAccount(k.db, k.files, 'ana@example.com', { force: true });
  await expect(deleteAccount(k.db, k.files, 'nobody@example.com')).rejects.toThrow('No account');
});
