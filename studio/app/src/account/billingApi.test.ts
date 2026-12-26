import { expect, test } from 'vitest';
import { allowanceOut, formatDay, trialAction, waitForPro, type BillingStatus } from './billingApi';

const status = (plan: 'free' | 'pro', trial = false): BillingStatus => ({
  plan, status: plan === 'pro' ? (trial ? 'trialing' : 'active') : 'none', ok: plan === 'pro', usedPercent: 0, resetsAt: '2026-11-01T00:00:00.000Z',
  trial, trialEndsAt: trial ? '2026-10-23T00:00:00.000Z' : null, trialDays: 7,
  canUpgrade: plan === 'free', cancelAtPeriodEnd: false, periodEnd: null,
});

function clock() {
  let t = 0;
  return { now: () => t, sleep: async (ms: number) => { t += ms; } };
}

test('waitForPro resolves once the plan shows Pro, retrying through errors', async () => {
  const c = clock();
  const answers: (BillingStatus | Error)[] = [status('free'), new Error('offline'), status('free'), status('pro')];
  let calls = 0;
  const r = await waitForPro({ ...c, intervalMs: 1000, getStatus: async () => { const a = answers[calls++]; if (a instanceof Error) throw a; return a; } });
  expect(r).toBe('pro');
  expect(calls).toBe(4);
});

test('waitForPro tells a started trial apart from a paid plan', async () => {
  const c = clock();
  const answers = [status('free'), status('pro', true)];
  let calls = 0;
  expect(await waitForPro({ ...c, getStatus: async () => answers[calls++] })).toBe('trial');
  expect(trialAction(7)).toBe('Start 7-day free trial');
});

test('waitForPro gives up after the timeout', async () => {
  const c = clock();
  let calls = 0;
  const r = await waitForPro({ ...c, timeoutMs: 30_000, intervalMs: 1500, getStatus: async () => { calls++; return status('free'); } });
  expect(r).toBe('timeout');
  expect(calls).toBe(21); // at 0, 1.5 s, ... 30 s
});

test('waitForPro stops when aborted', async () => {
  const ac = new AbortController();
  ac.abort();
  expect(await waitForPro({ signal: ac.signal, getStatus: async () => status('free') })).toBe('aborted');
});

test('reset dates read like the server writes them, on the person\'s own day', () => {
  expect(formatDay('2026-11-01T00:00:00.000Z', 'UTC')).toBe('November 1');
  expect(formatDay('2026-11-01T22:00:00.000Z', 'Asia/Riyadh')).toBe('November 2');
});

test('the used-up message says the day in the person\'s own zone, as the meter does; a trial says when it ends', () => {
  const s = { ok: false, code: 'allowance', resetsAt: '2027-01-13T21:30:00.000Z' };
  expect(allowanceOut(s, 'UTC')).toBe("You've used up this month's chat use. It resets on January 13.");
  expect(allowanceOut(s, 'Asia/Riyadh')).toContain('January 14');
  expect(allowanceOut({ ...s, trial: true, trialEndsAt: '2026-12-24T10:00:00.000Z' }, 'UTC')).toContain('December 24');
  expect(allowanceOut({ ok: true, resetsAt: s.resetsAt })).toBeNull();
});

test('waitForPro: a Studio checkout ends on Studio', async () => {
  const c = clock();
  const answers: BillingStatus[] = [status('free'), { ...status('pro'), plan: 'studio' }];
  let calls = 0;
  expect(await waitForPro({ ...c, intervalMs: 1000, getStatus: async () => answers[calls++] })).toBe('studio');
});
