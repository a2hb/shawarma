// The funnel table, report and `shawarma funnel`; the operator's comp and allowance reset in effectivePlan
// and checkAllowance.
import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import { main } from '../cli';
import { checkAllowance, effectivePlan, readSubscription } from '../billing/allowance';
import { FREE_TASTE } from '../billing/plans';
import { addUsage, createUser, setSubscription } from '../billing/testing';
import { useKit } from '../testkit';
import { funnelReport, recordFunnel } from './funnel';

const kit = useKit();

test('a step is recorded once per person (and ref); the report counts people in the window', async () => {
  const db = kit().db;
  const now = new Date('2026-10-16T12:00:00Z');
  const a = await createUser(db, 'a@example.com');
  const b = await createUser(db, 'b@example.com');
  expect(await recordFunnel(db, a, 'signup', '', {}, now)).toBe(true);
  expect(await recordFunnel(db, a, 'signup', '', {}, now)).toBe(false);
  await recordFunnel(db, b, 'signup', '', {}, now);
  await recordFunnel(db, a, 'trial_started', 'sub_1', {}, now);
  await recordFunnel(db, a, 'trial_started', 'sub_2', {}, now);   // counted once: people, not rows
  await recordFunnel(db, b, 'signup', 'old', {}, new Date('2026-01-01T00:00:00Z'));
  const f = await funnelReport(db, 30, now);
  expect(f.counts).toMatchObject({ signup: 2, trial_started: 1, trial_converted: 0 });
  expect(f.rates.find((r) => r.to === 'trial_started' && r.from === 'signup')?.rate).toBe(0.5);
  expect(f.rates.find((r) => r.from === 'trial_converted')?.rate).toBeNull();
});

test('a rate follows one cohort: never over 100%, even when the later step is common and the earlier one rare', async () => {
  const db = kit().db;
  const now = new Date('2026-10-16T12:00:00Z');
  const day = (n: number) => new Date(now.getTime() - n * 864e5);
  const people = await Promise.all(['p@example.com', 'q@example.com', 'r@example.com'].map((e) => createUser(db, e)));
  // one person refused on Free then started a trial; two started trials without a refusal (the review saw 300%)
  await recordFunnel(db, people[0], 'first_chat_refused_free', '', {}, day(3));
  for (const [i, p] of people.entries()) await recordFunnel(db, p, 'trial_started', `sub_${i}`, {}, day(2));
  // a refusal in the window with no trial after it
  const s = await createUser(db, 's@example.com');
  await recordFunnel(db, s, 'first_chat_refused_free', '', {}, day(1));
  const f = await funnelReport(db, 30, now);
  expect(f.counts).toMatchObject({ first_chat_refused_free: 2, trial_started: 3 });
  expect(f.rates.find((r) => r.from === 'first_chat_refused_free')?.rate).toBe(0.5);
  for (const r of f.rates) if (r.rate !== null) expect(r.rate, r.label).toBeLessThanOrEqual(1);
});

test('shawarma funnel --days prints counts and rates', async () => {
  const db = kit().db;
  const a = await createUser(db, 'a@example.com');
  await recordFunnel(db, a, 'signup');
  await recordFunnel(db, a, 'first_project');
  const out: string[] = [];
  expect(await main(['funnel', '--days', '7'], { db: async () => db, out: (l) => out.push(l) })).toBe(0);
  expect(out[0]).toMatch(/^Funnel, last 7 day\(s\)/);
  expect(out.find((l) => l.trim().startsWith('signup'))).toMatch(/\b1$/);
  expect(out.find((l) => l.includes('sign-up to first project'))).toMatch(/100\.0%$/);
  expect(await main(['funnel', '--days', 'x'], { db: async () => db, out: () => {} })).toBe(2);
});

