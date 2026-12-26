// The model choice (ai/routing.ts): who may use "Always use the best model", and when the router's own cost is
// recorded.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createUser, setSubscription } from '../billing/testing';
import { createTestDb, type TestDb } from '../db/testing';
import { fakeClient, type ScriptedTurn } from './fake';
import { alwaysBestAvailable, pickModel, recordTurn } from './routing';
import { SpendStopError, type UsageMeter } from './usage';

let t: TestDb;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t?.drop(); });

const now = new Date('2026-11-09T10:00:00Z');
const day = 864e5;

test('"Always use the best model" is for paying Pro only: not past due, not the trial', async () => {
  const sub = async (email: string, status: string) => {
    const id = await createUser(t.db, email);
    await setSubscription(t.db, id, { plan: 'pro', status, start: new Date(now.getTime() - 20 * day), end: new Date(now.getTime() + 10 * day) });
    return id;
  };
  expect(await alwaysBestAvailable(t.db, await sub('active@example.com', 'active'), now)).toBe(true);
  // a payment that failed: inside its grace period the plan is still Pro, but the person is not paying
  expect(await alwaysBestAvailable(t.db, await sub('pastdue@example.com', 'past_due'), now)).toBe(false);
  expect(await alwaysBestAvailable(t.db, await sub('trial@example.com', 'trialing'), now)).toBe(false);
});

const route: ScriptedTurn = { tools: [{ name: 'route', input: { tier: 'small', unhappy: false } }], usage: { input_tokens: 500, output_tokens: 20 } };

test('hosted: the meter learns the person\'s pool before the router\'s cost is recorded', async () => {
  const userId = await createUser(t.db, 'router-order@example.com');
  const projectId = (await t.db.query<{ id: string }>(
    "insert into projects (owner_id, slug, name, code) values ($1, 'a', 'a', '') returning id", [userId])).rows[0].id;
  const order: string[] = [];
  const usage: UsageMeter = {
    record: async (model) => { order.push(`record:${model}`); return 0.001; },
    spentToday: async () => 0,
    assertUnderCap: async () => { order.push('check'); },
  };
  await pickModel({ db: t.db, client: fakeClient([route]), usage, userId, projectId, request: 'add a kick', chat: [], deep: false, hosted: true, now });
  expect(order).toEqual(['check', 'record:claude-haiku-5-5']);
});

test('hosted: a limit already reached skips the router call (the turn then stops with the limit\'s message)', async () => {
  const userId = await createUser(t.db, 'router-capped@example.com');
  const projectId = (await t.db.query<{ id: string }>(
    "insert into projects (owner_id, slug, name, code) values ($1, 'b', 'b', '') returning id", [userId])).rows[0].id;
  const client = fakeClient([route]);
  const recorded: string[] = [];
  const usage: UsageMeter = {
    record: async (model) => { recorded.push(model); return 0.001; },
    spentToday: async () => 0,
    assertUnderCap: async () => { throw new SpendStopError('limit', 'allowance', false); },
  };
  const choice = await pickModel({ db: t.db, client, usage, userId, projectId, request: 'add a kick', chat: [], deep: false, hosted: true, now });
  expect(client.calls).toHaveLength(0);
  expect(recorded).toEqual([]);
  expect(choice.router).toBeNull();
});

test('the route event gets how the turn went: first check, fix rounds, tool rounds, time', async () => {
  const userId = await createUser(t.db, 'router-stats@example.com');
  const projectId = (await t.db.query<{ id: string }>(
    "insert into projects (owner_id, slug, name, code) values ($1, 'c', 'c', '') returning id", [userId])).rows[0].id;
  const usage: UsageMeter = { record: async () => 0.001, spentToday: async () => 0, assertUnderCap: async () => {} };
  const choice = await pickModel({ db: t.db, client: fakeClient([route]), usage, userId, projectId, request: 'add a kick', chat: [], deep: false, hosted: true, now });
  expect(choice.eventId).toBeTruthy();
  await recordTurn(t.db, choice.eventId, { firstCheckOk: false, fixRounds: 2, toolRounds: 4, turnMs: 12_345 });
  const row = (await t.db.query('select first_check_ok, fix_rounds, tool_rounds, turn_ms from route_events where id = $1', [choice.eventId])).rows[0];
  expect(row).toEqual({ first_check_ok: false, fix_rounds: 2, tool_rounds: 4, turn_ms: 12345 });
});
