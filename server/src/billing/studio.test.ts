// Studio, the third plan: its numbers, how Polar's product decides it, its allowance, checkout (no trial; Pro
// changes to it in Manage billing), what the app and the agent API give it.
import { Hono } from 'hono';
import { expect, test } from 'vitest';
import type { AppEnv, SessionUser } from '../auth/context';
import { useKit } from '../testkit';
import { checkAllowance, effectivePlan, onTrial, subscriptionPlan, type SubscriptionRow } from './allowance';
import { isPaidPlan, PLAN_PRICES, PLANS, PRICES, changesFor } from './plans';
import { FakePolarApi, type PolarSubscription } from './polar';
import { billingStatus, registerBilling } from './routes';
import { pickProSubscription, planOf as productPlan, syncUserPlan } from './sync';
import { addUsage, createUser, setSubscription } from './testing';
import { alwaysBestAvailable } from '../ai/routing';
import { AGENT_LIMITS } from '../agentApi/options';
import { deepLimit, projectLimit } from '../http/hosted';

const kit = useKit();
const products = { month: 'prod_month', year: 'prod_year', studioMonth: 'prod_studio_month', studioYear: 'prod_studio_year' };
const NOW = new Date('2026-10-13T12:00:00Z');
const t0 = new Date('2026-10-01T00:00:00Z');
const t1 = new Date('2026-11-01T00:00:00Z');
const row = (o: Partial<SubscriptionRow> = {}): SubscriptionRow => ({ plan: 'studio', status: 'active', current_period_start: t0, current_period_end: t1, cancel_at_period_end: false, ...o });
const sub = (o: Partial<PolarSubscription> = {}): PolarSubscription => ({
  id: 'sub_s', productId: 'prod_studio_month', status: 'active', currentPeriodStart: t0, currentPeriodEnd: t1, cancelAtPeriodEnd: false, ...o,
});

test('the plan numbers: Studio $18 a month of AI (about 150 changes), 1,000 projects, 20 GB, exports kept, Think deeper; $29 / $290', () => {
  expect(PLANS.studio).toMatchObject({ id: 'studio', label: 'Studio', monthlyAllowanceUsd: 18, maxProjects: 1000, thinkDeeper: true, storageBytes: 20 * 1024 ** 3, exportRetentionDays: null });
  expect(PLANS.studio.maxExportBytes).toBeGreaterThanOrEqual(PLANS.pro.maxExportBytes);
  // Careful mode starts on for Studio (it can be switched off); Pro and Free start with it off
  expect([PLANS.free.thinkDeeperByDefault, PLANS.pro.thinkDeeperByDefault, PLANS.studio.thinkDeeperByDefault]).toEqual([false, false, true]);
  expect(changesFor(PLANS.studio.monthlyAllowanceUsd)).toBe(150);
  expect(changesFor(PLANS.pro.monthlyAllowanceUsd)).toBe(50);
  expect(PLAN_PRICES).toEqual({ pro: { month: 12, year: 120, currency: 'USD' }, studio: { month: 29, year: 290, currency: 'USD' } });
  expect(PRICES).toBe(PLAN_PRICES.pro);
  expect(isPaidPlan('free')).toBe(false);
  expect(isPaidPlan('pro') && isPaidPlan('studio')).toBe(true);
});

test('a Studio subscription row gives Studio, with the same grace and end rules as Pro; never a trial', () => {
  expect(subscriptionPlan(row(), NOW)).toBe('studio');
  expect(effectivePlan(row(), NOW)).toBe('studio');
  expect(subscriptionPlan(row({ status: 'past_due', current_period_end: new Date('2026-10-10T00:00:00Z') }), NOW)).toBe('studio');
  expect(subscriptionPlan(row({ status: 'past_due', current_period_end: new Date('2026-10-01T00:00:00Z') }), NOW)).toBe('free');
  expect(subscriptionPlan(row({ cancel_at_period_end: true, current_period_end: new Date('2026-10-12T00:00:00Z') }), NOW)).toBe('free');
  expect(subscriptionPlan(row({ plan: 'gold' }), NOW)).toBe('free');
  // an operator's comp is Pro, under a paid Studio it changes nothing
  expect(effectivePlan(row({ comp_until: new Date('2027-01-01T00:00:00Z') }), NOW)).toBe('studio');
  expect(onTrial(row({ status: 'trialing' }), NOW)).toBe(false);
});

test("Polar's product decides the plan: Studio's two products give Studio, Pro's give Pro, Studio first when both", () => {
  expect(productPlan('prod_studio_month', products)).toBe('studio');
  expect(productPlan('prod_studio_year', products)).toBe('studio');
  expect(productPlan('prod_month', products)).toBe('pro');
  expect(productPlan('prod_other', products)).toBe(null);
  const both = { customerId: 'c', subscriptions: [sub({ id: 'p', productId: 'prod_month' }), sub()] };
  expect(pickProSubscription(both, products)?.id).toBe('sub_s');
  expect(pickProSubscription({ customerId: 'c', subscriptions: [sub({ productId: 'prod_other' })] }, products)).toBe(null);
  // without Studio's products set, a Studio subscription is not ours
  expect(pickProSubscription({ customerId: 'c', subscriptions: [sub()] }, { month: 'prod_month', year: 'prod_year' })).toBe(null);
});

