import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { createTestDb, type TestDb } from '../db/testing';
import { hitRate, rateMessage } from './limits';
import { createSession, deleteSession, deleteUserSessions, purgeExpiredSessions, readSession, sampleTokens, sign, unsign } from './sessions';

let t: TestDb;
let userId: string;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t?.drop(); });
beforeEach(async () => {
  await t.db.query('truncate users, rate_limits cascade');
  userId = (await t.db.query(`insert into users (email, name) values ('s@example.com', 'S') returning id`)).rows[0].id;
});

test('a session reads back its user until it expires or is deleted', async () => {
  const t0 = new Date('2026-10-01T00:00:00Z');
  const token = await createSession(t.db, userId, { userAgent: 'ua', ip: '::ffff:127.0.0.1' }, t0);
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(await readSession(t.db, token, t0)).toEqual({ user: { id: userId, email: 's@example.com', name: 'S', avatarUrl: null }, refreshed: false });
  expect(await readSession(t.db, token + 'x', t0)).toBeNull();
  expect(await readSession(t.db, undefined, t0)).toBeNull();
  // sliding: used after 2 days, the expiry moves to 30 days from then
  const t2 = new Date('2026-10-03T00:00:00Z');
  expect((await readSession(t.db, token, t2))!.refreshed).toBe(true);
  expect((await readSession(t.db, token, new Date('2026-10-03T12:00:00Z')))!.refreshed).toBe(false);
  expect(await readSession(t.db, token, new Date('2026-11-02T00:00:01Z'))).toBeNull();
  expect(await purgeExpiredSessions(t.db, new Date('2026-11-03T00:00:00Z'))).toBe(1);
  const other = await createSession(t.db, userId);
  await deleteSession(t.db, other);
  expect(await readSession(t.db, other)).toBeNull();
});

test('signed values are bound to their secret and purpose', () => {
  const v = sign('secret-a', 'one', 'data.with.dots');
  expect(unsign('secret-a', 'one', v)).toBe('data.with.dots');
  expect(unsign('secret-b', 'one', v)).toBeNull();
  expect(unsign('secret-a', 'two', v)).toBeNull();
  expect(unsign('secret-a', 'one', v.slice(0, -1) + (v.endsWith('A') ? 'B' : 'A'))).toBeNull();
  expect(unsign('secret-a', 'one', 'nodot')).toBeNull();
});

test('sample tokens name one user and expire', () => {
  let now = 1_000_000;
  const tokens = sampleTokens('secret', 60_000, () => now);
  const tok = tokens.issue('user-1');
  expect(tokens.verify(tok)).toBe('user-1');
  expect(sampleTokens('other', 60_000, () => now).verify(tok)).toBeNull();
  now += 61_000;
  expect(tokens.verify(tok)).toBeNull();
});

test('a sample token can name one project and the person\'s token epoch; old tokens read back without them', () => {
  const tokens = sampleTokens('secret', 60_000, () => 1_000_000);
  const scoped = tokens.issue('user-1', { project: 'p-uuid-1', epoch: 3 });
  expect(tokens.verify(scoped)).toBe('user-1');
  expect(tokens.claims(scoped)).toMatchObject({ userId: 'user-1', project: 'p-uuid-1', epoch: 3 });
  expect(tokens.claims(tokens.issue('user-1'))).toMatchObject({ userId: 'user-1', project: null, epoch: null, expiresAt: 1_060_000 });
  // the project and epoch are signed: changing them breaks the token
  const [data, mac] = [scoped.slice(0, scoped.lastIndexOf('.')), scoped.slice(scoped.lastIndexOf('.') + 1)];
  expect(tokens.claims(`${data.replace('p-uuid-1', 'p-uuid-2')}.${mac}`)).toBeNull();
});

test('"Sign out everywhere" moves the person\'s sample-token epoch on', async () => {
  const tokens = sampleTokens('secret', 60_000, Date.now, { db: t.db });
  expect(await tokens.epoch(userId)).toBe(0);
  await createSession(t.db, userId);
  await deleteUserSessions(t.db, userId);
  expect(await tokens.epoch(userId)).toBe(1);
  // without a database (local mode) there is no epoch to check
  expect(await sampleTokens('secret').epoch(userId)).toBe(0);
});

test('rate limits count per key in fixed windows', async () => {
  const rule = { limit: 2, windowSec: 60 };
  const at = new Date('2026-10-01T00:00:10Z');
  expect((await hitRate(t.db, 'k', rule, at)).ok).toBe(true);
  expect((await hitRate(t.db, 'k', rule, at)).ok).toBe(true);
  const third = await hitRate(t.db, 'k', rule, at);
  expect(third).toEqual({ ok: false, count: 3, retryAfterSec: 50 });
  expect((await hitRate(t.db, 'other', rule, at)).ok).toBe(true);
  expect((await hitRate(t.db, 'k', rule, new Date('2026-10-01T00:01:00Z'))).ok).toBe(true); // next window
  expect(rateMessage('uploads', 50)).toBe('Too many uploads in a short time. Wait 50 seconds and try again.');
  expect(rateMessage('exports', 600)).toBe('Too many downloads in a short time. Wait 10 minutes and try again.');
});
