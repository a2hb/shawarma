// The Money tab: spend by who it was for (paying, comped, trial, free, visitors), the daily budgets with what
// each has spent today, extra amounts, and the month against the Anthropic limit. Admin only, every change audited.
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { addUsage, createUser } from '../billing/testing';
import { useKit } from '../testkit';
import { createApp } from '../http/routes';
import { addBoost } from '../billing/budgets';
import { houseEmails } from './funnel';
import { moneyReport } from './money';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });
let app: ReturnType<typeof createApp>;
beforeEach(() => { app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, adminEmails: ['boss@example.com'] })); });

const send = (cookie: string, method: string, url: string, json?: unknown) => app.request(url, {
  method, headers: { cookie, ...(method === 'GET' ? {} : ORIGIN), ...(json !== undefined ? { 'content-type': 'application/json' } : {}) },
  ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
});
const ENV = { globalCapUsd: 50, trialCapUsd: 20, tasteCapUsd: 10 };
const NOW = new Date('2026-10-10T12:00:00Z');

test('spend by who it was for: today, 30 days, the month; budgets with what each spent', async () => {
  const db = kit().db;
  const u = await createUser(db, 'a@example.com');
  await addUsage(db, u, 2, new Date('2026-10-10T01:00:00Z'), { audience: 'paid' });
  await addUsage(db, u, 0.3, new Date('2026-10-10T02:00:00Z'), { freeTaste: true });
  await addUsage(db, u, 0.5, new Date('2026-10-10T03:00:00Z'), { audience: 'trial' });
  await addUsage(db, u, 1, new Date('2026-10-02T03:00:00Z'), { audience: 'comp' });
  await db.query(`insert into usage_events (visitor_id, model, input_tokens, output_tokens, cost_usd, created_at, audience)
                  values ('v1', 'claude-haiku-5-5', 1, 1, 0.2, '2026-10-10T04:00:00Z', 'visitor')`);
  const r = await moneyReport(db, ENV, NOW, 200);
  expect(r.today.byAudience).toEqual({ paid: 2, comp: 0, trial: 0.5, free: 0.3, visitor: 0.2, machine: 0 });
  // one row per model call (a round, a router call), not per reply: named so
  expect(r.today.modelCalls).toEqual({ paid: 1, comp: 0, trial: 1, free: 1, visitor: 1, machine: 0 });
  expect(r.today).not.toHaveProperty('replies');
  const pools = Object.fromEntries(r.today.pools.map((p) => [p.pool, [p.spentUsd, p.budgetUsd]]));
  // the backstop counts everyone not paying: 0.3 + 0.5 + 0.2
  expect(pools).toEqual({ visitor: [0.2, 1], free: [0.3, 3], trial: [0.5, 2], global: [1, 5] });
  expect(r.daily).toHaveLength(30);
  expect(r.daily[29].day).toBe('2026-10-10');
  expect(r.daily.find((d) => d.day === '2026-10-02')?.byAudience.comp).toBe(1);
  expect(r.month).toMatchObject({ spentUsd: 4, limitUsd: 200, day: 10, daysInMonth: 31 });
  // spent so far + what is left of today's $5 backstop + $5 for each of the 21 days after today
  expect(r.month.worstCaseUsd).toBeCloseTo(4 + 4 + 5 * 21, 6);
});

test('the admin sets a daily amount, adds and cancels extra money; each change is audited; others get 403', async () => {
  const boss = await signIn(app, { email: 'boss@example.com' });
  const other = await signIn(app, { email: 'someone@example.com' });
  expect((await send(other.cookie, 'PUT', '/api/admin/budgets/visitor', { dailyUsd: 9 })).status).toBe(403);
  const set = await send(boss.cookie, 'PUT', '/api/admin/budgets/visitor', { dailyUsd: 2.5 });
  expect(set.status).toBe(200);
  expect((await set.json()).today.pools.find((p: { pool: string }) => p.pool === 'visitor')).toMatchObject({ dailyUsd: 2.5, budgetUsd: 2.5 });
  const boosted = await (await send(boss.cookie, 'POST', '/api/admin/budgets/boosts', { pool: 'visitor', extraUsd: 10, days: 3, note: 'TikTok promo' })).json();
  expect(boosted.boosts).toHaveLength(1);
  expect(boosted.today.pools.find((p: { pool: string }) => p.pool === 'visitor').budgetUsd).toBe(12.5);
  expect(boosted.today.pools.find((p: { pool: string }) => p.pool === 'global').budgetUsd).toBe(15);
  const cancelled = await (await send(boss.cookie, 'POST', `/api/admin/budgets/boosts/${boosted.boosts[0].id}/cancel`, {})).json();
  expect(cancelled.boosts).toEqual([]);
  expect((await send(boss.cookie, 'PUT', '/api/admin/budgets/visitor', { dailyUsd: -3 })).status).toBe(400);
  expect((await send(boss.cookie, 'PUT', '/api/admin/budgets/nope', { dailyUsd: 3 })).status).toBe(400);
  expect((await send(boss.cookie, 'POST', '/api/admin/budgets/boosts/999/cancel', {})).status).toBe(404);
  const audit = await kit().db.query('select action, detail from admin_audit order by id');
  expect(audit.rows.map((r) => r.action)).toEqual(['set_budget', 'add_boost', 'cancel_boost']);
  expect(audit.rows[0].detail).toEqual({ pool: 'visitor', dailyUsd: 2.5 });
});

