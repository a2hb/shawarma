// The admin dashboard's own reads (operator/dashboard.ts, operator/activity.ts): activity, subscriptions, revenue (MRR from the subscriptions'
// own prices), one-off payments, the plain comps (list and a new one by address) and the audit log. Admin only.
import { LIBRARY_PAGES } from '@shawarma/shared';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { createUser, setSubscription } from '../billing/testing';
import { createApp } from '../http/routes';
import { useKit } from '../testkit';
import { recordFunnel } from './funnel';
import { auditLog, listComps, monthlyUsd, paymentsReport, revenueReport, subscriptionsReport, toUsd } from './dashboard';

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
const NOW = new Date('2026-11-11T12:00:00Z');
const day = 864e5;
const later = (d: number) => new Date(NOW.getTime() + d * day);

test('a subscription in dollars a month: its own charge (riyals at the peg, a year in twelfths), else the plan price', () => {
  expect(toUsd('usd', 1200)).toBe(12);
  expect(toUsd('sar', 4900)).toBeCloseTo(13.07, 2);
  expect(monthlyUsd('pro', 'month', 'usd', 1200)).toBe(12);
  expect(monthlyUsd('pro', 'year', 'usd', 12000)).toBe(10);
  expect(monthlyUsd('pro', 'month', 'sar', 4900)).toBe(13.07);
  expect(monthlyUsd('studio', 'month', null, null)).toBe(29);
  expect(monthlyUsd('studio', 'year', null, null)).toBe(24.17);
});

async function seedSubs() {
  const db = kit().db;
  const mk = async (email: string, s: Parameters<typeof setSubscription>[2], charge?: [string, number], interval = 'month') => {
    const id = await createUser(db, email);
    await setSubscription(db, id, s);
    await db.query('update subscriptions set billing_interval = $2, charge_currency = $3, charge_amount = $4, polar_subscription_id = $5 where user_id = $1',
      [id, interval, charge?.[0] ?? null, charge?.[1] ?? null, `sub_${email}`]);
    return id;
  };
  const pro = await mk('pro@example.com', { plan: 'pro', status: 'active', end: later(20) }, ['usd', 1200]);
  const sar = await mk('sar@example.com', { plan: 'pro', status: 'active', end: later(10) }, ['sar', 4900]);
  const studio = await mk('studio@example.com', { plan: 'studio', status: 'active', end: later(300) }, ['usd', 29000], 'year');
  const trial = await mk('trial@example.com', { plan: 'pro', status: 'trialing', end: later(5), trialEnd: later(5) });
  const leaving = await mk('leaving@example.com', { plan: 'pro', status: 'active', end: later(3), cancelAtPeriodEnd: true }, ['usd', 1200]);
  const due = await mk('due@example.com', { plan: 'pro', status: 'past_due', end: later(-2) }, ['usd', 1200]);
  // the house's own Pro is left out of every money number
  await mk('boss@example.com', { plan: 'pro', status: 'active', end: later(20) }, ['usd', 1200]);
  return { pro, sar, studio, trial, leaving, due };
}

test('subscriptions: who pays, trials, past due and cancelling, with what each brings a month; the house left out', async () => {
  const ids = await seedSubs();
  const r = await subscriptionsReport(kit().db, NOW, new Set(['boss@example.com']));
  expect(r.counts).toEqual({ paying: 3, trial: 1, past_due: 1, cancelling: 1 });
  const by = Object.fromEntries(r.rows.map((x) => [x.email, x]));
  expect(by['boss@example.com']).toBeUndefined();
  expect(by['trial@example.com']).toMatchObject({ state: 'trial', monthlyUsd: 0, userId: ids.trial });
  expect(by['sar@example.com']).toMatchObject({ state: 'paying', monthlyUsd: 13.07, price: { currency: 'SAR', amount: 49 } });
  expect(by['studio@example.com']).toMatchObject({ plan: 'studio', interval: 'year', monthlyUsd: 24.17 });
  expect(by['leaving@example.com'].state).toBe('cancelling');
});