test('syncUserPlan writes plan studio and its interval; a change from Pro to Studio (same subscription) keeps it one subscription', async () => {
  const db = kit().db;
  const uid = await createUser(db, 'studio-sync@example.com');
  const polar = new FakePolarApi();
  polar.setState(uid, { customerId: 'cus_s', subscriptions: [sub({ productId: 'prod_month' })] });
  await syncUserPlan(db, polar, uid, products);
  const read = async () => (await db.query('select plan, status, billing_interval from subscriptions where user_id = $1', [uid])).rows[0];
  expect(await read()).toEqual({ plan: 'pro', status: 'active', billing_interval: 'month' });
  polar.setState(uid, { customerId: 'cus_s', subscriptions: [sub({ productId: 'prod_studio_year' })] });
  await syncUserPlan(db, polar, uid, products);
  expect(await read()).toEqual({ plan: 'studio', status: 'active', billing_interval: 'year' });
  const funnel = await db.query(`select kind from funnel_events where user_id = $1 and kind in ('canceled', 'churned')`, [uid]);
  expect(funnel.rows).toEqual([]);
  polar.setState(uid, { customerId: 'cus_s', subscriptions: [] });
  await syncUserPlan(db, polar, uid, products);
  expect((await read()).plan).toBe('free');
});

test("Studio's allowance: $18 a month, paying, top-ups count, no free replies", async () => {
  const db = kit().db;
  const uid = await createUser(db, 'studio-allow@example.com');
  await setSubscription(db, uid, { plan: 'studio', status: 'active', start: t0, end: t1 });
  await addUsage(db, uid, 9, new Date('2026-10-05T00:00:00Z'));
  const a = await checkAllowance(db, uid, NOW);
  expect(a).toMatchObject({ ok: true, plan: 'studio', allowanceUsd: 18, usedPercent: 50, paying: true, trial: false, canUpgrade: false, freeReplies: null });
  expect(a.periodStart.toISOString()).toBe(t0.toISOString());
  await addUsage(db, uid, 9, new Date('2026-10-06T00:00:00Z'));
  expect(await checkAllowance(db, uid, NOW)).toMatchObject({ ok: false, code: 'allowance' });
});

test('Studio gets Think deeper, the best-model setting, 1,000 projects and 3x the agent API day limits of Pro', async () => {
  const db = kit().db;
  const uid = await createUser(db, 'studio-limits@example.com');
  await setSubscription(db, uid, { plan: 'studio', status: 'active', start: t0, end: t1 });
  expect(await deepLimit(db, uid, NOW)).toBe(null);
  expect(await alwaysBestAvailable(db, uid, NOW)).toBe(true);
  expect(await projectLimit(db, uid, NOW)).toBe(null);
  const { pro, studio } = AGENT_LIMITS.daily;
  expect(studio).toEqual({ songs: pro.songs * 3, writes: pro.writes * 3, checks: pro.checks * 3 });
});

test('billing status: plan studio, its interval and both plans\' prices', async () => {
  const db = kit().db;
  const uid = await createUser(db, 'studio-status@example.com');
  await setSubscription(db, uid, { plan: 'studio', status: 'active', start: t0, end: t1 });
  await db.query(`update subscriptions set billing_interval = 'month' where user_id = $1`, [uid]);
  const s = await billingStatus(db, uid, NOW, PRICES, undefined, products);
  expect(s).toMatchObject({ plan: 'studio', interval: 'month', periodEnd: t1.toISOString(), comp: false, canUpgrade: false, canStudio: false, prices: PRICES, planPrices: PLAN_PRICES });
  const free = await createUser(db, 'studio-free@example.com');
  expect(await billingStatus(db, free, NOW, PRICES, undefined, products)).toMatchObject({ plan: 'free', canStudio: true });
  // Studio's products not set up: not offered
  expect(await billingStatus(db, free, NOW, PRICES, undefined, { month: 'prod_month', year: 'prod_year' })).toMatchObject({ canStudio: false });
});