test('shawarma funnel splits /go links from the home page steps, which are taps and loads, not people', async () => {
  const db = kit().db;
  const day = new Date().toISOString().slice(0, 10);
  for (const [source, visits] of [['tiktok', 4], ['try-box', 9], ['demo-play', 2]] as const) {
    await db.query('insert into source_visits (source, day, visits) values ($1, $2::date, $3)', [source, day, visits]);
  }
  const out: string[] = [];
  expect(await main(['funnel', '--days', '7'], { db: async () => db, out: (l) => out.push(l) })).toBe(0);
  const links = out.indexOf('Links (/go): visits, sign-ups');
  const steps = out.indexOf('Home page steps (taps and loads, not people)');
  expect(links).toBeGreaterThan(-1);
  expect(steps).toBeGreaterThan(links);
  expect(out.slice(links, steps).join('\n')).toContain('tiktok: 4 visits, 0 sign-ups');
  expect(out.slice(steps)).toEqual(['Home page steps (taps and loads, not people)', '  try-box: 9', '  demo-play: 2']);
});

test('shawarma free-replies counts against the plan\'s real number', async () => {
  const db = kit().db;
  const a = await createUser(db, 'a@example.com');
  await createUser(db, 'b@example.com');
  await db.query('update users set free_taste_replies = 2 where id = $1', [a]);
  const out: string[] = [];
  expect(await main(['free-replies'], { db: async () => db, out: (l) => out.push(l) })).toBe(0);
  // the test kit's local owner is an account too
  const { n } = (await db.query<{ n: string }>('select count(*) as n from users')).rows[0];
  expect(out).toEqual([`Free replies this week: 2 used by 1 people (${FREE_TASTE.replies} each a week); ${n} accounts in total`]);
});

test('comp: Pro until the date on top of any Polar state; the allowance reset only counts later spend', async () => {
  const db = kit().db;
  const now = new Date();
  const uid = await createUser(db, 'c@example.com');
  expect(await readSubscription(db, uid)).toBeNull();
  await db.query('insert into plan_overrides (user_id, until, created_by) values ($1, $2, $3)', [uid, new Date(now.getTime() + 864e5), 'boss@example.com']);
  const row = await readSubscription(db, uid);
  expect(row).toMatchObject({ plan: 'free', status: 'none' });
  expect(effectivePlan(row, now)).toBe('pro');
  expect(effectivePlan(row, new Date(now.getTime() + 2 * 864e5))).toBe('free');
  // a canceled Polar subscription does not take the comp away
  await setSubscription(db, uid, { plan: 'free', status: 'canceled' });
  expect(effectivePlan(await readSubscription(db, uid), now)).toBe('pro');

  await addUsage(db, uid, 5, new Date(now.getTime() - 60_000));
  expect((await checkAllowance(db, uid, now)).spentUsd).toBe(5);
  await db.query('update users set allowance_reset_at = $2 where id = $1', [uid, new Date(now.getTime() - 30_000)]);
  await addUsage(db, uid, 1, new Date(now.getTime() - 10_000));
  expect(await checkAllowance(db, uid, now)).toMatchObject({ ok: true, spentUsd: 1, allowanceUsd: 6 });
});

