// The Users tab's list: plan chips (Pro split by trial, comp, past due, cancelling), sign-up age, source and
// activity filters with the count each chip would give, search by email or name, sorting and pages.
import { expect, test } from 'vitest';
import { addUsage, createUser, setSubscription } from '../billing/testing';
import { useKit } from '../testkit';
import { listUsers, planKind, USERS_PAGE_SIZE } from './admin';

const kit = useKit();
const NOW = new Date('2026-10-20T12:00:00Z');
const day = 864e5;
const ago = (d: number) => new Date(NOW.getTime() - d * day);

/** One account per plan chip, with sources, ages, spend and activity set. */
async function seed() {
  const db = kit().db;
  const mk = async (email: string, o: { name?: string; daysAgo: number; source?: string }) => {
    const id = await createUser(db, email);
    await db.query('update users set created_at = $2, name = $3, signup_source = $4 where id = $1', [id, ago(o.daysAgo), o.name ?? null, o.source ?? null]);
    return id;
  };
  // the kit's owner@localhost: Free, created now, direct
  await db.query('update users set created_at = $1 where email = $2', [ago(400), 'owner@localhost']);
  const free = await mk('free@example.com', { name: 'Fatima Free', daysAgo: 3, source: 'tiktok' });
  const trial = await mk('trial@example.com', { daysAgo: 10, source: 'tiktok' });
  await setSubscription(db, trial, { plan: 'pro', status: 'trialing', start: ago(2), end: new Date(NOW.getTime() + 5 * day), trialEnd: new Date(NOW.getTime() + 5 * day) });
  const pro = await mk('pro@example.com', { name: 'Paul', daysAgo: 60, source: 'youtube' });
  await setSubscription(db, pro, { plan: 'pro', status: 'active', start: ago(5), end: new Date(NOW.getTime() + 25 * day) });
  await addUsage(db, pro, 5, ago(1));   // 5 of 6: near the allowance
  await addUsage(db, pro, 2, ago(40));  // an earlier period
  const comp = await mk('comp@example.com', { daysAgo: 100 });
  await db.query("insert into plan_overrides (user_id, until, created_by) values ($1, $2, 'boss@example.com')", [comp, new Date(NOW.getTime() + 30 * day)]);
  const due = await mk('due@example.com', { daysAgo: 45 });
  await setSubscription(db, due, { plan: 'pro', status: 'past_due', start: ago(32), end: ago(2) });
  const leaving = await mk('leaving@example.com', { daysAgo: 20, source: 'youtube' });
  await setSubscription(db, leaving, { plan: 'pro', status: 'active', start: ago(3), end: new Date(NOW.getTime() + 27 * day), cancelAtPeriodEnd: true });
  await addUsage(db, leaving, 1, ago(2));
  await db.query('update users set suspended_at = $2 where id = $1', [leaving, ago(1)]);
  // Free with every free reply used: near (all of) its allowance
  await db.query("update users set free_taste_replies = 5, free_taste_week = date_trunc('week', $2::timestamptz at time zone 'utc')::date where id = $1", [free, NOW]);   // this week's (migration 060)
  return { free, trial, pro, comp, due, leaving };
}

test('plan chip per account: free, trial, pro, comp, past due, cancelling', async () => {
  await seed();
  const { users } = await listUsers(kit().db, {}, NOW);
  const kinds = Object.fromEntries(users.map((u) => [u.email, u.planKind]));
  expect(kinds).toEqual({
    'owner@localhost': 'free', 'free@example.com': 'free', 'trial@example.com': 'trial', 'pro@example.com': 'pro',
    'comp@example.com': 'comp', 'due@example.com': 'past_due', 'leaving@example.com': 'cancelling',
  });
  expect(planKind(null, NOW)).toBe('free');
});

