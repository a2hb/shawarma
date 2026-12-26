import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { ensureUser } from '../auth/context';
import { createTestDb, type TestDb } from '../db/testing';
import { costUsd, localDay, SpendCapError, UsageLedger } from './usage';

let t: TestDb;
let user: string;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t?.drop(); });
beforeEach(async () => {
  await t.db.query('truncate users cascade');
  user = (await ensureUser(t.db, 'me@localhost')).id;
});

test('costUsd uses opus 5.5 rates', () => {
  expect(costUsd({ input_tokens: 1_000_000, output_tokens: 0 })).toBeCloseTo(4);
  expect(costUsd({ input_tokens: 0, output_tokens: 1_000_000 })).toBeCloseTo(20);
  expect(costUsd({ input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 1_000_000 })).toBeCloseTo(0.2);
  expect(costUsd({ input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 1_000_000 })).toBeCloseTo(5);
});

test('costUsd: the 5.6 models at their own rates, with cache reads and writes', () => {
  const m = 1_000_000;
  const all = (model: string) => [{ input_tokens: m, output_tokens: 0 }, { input_tokens: 0, output_tokens: m }, { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: m }, { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: m }].map((u) => Number(costUsd(u, model).toFixed(4)));
  expect(all('claude-opus-5-6')).toEqual([4, 20, 0.2, 5]);
  expect(all('claude-sonnet-5-6')).toEqual([2, 10, 0.1, 2.5]);
});

test('cap blocks once today\'s spend reaches it', async () => {
  const log = new UsageLedger(t.db, 0.01);
  await log.assertUnderCap(user);
  expect(await log.record(user, null, 'claude-opus-5-5', { input_tokens: 5000, output_tokens: 0 })).toBeCloseTo(0.02);
  expect(await log.spentToday(user)).toBeCloseTo(0.02);
  await expect(log.assertUnderCap(user)).rejects.toThrow(SpendCapError);
});

test('each response is one usage_events row with its tokens and cost; spend is per user, or for everyone', async () => {
  const log = new UsageLedger(t.db, 5);
  const other = (await ensureUser(t.db, 'other@example.com')).id;
  await log.record(user, null, 'claude-opus-5-5', { input_tokens: 1000, output_tokens: 10, cache_read_input_tokens: 7, cache_creation_input_tokens: 3 });
  await log.meter(other, null).record('claude-opus-5-5', { input_tokens: 1000, output_tokens: 0 });
  const rows = (await t.db.query('select user_id, project_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd from usage_events order by id')).rows;
  expect(rows[0]).toMatchObject({ user_id: user, project_id: null, model: 'claude-opus-5-5', input_tokens: 1000, output_tokens: 10, cache_read_tokens: 7, cache_write_tokens: 3 });
  const mine = costUsd({ input_tokens: 1000, output_tokens: 10, cache_read_input_tokens: 7, cache_creation_input_tokens: 3 });
  expect(rows[0].cost_usd).toBeCloseTo(mine, 6);
  expect(await log.spentToday(user)).toBeCloseTo(mine, 6);
  expect(await log.meter(other, null).spentToday()).toBeCloseTo(0.004, 6);
  expect(await log.spentToday()).toBeCloseTo(mine + 0.004, 6);
});

