// The Spend tab's charts: this month against the Anthropic limit with the month's pace, the last 30 days by
// model, and this month's cost by plan (income is not measured: the server keeps no payment amounts).
import { expect, test } from 'vitest';
import { createUser, setSubscription } from '../billing/testing';
import { useKit } from '../testkit';
import { recordFunnel } from './funnel';
import { anthropicLimitUsd, spendReport } from './admin';

const kit = useKit();
const NOW = new Date('2026-10-10T12:00:00Z');   // day 10 of a 31-day month

async function use(userId: string, model: string, cost: number, at: string, freeTaste = false) {
  await kit().db.query('insert into usage_events (user_id, model, input_tokens, output_tokens, cost_usd, created_at, free_taste) values ($1, $2, 1, 1, $3, $4, $5)',
    [userId, model, cost, at, freeTaste]);
}

test('the month against the limit, and its pace; the limit from SHAWARMA_ANTHROPIC_LIMIT_USD', async () => {
  const db = kit().db;
  const u = await createUser(db, 'a@example.com');
  await use(u, 'claude-opus-5-5', 30, '2026-09-30T23:00:00Z');   // last month
  await use(u, 'claude-opus-5-5', 20, '2026-10-01T01:00:00Z');
  await use(u, 'claude-haiku-5-5', 5, '2026-10-10T11:00:00Z');
  const r = await spendReport(db, NOW, 150);
  expect(r.month).toEqual({ start: '2026-10-01T00:00:00.000Z', spentUsd: 25, forecastUsd: 25 / 10 * 31, limitUsd: 150, day: 10, daysInMonth: 31 });
  expect(anthropicLimitUsd(undefined)).toBe(200);
  expect(anthropicLimitUsd('')).toBe(200);
  expect(anthropicLimitUsd('350')).toBe(350);
  expect(anthropicLimitUsd('-1')).toBe(200);
  expect(anthropicLimitUsd('lots')).toBe(200);
});

test('30 days by model: every day (today last), models most costly first', async () => {
  const db = kit().db;
  const u = await createUser(db, 'a@example.com');
  await use(u, 'claude-haiku-5-5', 1, '2026-10-10T01:00:00Z');
  await use(u, 'claude-haiku-5-5', 1, '2026-10-10T02:00:00Z');
  await use(u, 'claude-opus-5-5', 3, '2026-09-11T05:00:00Z');
  await use(u, 'claude-opus-5-5', 9, '2026-09-10T05:00:00Z');   // 31 days back: outside
  const { daily } = await spendReport(db, NOW);
  expect(daily.models).toEqual(['claude-opus-5-5', 'claude-haiku-5-5']);
  expect(daily.days).toHaveLength(30);
  expect(daily.days[0]).toEqual({ day: '2026-09-11', costUsd: { 'claude-opus-5-5': 3 } });
  expect(daily.days[29]).toEqual({ day: '2026-10-10', costUsd: { 'claude-haiku-5-5': 2 } });
  expect(daily.days[15].costUsd).toEqual({});
});

test('this month by plan: free replies, trials (until the trial ends), Pro; income only as what is known', async () => {
  const db = kit().db;
  const free = await createUser(db, 'f@example.com');
  await use(free, 'claude-haiku-5-5', 0.5, '2026-10-02T00:00:00Z', true);
  const t = await createUser(db, 't@example.com');
  await recordFunnel(db, t, 'trial_started', 's', {}, new Date('2026-10-01T00:00:00Z'));
  await setSubscription(db, t, { plan: 'pro', status: 'active', start: new Date('2026-10-08T00:00:00Z'), end: new Date('2026-11-08T00:00:00Z'), trialEnd: new Date('2026-10-08T00:00:00Z') });
  await use(t, 'claude-sonnet-5-5', 1, '2026-10-03T00:00:00Z');   // on the trial
  await use(t, 'claude-sonnet-5-5', 2, '2026-10-09T00:00:00Z');   // paid by then
  const c = await createUser(db, 'c@example.com');
  await db.query("insert into plan_overrides (user_id, until, created_by) values ($1, '2027-01-01', 'boss@example.com')", [c]);
  await use(c, 'claude-opus-5-5', 4, '2026-10-05T00:00:00Z');
  await db.query("insert into topups (user_id, polar_order_id, pack, price_usd, credit_usd, created_at) values ($1, 'o1', '10', 10, 6, '2026-10-04T00:00:00Z'), ($1, 'o2', '5', 5, 3, '2026-09-04T00:00:00Z')", [t]);
  await db.query("insert into topups (user_id, polar_order_id, pack, price_usd, credit_usd, created_at, refunded) values ($1, 'o3', '5', 5, 3, '2026-10-05T00:00:00Z', true)", [t]);
  const r = await spendReport(db, NOW);
  expect(r.byPlan).toEqual([
    { plan: 'free_taste', costUsd: 0.5, replies: 1, people: 1 },
    { plan: 'trial', costUsd: 1, replies: 1, people: 1 },
    { plan: 'pro', costUsd: 6, replies: 2, people: 2 },
    { plan: 'studio', costUsd: 0, replies: 0, people: 0 },
  ]);
  expect(r.income).toEqual({ measured: false, paidPro: 1, paidStudio: 0, topUpsUsd: 10, tracks: [] });
});