test('counts: each chip says what it would give with the other groups as chosen', async () => {
  await seed();
  const all = await listUsers(kit().db, {}, NOW);
  expect(all.total).toBe(7);
  expect(all.counts.plan).toEqual({ all: 7, free: 2, trial: 1, pro: 1, studio: 0, comp: 1, past_due: 1, cancelling: 1 });
  expect(all.counts.signed).toEqual({ all: 7, 7: 1, 30: 3, 90: 5 });
  expect(all.counts.source).toEqual({ all: 7, tiktok: 2, youtube: 2, direct: 3 });
  expect(all.counts.activity).toEqual({ all: 7, active7: 2, near: 2, suspended: 1 });

  // tiktok chosen: the plan chips count tiktok people only, the source chips ignore their own choice
  const tiktok = await listUsers(kit().db, { source: 'tiktok' }, NOW);
  expect(tiktok.users.map((u) => u.email)).toEqual(['free@example.com', 'trial@example.com']);
  expect(tiktok.counts.plan).toMatchObject({ all: 2, free: 1, trial: 1, pro: 0 });
  expect(tiktok.counts.source).toEqual(all.counts.source);

  // AND across groups
  const r = await listUsers(kit().db, { plan: 'free', signedDays: 30, source: 'tiktok', activity: 'near' }, NOW);
  expect(r.users.map((u) => u.email)).toEqual(['free@example.com']);
  expect((await listUsers(kit().db, { plan: 'pro', source: 'direct' }, NOW)).total).toBe(0);
  expect((await listUsers(kit().db, { source: 'direct' }, NOW)).users.map((u) => u.email).sort()).toEqual(['comp@example.com', 'due@example.com', 'owner@localhost']);
  expect((await listUsers(kit().db, { activity: 'suspended' }, NOW)).users.map((u) => u.email)).toEqual(['leaving@example.com']);
});

test('the period spend and allowance agree with checkAllowance; search by email or name', async () => {
  await seed();
  const { users } = await listUsers(kit().db, { q: 'PAUL' }, NOW);
  expect(users).toHaveLength(1);
  expect(users[0]).toMatchObject({ email: 'pro@example.com', spentPeriodUsd: 5, spentAllTimeUsd: 7, allowanceUsd: 6, usedPercent: 83 });
  expect((await listUsers(kit().db, { q: 'fatima' }, NOW)).users.map((u) => u.email)).toEqual(['free@example.com']);
  expect((await listUsers(kit().db, { q: 'trial@' }, NOW)).users[0]).toMatchObject({ allowanceUsd: 2, planKind: 'trial' });
  expect((await listUsers(kit().db, { q: 'nobody' }, NOW)).counts.plan.all).toBe(0);
});

test('sorting: newest first by default; spend, storage and last active either way, never-active last', async () => {
  await seed();
  const order = async (sort: Parameters<typeof listUsers>[1]) => (await listUsers(kit().db, sort, NOW)).users.map((u) => u.email.split('@')[0]);
  expect(await order({})).toEqual(['free', 'trial', 'leaving', 'due', 'pro', 'comp', 'owner']);
  expect(await order({ sort: 'created', dir: 'asc' })).toEqual(['owner', 'comp', 'pro', 'due', 'leaving', 'trial', 'free']);
  expect((await order({ sort: 'ai_all' })).slice(0, 2)).toEqual(['pro', 'leaving']);
  expect((await order({ sort: 'ai_period', dir: 'asc' })).slice(-2)).toEqual(['leaving', 'pro']);
  // only usage counts as activity here (no sessions): the two who spent, newest first; the rest after
  expect((await order({ sort: 'last_active' })).slice(0, 2)).toEqual(['pro', 'leaving']);
  expect((await order({ sort: 'last_active', dir: 'asc' })).slice(0, 2)).toEqual(['leaving', 'pro']);
});

test(`pages of ${USERS_PAGE_SIZE}`, async () => {
  const db = kit().db;
  await db.query(`insert into users (email, created_at) select 'p' || i || '@example.com', now() - make_interval(mins => i) from generate_series(1, 120) i`);
  const p1 = await listUsers(db, {}, new Date(Date.now() + 1000));
  expect(p1).toMatchObject({ total: 121, page: 1, pageSize: USERS_PAGE_SIZE });
  expect(p1.users).toHaveLength(100);
  expect(p1.users[0].email).toBe('owner@localhost');
  const p2 = await listUsers(db, { page: 2 }, new Date(Date.now() + 1000));
  expect(p2.users).toHaveLength(21);
  expect(p2.users.at(-1)!.email).toBe('p120@example.com');
  expect((await listUsers(db, { page: 9 }, new Date())).page).toBe(2);
});