function billingApp(user: SessionUser, polar: FakePolarApi, prods: typeof products | { month: string; year: string } = products) {
  const app = new Hono<AppEnv>();
  app.use('/api/*', async (c, next) => { c.set('user', user); await next(); });
  registerBilling(app, { db: kit().db, polar, webhookSecret: 'whsec_' + Buffer.from('s').toString('base64'), products: prods, publicUrl: 'http://localhost:5173', now: () => NOW });
  return (body: unknown) => app.request('/api/billing/checkout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

test("checkout for Studio: Studio's monthly or yearly product; Pro stays the default", async () => {
  const email = 'studio-co@example.com';
  const user = { id: await createUser(kit().db, email), email, name: null, avatarUrl: null };
  const polar = new FakePolarApi();
  const post = billingApp(user, polar);
  expect((await post({ interval: 'month', plan: 'studio' })).status).toBe(200);
  expect((await post({ interval: 'year', plan: 'studio' })).status).toBe(200);
  expect((await post({ interval: 'month' })).status).toBe(200);
  expect((await post({ interval: 'month', plan: 'pro' })).status).toBe(200);
  expect(polar.checkouts.map((c) => c.productId)).toEqual(['prod_studio_month', 'prod_studio_year', 'prod_month', 'prod_month']);
  // Studio is paid from the first day whatever Polar's product says: its checkout never allows a trial
  expect(polar.checkouts.map((c) => c.allowTrial)).toEqual([false, false, undefined, undefined]);
  expect((await post({ interval: 'month', plan: 'gold' })).status).toBe(400);
});

test('checkout for Studio: on Pro it says to change in Manage billing; on Studio it refuses; a comp may buy Studio; not set up is a 503', async () => {
  const db = kit().db;
  const email = 'studio-co2@example.com';
  const user = { id: await createUser(db, email), email, name: null, avatarUrl: null };
  const polar = new FakePolarApi();
  const post = billingApp(user, polar);
  await setSubscription(db, user.id, { plan: 'pro', status: 'active', start: t0, end: t1 });
  const onPro = await post({ interval: 'month', plan: 'studio' });
  expect(onPro.status).toBe(409);
  expect(await onPro.json()).toMatchObject({ code: 'change_plan', error: expect.stringMatching(/Manage billing/) });
  await setSubscription(db, user.id, { plan: 'studio', status: 'active', start: t0, end: t1 });
  const onStudio = await post({ interval: 'month', plan: 'studio' });
  expect(onStudio.status).toBe(409);
  expect((await onStudio.json()).error).toMatch(/already on Studio/);
  expect((await post({ interval: 'month', plan: 'pro' })).status).toBe(409);
  // Pro given by an operator: no Polar subscription, so Studio can be bought
  await db.query('delete from subscriptions where user_id = $1', [user.id]);
  await db.query(`insert into plan_overrides (user_id, until, created_by) values ($1, '2027-01-01', 'test@example.com')`, [user.id]);
  expect((await post({ interval: 'month', plan: 'studio' })).status).toBe(200);
  expect(polar.checkouts.map((c) => c.productId)).toEqual(['prod_studio_month']);
  const notSet = billingApp(user, polar, { month: 'prod_month', year: 'prod_year' });
  expect((await notSet({ interval: 'month', plan: 'studio' })).status).toBe(503);
});

test("Studio's cancel and failed-payment emails name Studio, in English and Saudi Arabic; Pro's stay as they were", async () => {
  const { planTransitions } = await import('./sync');
  const { renderEmail } = await import('../email/templates');
  const prev = { plan: 'studio', status: 'active', polar_subscription_id: 'sub_s', cancel_at_period_end: false };
  const out = planTransitions(prev, sub({ cancelAtPeriodEnd: true }), products);
  expect(out).toContainEqual({ email: 'canceled', key: `sub_s/${t1.toISOString()}`, data: { endsAt: t1.toISOString(), trial: false, plan: 'studio' } });
  // the grace runs from the failed payment (now), not from the period end
  const failed = new Date('2026-11-02T00:00:00Z');
  const pd = planTransitions(prev, sub({ status: 'past_due' }), products, failed);
  expect(pd).toEqual([{ email: 'payment_failed', key: `sub_s/${t1.toISOString()}`, data: { graceUntil: '2026-11-09T00:00:00.000Z', plan: 'studio' } }]);
  const pro = planTransitions({ ...prev, plan: 'pro' }, sub({ productId: 'prod_month', cancelAtPeriodEnd: true }), products);
  expect(pro).toContainEqual({ email: 'canceled', key: `sub_s/${t1.toISOString()}`, data: { endsAt: t1.toISOString(), trial: false } });
  const en = renderEmail('canceled', { endsAt: t1.toISOString(), trial: false, plan: 'studio' }, 'https://x.test');
  expect(en.subject).toBe('Your Shawarma Studio is canceled');
  expect(en.text).toMatch(/Studio stays on until/);
  const ar = renderEmail('payment_failed', { graceUntil: t1.toISOString(), plan: 'studio' }, 'https://x.test', 'ar');
  expect(ar.text).toMatch(/باقة Studio/);
  expect(renderEmail('canceled', { endsAt: t1.toISOString(), trial: false }, 'https://x.test').subject).toBe('Your Shawarma Pro is canceled');
});

test('the admin view: an active Studio person is under the Studio chip', async () => {
  const { planKind } = await import('../operator/admin');
  expect(planKind(row(), NOW)).toBe('studio');
  expect(planKind(row({ plan: 'pro' }), NOW)).toBe('pro');
  expect(planKind(row({ cancel_at_period_end: true }), NOW)).toBe('cancelling');
});