test('"Take this track with you": paid tracks per currency, this month in income and the last 30 days apart, refunds not counted', async () => {
  const db = kit().db;
  const u = await createUser(db, 'buyer@example.com');
  const row = (order: string, currency: string, amount: number, at: string, refunded: string | null = null) => db.query(
    `insert into track_purchases (user_id, project_id, polar_order_id, currency, amount, refunded_at, created_at) values ($1, gen_random_uuid(), $2, $3, $4, $5, $6)`,
    [u, order, currency, amount, refunded, at]);
  await row('t1', 'sar', 1900, '2026-10-03T00:00:00Z');
  await row('t2', 'sar', 1900, '2026-10-09T00:00:00Z');
  await row('t3', 'usd', 575, '2026-09-20T00:00:00Z');                       // last month, inside 30 days
  await row('t4', 'usd', 500, '2026-10-05T00:00:00Z', '2026-10-06T00:00:00Z'); // refunded
  const r = await spendReport(db, NOW);
  expect(r.income.tracks).toEqual([{ currency: 'SAR', bought: 2, paid: 38 }]);
  expect(r.tracks).toEqual({ byCurrency: [{ currency: 'SAR', bought: 2, paid: 38 }, { currency: 'USD', bought: 1, paid: 5.75 }], refunded: 1 });
});

test('"Take this track": the price before tax (the order\'s subtotal) is shown, and extra orders are never counted', async () => {
  const db = kit().db;
  const u = await createUser(db, 'subtotal@example.com');
  const row = (order: string, currency: string, amount: number, subtotal: number | null, extra = false, refunded: string | null = null) => db.query(
    `insert into track_purchases (user_id, project_id, polar_order_id, currency, amount, subtotal, extra, refunded_at, created_at)
     values ($1, gen_random_uuid(), $2, $3, $4, $5, $6, $7, '2026-10-05T00:00:00Z')`, [u, order, currency, amount, subtotal, extra, refunded]);
  await row('s1', 'usd', 575, 500);                 // $5 + tax
  await row('s2', 'usd', 575, 500, true);           // a duplicate order to refund: not income
  await row('s3', 'sar', 1900, 1652);               // SAR 19 with VAT inside: SAR 16.52 before it
  await row('s4', 'usd', 575, null);                // an order that named no subtotal: its total
  await row('s5', 'usd', 575, 500, true, '2026-10-06T00:00:00Z');   // a refunded duplicate: not a refund of income
  const r = await spendReport(db, NOW);
  expect(r.income.tracks).toEqual([{ currency: 'SAR', bought: 1, paid: 16.52 }, { currency: 'USD', bought: 2, paid: 10.75 }]);
  expect(r.tracks).toEqual({ byCurrency: [{ currency: 'SAR', bought: 1, paid: 16.52 }, { currency: 'USD', bought: 2, paid: 10.75 }], refunded: 0 });
});

test('nothing yet: zeros, 30 empty days, no models', async () => {
  const r = await spendReport(kit().db, NOW);
  expect(r.month).toMatchObject({ spentUsd: 0, forecastUsd: 0 });
  expect(r.daily.models).toEqual([]);
  expect(r.daily.days.every((d) => Object.keys(d.costUsd).length === 0)).toBe(true);
  expect(r.byPlan.map((p) => p.costUsd)).toEqual([0, 0, 0, 0]);
});