test('revenue: MRR from the charged subscriptions, new and lost this month priced, MRR by month worked back', async () => {
  const db = kit().db;
  const ids = await seedSubs();
  // converted this month (Pro monthly, $12) and in October; one churned this month (a yearly Studio from its trial meta)
  await recordFunnel(db, ids.pro, 'trial_converted', 'sub_pro@example.com', {}, new Date('2026-11-03T10:00:00Z'));
  await recordFunnel(db, ids.sar, 'trial_converted', 'sub_sar@example.com', {}, new Date('2026-10-20T10:00:00Z'));
  const gone = await createUser(db, 'gone@example.com');
  await recordFunnel(db, gone, 'trial_started', 'sub_gone', { interval: 'month' }, new Date('2026-09-01T10:00:00Z'));
  await recordFunnel(db, gone, 'churned', 'sub_gone', {}, new Date('2026-11-05T10:00:00Z'));
  await db.query("insert into topups (user_id, pack, price_usd, credit_usd, created_at, polar_order_id) values ($1, '10', 10, 10, $2, 'top_1')", [ids.pro, new Date('2026-11-04T00:00:00Z')]);
  await db.query(`insert into track_purchases (user_id, project_id, track_name, polar_order_id, currency, amount, subtotal, created_at)
                  values ($1, gen_random_uuid(), 'Rain', 'ord_1', 'sar', 1900, 1652, $2)`, [ids.sar, new Date('2026-11-06T00:00:00Z')]);
  const r = await revenueReport(db, NOW, new Set(['boss@example.com']));
  // 12 + 13.07 + 24.17 (studio yearly) + 12 (cancelling, still paying) + 12 (past due); the trial and the house not
  expect(r.mrrUsd).toBe(73.24);
  expect(r.paying).toBe(5);
  expect(r.newThisMonth).toEqual({ count: 1, usd: 12 });
  expect(r.lostThisMonth).toEqual({ count: 1, usd: 12 });
  expect(r.oneOff).toEqual({ usd: 14.41, count: 2, topUps: { count: 1, usd: 10 }, tracks: { count: 1, usd: 4.41 } });
  expect(r.months.map((m) => m.month)).toEqual(['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']);
  expect(r.months.at(-1)).toEqual({ month: '2026-11', mrrUsd: 73.24, newUsd: 12, lostUsd: 12 });
  // the end of October: today's MRR less November's new, plus November's lost
  expect(r.months.at(-2)).toEqual({ month: '2026-10', mrrUsd: 73.24, newUsd: 13.07, lostUsd: 0 });
  expect(r.months.at(-3)?.mrrUsd).toBe(60.17);
});

test('payments: top-ups and single tracks, newest first, refunds counted apart', async () => {
  const db = kit().db;
  const u = await createUser(db, 'buyer@example.com');
  await db.query("insert into topups (user_id, pack, price_usd, credit_usd, created_at, refunded, polar_order_id) values ($1, '20', 20, 20, $2, true, 'top_2')", [u, new Date('2026-11-01T00:00:00Z')]);
  await db.query("insert into topups (user_id, pack, price_usd, credit_usd, created_at, polar_order_id) values ($1, '10', 10, 10, $2, 'top_3')", [u, new Date('2026-11-02T00:00:00Z')]);
  await db.query(`insert into track_purchases (user_id, project_id, track_name, polar_order_id, currency, amount, created_at)
                  values ($1, gen_random_uuid(), 'Boss at the gate', 'ord_2', 'usd', 500, $2)`, [u, new Date('2026-11-03T00:00:00Z')]);
  const r = await paymentsReport(db, NOW);
  expect(r.rows.map((x) => [x.kind, x.what, x.usd, x.refunded])).toEqual([['track', 'Boss at the gate', 5, false], ['topup', '10', 10, false], ['topup', '20', 20, true]]);
  expect(r.totals).toEqual({ usd: 15, count: 2, refunded: 1, topUpsUsd: 10, tracksUsd: 5 });
});

