import { Hono } from 'hono';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createTestDb, type TestDb } from '../db/testing';
import { ensureUser, localOwner, ownerEmail, type AppEnv } from './context';

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t?.drop(); });

test('ensureUser creates a user once and returns the same one after (email is case-insensitive)', async () => {
  const a = await ensureUser(t.db, 'Someone@Example.com');
  const b = await ensureUser(t.db, 'someone@example.com');
  expect(b.id).toBe(a.id);
  expect(a).toMatchObject({ email: 'Someone@Example.com', name: null, avatarUrl: null });
  const all = await Promise.all([1, 2, 3].map(() => ensureUser(t.db, 'race@example.com')));
  expect(new Set(all.map((u) => u.id)).size).toBe(1);
});

test('localOwner signs every request in as the one owner', async () => {
  const app = new Hono<AppEnv>();
  app.use('*', localOwner(t.db, 'me@localhost'));
  app.get('/who', (c) => c.json(c.get('user')));
  const first = await (await app.request('/who')).json();
  const second = await (await app.request('/who')).json();
  expect(first).toMatchObject({ email: 'me@localhost' });
  expect(second.id).toBe(first.id);
  expect((await t.db.query(`select count(*)::int as n from users where email = 'me@localhost'`)).rows[0].n).toBe(1);
});

test('the owner email comes from SHAWARMA_OWNER_EMAIL, default owner@localhost', () => {
  expect(ownerEmail({})).toBe('owner@localhost');
  expect(ownerEmail({ SHAWARMA_OWNER_EMAIL: ' sam@example.com ' })).toBe('sam@example.com');
});
