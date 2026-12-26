// The database keeps at most SOUND_GAPS_PER_DAY rows per person in any 24 hours (migration 050).
import { afterAll, beforeAll, expect, test } from 'vitest';
import { ensureUser } from '../auth/context';
import { createTestDb, type TestDb } from '../db/testing';

const SOUND_GAPS_PER_DAY = 5;
let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t?.drop(); });

test('a person logs at most 5 missing sounds a day; others are not held back by them', async () => {
  const a = (await ensureUser(t.db, 'gaps-a@localhost')).id;
  const b = (await ensureUser(t.db, 'gaps-b@localhost')).id;
  const add = (user: string, sound: string, at = new Date()) =>
    t.db.query('insert into sound_gaps (user_id, sound, kind, used_instead, created_at) values ($1, $2, $3, $4, $5)', [user, sound, 'sound', '', at]);
  for (let i = 0; i < 8; i++) await add(a, `made up ${i}`);
  await add(b, 'oud');
  const count = async (user: string) => (await t.db.query<{ n: number }>('select count(*)::int as n from sound_gaps where user_id = $1', [user])).rows[0].n;
  expect(await count(a)).toBe(SOUND_GAPS_PER_DAY);
  expect(await count(b)).toBe(1);
  // a day later the person may log again
  await add(a, 'theremin', new Date(Date.now() + 25 * 3600e3));
  expect(await count(a)).toBe(SOUND_GAPS_PER_DAY + 1);
});
