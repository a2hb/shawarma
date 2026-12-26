// Top-up charges at the same time: the overage is taken once, and one over-used pack never eats into another.
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { createTestDb, type TestDb } from '../db/testing';
import { addUsage, createUser, setSubscription } from './testing';
import { chargeTopUps, recordTopUp, topUpLeft } from './topups';

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t?.drop(); });
beforeEach(async () => { await t.db.query('truncate users cascade'); });

const now = new Date();
async function paidPro(email: string) {
  const u = await createUser(t.db, email);
  await setSubscription(t.db, u, { plan: 'pro', status: 'active', start: new Date(now.getTime() - 864e5), end: new Date(now.getTime() + 29 * 864e5) });
  return u;
}
const used = async (u: string) => (await t.db.query<{ n: number }>('select coalesce(sum(used_usd), 0)::float8 as n from topups where user_id = $1', [u])).rows[0].n;

test('two rounds recorded together take the overage once, not once each', async () => {
  const u = await paidPro('maker+p098@example.com');
  await recordTopUp(t.db, u, 'ord_5', '5', new Date(now.getTime() - 3000));
  await recordTopUp(t.db, u, 'ord_10', '10', new Date(now.getTime() - 2000));
  await addUsage(t.db, u, 5.9, new Date(now.getTime() - 60_000));
  // a chat round and a palette call, both $0.20, recorded at about the same time: $6.30 spent, $0.30 over
  await addUsage(t.db, u, 0.2, new Date(now.getTime() - 1000));
  await addUsage(t.db, u, 0.2, new Date(now.getTime() - 1000));
  await Promise.all([chargeTopUps(t.db, u, 0.2, now), chargeTopUps(t.db, u, 0.2, now)]);
  expect(await used(u)).toBeCloseTo(0.3, 6);
  // a later call with nothing new past the allowance takes nothing more
  await chargeTopUps(t.db, u, 0.05, now);
  expect(await used(u)).toBeCloseTo(0.3, 6);
});

test('a pack never goes past its credit, and an over-used row does not lower the others', async () => {
  const u = await paidPro('maker+b098b@example.com');
  await recordTopUp(t.db, u, 'ord_a', '5', new Date(now.getTime() - 3000));
  await recordTopUp(t.db, u, 'ord_b', '10', new Date(now.getTime() - 2000));
  // a row over-used by the old code
  await t.db.query(`update topups set used_usd = credit_usd + 0.4 where polar_order_id = 'ord_a'`);
  expect(await topUpLeft(t.db, u)).toBeCloseTo(5);
  const rows = (await t.db.query(`select polar_order_id, (used_usd <= credit_usd) as within from topups where user_id = $1 order by id`, [u])).rows;
  await t.db.query(`update topups set used_usd = 0 where user_id = $1`, [u]);
  await addUsage(t.db, u, 6 + 3, new Date(now.getTime() - 1000));
  await chargeTopUps(t.db, u, 3, now);
  const after = (await t.db.query<{ used: number; credit: number }>(`select used_usd::float8 as used, credit_usd::float8 as credit from topups where user_id = $1 order by id`, [u])).rows;
  expect(after[0].used).toBeCloseTo(after[0].credit);
  expect(after[1].used).toBeCloseTo(3 - after[0].credit);
  expect(rows).toHaveLength(2);
});