test('bars, sources and days: the window\'s sign-ups and the steps they reached by now; each day\'s steps', async () => {
  const db = kit().db;
  const now = new Date('2026-10-16T12:00:00Z');
  const at = (iso: string) => new Date(iso);
  const mk = async (email: string, source: string | null, steps: [string, string][]) => {
    const id = await createUser(db, email);
    if (source) await db.query('update users set signup_source = $2 where id = $1', [id, source]);
    for (const [kind, when] of steps) await recordFunnel(db, id, kind as never, kind.startsWith('trial') ? 's' : '', {}, at(when));
  };
  await mk('a@example.com', 'tiktok', [['signup', '2026-10-14T10:00:00Z'], ['first_project', '2026-10-14T11:00:00Z'], ['trial_started', '2026-10-14T12:00:00Z'], ['trial_converted', '2026-10-15T12:00:00Z']]);
  await mk('b@example.com', 'tiktok', [['signup', '2026-10-15T10:00:00Z'], ['first_project', '2026-10-15T11:00:00Z'], ['first_chat_refused_free', '2026-10-15T12:00:00Z']]);
  await mk('c@example.com', null, [['signup', '2026-10-16T09:00:00Z']]);
  // signed up before the window: its later trial counts on the day, not in the bars or sources
  await mk('old@example.com', 'youtube', [['signup', '2026-09-01T10:00:00Z'], ['trial_started', '2026-10-15T09:00:00Z']]);
  const f = await funnelReport(db, 3, now);
  expect(f.steps).toEqual([
    { step: 'signup', people: 3 }, { step: 'first_project', people: 2 }, { step: 'first_chat_refused_free', people: 1 },
    { step: 'trial_started', people: 1 }, { step: 'trial_converted', people: 1 },
  ]);
  expect(f.bySource).toEqual([
    { source: 'tiktok', signups: 2, trials: 1, paid: 1, rate: 0.5 },
    { source: 'direct', signups: 1, trials: 0, paid: 0, rate: 0 },
  ]);
  expect(f.daily).toEqual([
    { day: '2026-10-13', signup: 0, trial_started: 0, trial_converted: 0 },
    { day: '2026-10-14', signup: 1, trial_started: 1, trial_converted: 0 },
    { day: '2026-10-15', signup: 1, trial_started: 1, trial_converted: 1 },
    { day: '2026-10-16', signup: 1, trial_started: 0, trial_converted: 0 },
  ]);
  // an empty window: zeros, no sources, a row per day
  const empty = await funnelReport(db, 7, new Date('2025-01-10T00:00:00Z'));
  expect(empty.steps.every((s) => s.people === 0)).toBe(true);
  expect(empty.bySource).toEqual([]);
  expect(empty.daily).toHaveLength(8);
});

// the house's own accounts (admins, test accounts) are not the product's sign-ups or trials.
test('house accounts are left out of the funnel', async () => {
  const db = kit().db;
  const now = new Date('2026-10-16T12:00:00Z');
  const boss = await createUser(db, 'Boss@example.com');
  const real = await createUser(db, 'real@example.com');
  for (const u of [boss, real]) {
    await recordFunnel(db, u, 'signup', '', {}, now);
    await recordFunnel(db, u, 'trial_started', 'sub_' + u, {}, now);
  }
  const f = await funnelReport(db, 30, now, new Set(['boss@example.com']));
  expect(f.counts).toMatchObject({ signup: 1, trial_started: 1 });
  expect(f.rates.find((r) => r.to === 'trial_started' && r.from === 'signup')?.rate).toBe(1);
  expect(f.bySource.reduce((a, s) => a + s.signups, 0)).toBe(1);
  const all = await funnelReport(db, 30, now, new Set());
  expect(all.counts).toMatchObject({ signup: 2, trial_started: 2 });
});

test('a cap hit\'s code is read from the answer; an answer whose code cannot be read is said in the log, not dropped in silence', async () => {
  const { codeOf } = await import('./routes');
  const { log } = await import('../log');
  const warn = vi.spyOn(log, 'warn');
  try {
    const json = (body: string, status = 402) => ({ res: new Response(body, { status, headers: { 'content-type': 'application/json' } }) });
    expect(await codeOf(json('{"error":"x","code":"allowance"}'))).toBe('allowance');
    expect(warn).not.toHaveBeenCalled();
    // the answer can still be read after (cloned, not consumed)
    const c = json('{"code":"taste_cap"}');
    await codeOf(c);
    expect(await c.res.json()).toEqual({ code: 'taste_cap' });
    expect(await codeOf(json('not json', 429))).toBeUndefined();
    expect(warn).toHaveBeenCalledWith("funnel: could not read an error answer's code", expect.objectContaining({ status: 429 }));
    expect(await codeOf(json('{"error":"x"}'))).toBeUndefined();
    expect(warn).toHaveBeenCalledWith('funnel: an error answer has no code', { status: 402 });
  } finally { warn.mockRestore(); }
});
