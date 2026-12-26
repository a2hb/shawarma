// Funnel steps and emails from plan changes (syncUserPlan, behind every webhook and the daily sync).
import { expect, test } from 'vitest';
import { useKit } from '../testkit';
import { SEND_EMAIL_JOB } from '../email/jobs';
import { FakePolarApi, type PolarSubscription } from './polar';
import { planTransitions, syncUserPlan } from './sync';
import { createUser } from './testing';

const kit = useKit();
const products = { month: 'prod_month', year: 'prod_year' };
const t0 = new Date('2026-10-01T00:00:00Z');
const sub = (o: Partial<PolarSubscription> = {}): PolarSubscription => ({
  id: 'sub_1', productId: 'prod_month', status: 'active', currentPeriodStart: t0, currentPeriodEnd: new Date('2026-11-01T00:00:00Z'), cancelAtPeriodEnd: false, ...o,
});
const prev = (status: string, o: { plan?: string; cancel?: boolean; id?: string } = {}) =>
  ({ plan: o.plan ?? 'pro', status, polar_subscription_id: o.id ?? 'sub_1', cancel_at_period_end: o.cancel ?? false });

test('planTransitions: each change once', () => {
  const trialEnd = new Date('2026-10-08T00:00:00Z');
  expect(planTransitions(null, sub({ status: 'trialing', productId: 'prod_year', trialEnd }), products)).toEqual([
    { funnel: 'trial_started', ref: 'sub_1', meta: { interval: 'year' } },
    { email: 'trial_started', key: 'sub_1', data: { trialEnd: trialEnd.toISOString(), interval: 'year' } },
  ]);
  expect(planTransitions(prev('trialing'), sub({ status: 'trialing', trialEnd }), products)).toEqual([]);
  expect(planTransitions(prev('trialing'), sub(), products)).toEqual([{ funnel: 'trial_converted', ref: 'sub_1' }]);
  expect(planTransitions(prev('active'), sub({ cancelAtPeriodEnd: true }), products)).toEqual([
    { funnel: 'canceled', ref: 'sub_1' },
    { email: 'canceled', key: 'sub_1/2026-11-01T00:00:00.000Z', data: { endsAt: '2026-11-01T00:00:00.000Z', trial: false } },
  ]);
  // canceling during the trial: Pro ends with the trial, and nothing is charged
  expect(planTransitions(prev('trialing'), sub({ status: 'trialing', trialEnd, cancelAtPeriodEnd: true }), products)).toEqual([
    { funnel: 'canceled', ref: 'sub_1' },
    { email: 'canceled', key: `sub_1/${trialEnd.toISOString()}`, data: { endsAt: trialEnd.toISOString(), trial: true } },
  ]);
  expect(planTransitions(prev('active', { cancel: true }), sub({ cancelAtPeriodEnd: true }), products)).toEqual([]);
  expect(planTransitions(prev('active', { cancel: true }), null, products)).toEqual([{ funnel: 'churned', ref: 'sub_1' }]);
  expect(planTransitions(prev('active'), null, products)).toEqual([{ funnel: 'canceled', ref: 'sub_1' }, { funnel: 'churned', ref: 'sub_1' }]);
  expect(planTransitions(prev('none', { plan: 'free', id: '' }), null, products)).toEqual([]);
  // the grace period runs 7 days from when the payment failed, not from the new period's end
  const pd = planTransitions(prev('active'), sub({ status: 'past_due' }), products, new Date('2026-10-02T00:00:00Z'));
  expect(pd).toEqual([{ email: 'payment_failed', key: 'sub_1/2026-11-01T00:00:00.000Z', data: { graceUntil: '2026-10-09T00:00:00.000Z' } }]);
  expect(planTransitions(prev('past_due'), sub({ status: 'past_due' }), products)).toEqual([]);
});

test('syncUserPlan writes the funnel and queues the emails, idempotently', async () => {
  const db = kit().db;
  const uid = await createUser(db, 'payer@example.com');
  const polar = new FakePolarApi();
  const trialEnd = new Date('2026-10-08T00:00:00Z');
  polar.setState(uid, { customerId: 'cus_1', subscriptions: [sub({ status: 'trialing', currentPeriodEnd: trialEnd, trialEnd })] });
  await syncUserPlan(db, polar, uid, products);
  await syncUserPlan(db, polar, uid, products);   // a repeated webhook
  polar.setState(uid, { customerId: 'cus_1', subscriptions: [sub()] });
  await syncUserPlan(db, polar, uid, products);
  polar.setState(uid, { customerId: 'cus_1', subscriptions: [sub({ status: 'past_due' })] });
  await syncUserPlan(db, polar, uid, products);
  polar.setState(uid, { customerId: 'cus_1', subscriptions: [] });
  await syncUserPlan(db, polar, uid, products);

  const funnel = await db.query('select kind, ref from funnel_events where user_id = $1 order by id', [uid]);
  expect(funnel.rows).toEqual([
    { kind: 'trial_started', ref: 'sub_1' }, { kind: 'trial_converted', ref: 'sub_1' }, { kind: 'canceled', ref: 'sub_1' }, { kind: 'churned', ref: 'sub_1' },
  ]);
  const jobs = await db.query(`select payload from jobs where kind = $1 order by id`, [SEND_EMAIL_JOB]);
  expect(jobs.rows.map((j) => [j.payload.kind, j.payload.key])).toEqual([['trial_started', 'sub_1'], ['payment_failed', 'sub_1/2026-11-01T00:00:00.000Z']]);
});