// the worst case counts the extra money (boosts) on each day still to come, not only today's.
test('the worst case adds the boosts that cover each day left, on every pool', async () => {
  const db = kit().db;
  const day5 = new Date('2026-11-05T12:00:00Z');   // 30-day month, 25 days after today
  await addBoost(db, { pool: 'free', extraUsd: 20, days: 30 }, 'boss@example.com', day5);
  await addBoost(db, { pool: 'visitor', extraUsd: 10, days: 3 }, 'boss@example.com', day5);   // today, the 6th, the 7th
  const r = await moneyReport(db, ENV, day5, 200);
  // nothing spent; today: $5 + $30 left; the 25 days after: $5 + $20 each, plus $10 on 2 of them
  expect(r.month.worstCaseUsd).toBeCloseTo(35 + 25 * 25 + 2 * 10, 6);
  expect(r.month.worstCaseUsd).toBeGreaterThan(r.month.limitUsd);
});

// tracks made before sign-up are the visitor tracks made, and chat turns are routed requests, not rows.
test('tracks made before sign-up and chat turns are counted as such, not as model calls', async () => {
  const db = kit().db;
  const u = await createUser(db, 'a@example.com');
  // one visitor track that took 3 model rounds
  for (let i = 0; i < 3; i++) await db.query(`insert into usage_events (visitor_id, model, input_tokens, output_tokens, cost_usd, created_at, audience)
                  values ('v1', 'claude-haiku-5-5', 1, 1, 0.01, '2026-10-10T04:00:00Z', 'visitor')`);
  await db.query(`insert into visitor_songs (id, visitor_id, request, code, created_at) values ('t1', 'v1', 'a beat', 's("bd")', '2026-10-10T04:00:00Z')`);
  // one chat turn: a router call and 2 rounds
  for (let i = 0; i < 3; i++) await addUsage(db, u, 0.05, new Date('2026-10-10T05:00:00Z'), { audience: 'paid' });
  await db.query(`insert into route_events (user_id, model, effort, reason, created_at) values ($1, 'claude-opus-5-5', 'high', 'big', '2026-10-10T05:00:00Z')`, [u]);
  const r = await moneyReport(db, ENV, NOW, 200);
  expect(r.today.visitorTracks).toBe(1);
  expect(r.today.chatTurns).toBe(1);
  expect(r.today.modelCalls).toMatchObject({ visitor: 3, paid: 3 });
});

// the house's own accounts (SHAWARMA_ADMIN_EMAILS, SHAWARMA_HOUSE_EMAILS) are left out of today's and the 30 days'
// numbers, shown apart; the month still counts every call (the Anthropic limit does).
test('house accounts are left out of the spend by who it was for, and shown apart', async () => {
  const db = kit().db;
  const boss = await createUser(db, 'Boss@example.com');
  const tester = await createUser(db, 'qa@example.com');
  const real = await createUser(db, 'real@example.com');
  await addUsage(db, boss, 3, new Date('2026-10-10T01:00:00Z'), { audience: 'comp' });
  await addUsage(db, tester, 1, new Date('2026-10-10T01:00:00Z'), { freeTaste: true });
  await addUsage(db, real, 2, new Date('2026-10-10T01:00:00Z'), { audience: 'paid' });
  await db.query(`insert into route_events (user_id, model, effort, reason, created_at) values ($1, 'm', 'e', 'r', '2026-10-10T01:00:00Z')`, [boss]);
  const house = new Set(['boss@example.com', 'qa@example.com']);
  const r = await moneyReport(db, ENV, NOW, 200, house);
  expect(r.today.byAudience).toEqual({ paid: 2, comp: 0, trial: 0, free: 0, visitor: 0, machine: 0 });
  expect(r.today.modelCalls).toEqual({ paid: 1, comp: 0, trial: 0, free: 0, visitor: 0, machine: 0 });
  expect(r.today.chatTurns).toBe(0);
  expect(r.today.houseUsd).toBe(4);
  expect(r.daily[29].byAudience).toEqual({ paid: 2, comp: 0, trial: 0, free: 0, visitor: 0, machine: 0 });
  expect(r.month.spentUsd).toBe(6);
});

test('the house list is SHAWARMA_ADMIN_EMAILS and SHAWARMA_HOUSE_EMAILS together', () => {
  expect([...houseEmails({ SHAWARMA_ADMIN_EMAILS: 'Boss@example.com, x', SHAWARMA_HOUSE_EMAILS: 'qa@example.com,' })].sort())
    .toEqual(['boss@example.com', 'qa@example.com']);
  expect(houseEmails({}).size).toBe(0);
});

test('what the product spends by itself (the come-back mail\'s new version) is its own kind: not the visitors\' budget, inside the backstop over everyone not paying', async () => {
  const db = kit().db;
  await db.query(`insert into usage_events (visitor_id, model, input_tokens, output_tokens, cost_usd, created_at, audience)
                  values ('v1', 'claude-haiku-5-5', 1, 1, 0.2, '2026-10-10T04:00:00Z', 'visitor'),
                         ('comeback-mail', 'claude-haiku-5-5', 1, 1, 0.07, '2026-10-10T05:00:00Z', 'machine')`);
  const r = await moneyReport(db, ENV, NOW, 200);
  expect(r.today.byAudience).toMatchObject({ visitor: 0.2, machine: 0.07 });
  const pools = Object.fromEntries(r.today.pools.map((p) => [p.pool, p.spentUsd]));
  expect(pools.visitor).toBeCloseTo(0.2, 6);
  expect(pools.global).toBeCloseTo(0.27, 6);
  // the release before this one could not write the word; this one can, and every old word still goes in
  await expect(db.query(`insert into usage_events (model, input_tokens, output_tokens, cost_usd, audience) values ('m', 1, 1, 0, 'robot')`)).rejects.toThrow();
});