test('a fallback-served response is priced per iteration by the serving model', () => {
  const usage = {
    input_tokens: 2_000_000, output_tokens: 1_000_000,
    iterations: [
      { type: 'message', model: 'claude-opus-5-5', input_tokens: 1_000_000, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      { type: 'fallback_message', model: 'claude-sonnet-5-5', input_tokens: 1_000_000, output_tokens: 1_000_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    ],
  };
  expect(costUsd(usage, 'claude-opus-5-5')).toBeCloseTo(4 + 2 + 10);
});

test('without a fallback entry the requested model rate is used; unknown models err high', () => {
  const its = [{ type: 'message', model: 'claude-opus-5-5', input_tokens: 1_000_000, output_tokens: 0 }];
  expect(costUsd({ input_tokens: 1_000_000, output_tokens: 0, iterations: its }, 'claude-opus-5-5')).toBeCloseTo(4);
  const unknown = [{ type: 'fallback_message', model: 'claude-future-9', input_tokens: 1_000_000, output_tokens: 0 }];
  expect(costUsd({ input_tokens: 1_000_000, output_tokens: 0, iterations: unknown }, 'claude-opus-5-5')).toBeCloseTo(10);
});

describe('the daily cap follows the local day, not the UTC day', () => {
  const tz = process.env.TZ;
  beforeEach(() => { process.env.TZ = 'Asia/Riyadh'; }); // UTC+3, no DST
  afterEach(() => { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; });

  const at = (iso: string) => () => new Date(iso);
  const spendAt = async (iso: string) => new UsageLedger(t.db, 1, at(iso)).record(user, null, 'claude-opus-5-5', { input_tokens: 250_000, output_tokens: 0 }); // $1

  test('spend late on a UTC day counts toward the local day it happened in', async () => {
    await spendAt('2026-10-10T22:30:00Z'); // 01:30 local, 11 Oct
    const log = new UsageLedger(t.db, 1, at('2026-10-11T00:30:00Z')); // 03:30 local, 11 Oct; UTC date differs
    expect(localDay(new Date('2026-10-10T22:30:00Z'))).toBe('2026-10-11');
    expect(await log.spentToday(user)).toBeCloseTo(1);
    await expect(log.assertUnderCap(user)).rejects.toThrow(SpendCapError);
  });

  test('day rollover: the cap resets at local midnight even when the UTC date is unchanged', async () => {
    await spendAt('2026-10-10T20:59:00Z'); // 23:59 local, 10 Oct
    const before = new UsageLedger(t.db, 1, at('2026-10-10T20:59:30Z')); // 23:59:30 local
    await expect(before.assertUnderCap(user)).rejects.toThrow(SpendCapError);
    const after = new UsageLedger(t.db, 1, at('2026-10-10T21:01:00Z')); // 00:01 local, 11 Oct; still 10 Oct in UTC
    expect(await after.spentToday(user)).toBe(0);
    await after.assertUnderCap(user);
  });
});

test('the model argument is honoured: a non-default model is priced (and logged) at its own rate', async () => {
  expect(costUsd({ input_tokens: 1_000_000, output_tokens: 1_000_000 }, 'claude-sonnet-5-5')).toBeCloseTo(2 + 10);
  expect(costUsd({ input_tokens: 1_000_000, output_tokens: 0 }, 'claude-haiku-5-5')).toBeCloseTo(0.1);
  // iterations without a fallback entry still use the model argument
  const its = [{ type: 'message', model: null, input_tokens: 1_000_000, output_tokens: 0 }];
  expect(costUsd({ input_tokens: 1_000_000, output_tokens: 0, iterations: its }, 'claude-sonnet-5-5')).toBeCloseTo(2);
  // fallback iterations without a model field are priced at the model argument's rate
  const fb = [
    { type: 'message', input_tokens: 1_000_000, output_tokens: 0 },
    { type: 'fallback_message', model: 'claude-opus-5', input_tokens: 1_000_000, output_tokens: 0 },
  ];
  expect(costUsd({ input_tokens: 2_000_000, output_tokens: 0, iterations: fb }, 'claude-sonnet-5-5')).toBeCloseTo(2 + 5);
  const cost = await new UsageLedger(t.db, 5).record(user, null, 'claude-sonnet-5-5', { input_tokens: 1_000_000, output_tokens: 0 });
  expect(cost).toBeCloseTo(2);
  expect((await t.db.query('select model, cost_usd from usage_events')).rows).toEqual([{ model: 'claude-sonnet-5-5', cost_usd: 2 }]);
});