test('comps: the plain grants only; a new one by address, audited; unknown address 404; others 403', async () => {
  const db = kit().db;
  const boss = await signIn(app, { email: 'boss@example.com' });
  const other = await signIn(app, { email: 'someone@example.com' });
  const friend = await createUser(db, 'Friend@Example.com');
  expect((await send(other.cookie, 'GET', '/api/admin/comps')).status).toBe(403);
  expect((await send(other.cookie, 'POST', '/api/admin/comps', { email: 'friend@example.com', until: '2030-01-31' })).status).toBe(403);
  expect((await send(boss.cookie, 'POST', '/api/admin/comps', { email: 'nobody@example.com', until: '2030-01-31' })).status).toBe(404);
  const r = await send(boss.cookie, 'POST', '/api/admin/comps', { email: 'friend@example.com', until: '2030-01-31', notify: false });
  expect(r.status).toBe(200);
  const body = await r.json();
  expect(body.comps).toEqual([expect.objectContaining({ userId: friend, email: 'Friend@Example.com', until: '2030-01-31T23:59:59.999Z', by: 'boss@example.com' })]);
  // a named offer's grant is not a comp
  const t = await db.query<{ id: string }>(`insert into tests (name, days, ends_at, created_by) values ('Offer', 14, now() + interval '14 days', 'boss@example.com') returning id`);
  const member = await createUser(db, 'member@example.com');
  await db.query("insert into plan_overrides (user_id, until, created_by, test_id) values ($1, now() + interval '9 days', 'boss@example.com', $2)", [member, t.rows[0].id]);
  expect((await listComps(db, new Date())).map((c) => c.email)).toEqual(['Friend@Example.com']);
  const log = await auditLog(db);
  expect(log[0]).toMatchObject({ by: 'boss@example.com', action: 'comp_pro', target: { id: friend, email: 'Friend@Example.com' } });
  const audit = await (await send(boss.cookie, 'GET', '/api/admin/audit')).json();
  expect(audit.entries[0].action).toBe('comp_pro');
});

test('activity: tracks published, dropped with the reason or taken down, pages and packs, with the route that undoes each; there is no To do', async () => {
  const db = kit().db;
  const daily = (id: string, state: string, day: string | null, reason: string | null) => db.query(
    `insert into daily_tracks (id, request_id, request_en, request_ar, title_en, title_ar, code, made_on, state, day, reason, decided_at) values ($1, 'r', 'q', 'q', $1, 't', 's("bd")', '2026-11-10', $2, $3, $4, now())`, [id, state, day, reason]);
  const today = new Date().toISOString().slice(0, 10);
  await daily('aaaaaaaaaaa1', 'passed', today, null);
  await daily('aaaaaaaaaaa2', 'rejected', null, 'It is too quiet');
  await daily('aaaaaaaaaaa3', 'taken_down', '2026-11-01', 'a report');
  await daily('aaaaaaaaaaa4', 'passed', '2199-01-01', null);
  const page = LIBRARY_PAGES[0];
  await db.query(`insert into library_pages (page_id, published_at, published_by) values ($1, now(), 'checks')`, [page.id]);
  await db.query(`insert into loop_packs (month, theme, published_at, published_by, file_key, zip_bytes, files, unpublished_at, unpublished_by, reason) values ('2026-11', 'x', now(), 'checks', 'k', 1, 9, now(), 'boss@example.com', 'a click')`);
  const boss = await signIn(app, { email: 'boss@example.com' });
  expect((await send(boss.cookie, 'GET', '/api/admin/todo')).status).toBe(404);
  const r = await (await send(boss.cookie, 'GET', '/api/admin/activity')).json();
  const by = Object.fromEntries(r.items.map((x: { id: string }) => [x.id, x]));
  expect(by['daily-aaaaaaaaaaa1']).toMatchObject({ type: 'daily', result: 'published', url: `/daily/${today}`, undo: { label: 'Take down', path: '/api/admin/daily/aaaaaaaaaaa1/take-down', reason: true }, play: { precheck: '/api/admin/daily/aaaaaaaaaaa1/precheck' } });
  expect(by['daily-aaaaaaaaaaa2']).toMatchObject({ result: 'dropped', reason: 'It is too quiet' });
  expect(by['daily-aaaaaaaaaaa2'].undo).toBeUndefined();
  expect(by['daily-aaaaaaaaaaa3']).toMatchObject({ result: 'off', reason: 'a report' });
  expect(by['daily-aaaaaaaaaaa4']).toMatchObject({ result: 'passed' });
  expect(by[`page-${page.id}`]).toMatchObject({ title: page.words.en.title, result: 'published', undo: { label: 'Take off' } });
  expect(by['pack-2026-11']).toMatchObject({ result: 'off', reason: 'a click', undo: { label: 'Put back', path: '/api/admin/loops/2026-11/publish', reason: false } });
});
