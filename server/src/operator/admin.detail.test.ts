// A person's page (/admin/users/<id>): the allowance period day by day and by model, cap hits, the history
// (funnel, top-ups, admin actions, a suspension), projects without their code, payments and shared songs.
import { expect, test } from 'vitest';
import { createUser, setSubscription } from '../billing/testing';
import { useKit } from '../testkit';
import { recordCapHit, recordFunnel } from './funnel';
import { compPro, userDetail } from './admin';

const kit = useKit();
const NOW = new Date('2026-10-20T12:00:00Z');
const at = (iso: string) => new Date(iso);

test('the period: one entry per day from its start to today, with the cost; by model; the allowance', async () => {
  const db = kit().db;
  const id = await createUser(db, 'p@example.com');
  // Pro since the 15th 08:00: the period is the 15th to the 15th of next month
  await setSubscription(db, id, { plan: 'pro', status: 'active', start: at('2026-10-15T08:00:00Z'), end: at('2026-11-15T08:00:00Z') });
  const use = (model: string, cost: number, when: string) => db.query(
    'insert into usage_events (user_id, model, input_tokens, output_tokens, cost_usd, created_at) values ($1, $2, 1, 1, $3, $4)', [id, model, cost, when]);
  await use('claude-opus-5-5', 9, '2026-10-15T07:00:00Z');   // the previous period: not counted
  await use('claude-opus-5-5', 1.5, '2026-10-15T09:00:00Z');
  await use('claude-haiku-5-5', 0.25, '2026-10-17T10:00:00Z');
  await use('claude-haiku-5-5', 0.25, '2026-10-20T11:00:00Z');
  await db.query('update users set always_best_model = true where id = $1', [id]);
  const d = await userDetail(db, id, NOW);
  expect(d.period).toMatchObject({ start: '2026-10-15T08:00:00.000Z', end: '2026-11-15T08:00:00.000Z', trial: false });
  expect(d.period.daily).toEqual([
    { day: '2026-10-15', costUsd: 1.5 }, { day: '2026-10-16', costUsd: 0 }, { day: '2026-10-17', costUsd: 0.25 },
    { day: '2026-10-18', costUsd: 0 }, { day: '2026-10-19', costUsd: 0 }, { day: '2026-10-20', costUsd: 0.25 },
  ]);
  expect(d.period.byModel).toEqual([{ model: 'claude-opus-5-5', replies: 1, costUsd: 1.5 }, { model: 'claude-haiku-5-5', replies: 2, costUsd: 0.5 }]);
  expect(d).toMatchObject({ spentPeriodUsd: 2, allowanceUsd: 6, alwaysBest: { on: true, applies: true } });
  expect(d.payments.subscription).toMatchObject({ plan: 'pro', status: 'active', periodEnd: '2026-11-15T08:00:00.000Z', cancelAtPeriodEnd: false, polarCustomer: false });
});

test('history newest first: funnel steps, a top-up, admin actions and a suspension made outside the admin view', async () => {
  const db = kit().db;
  const id = await createUser(db, 'h@example.com');
  await recordFunnel(db, id, 'signup', '', { source: 'tiktok' }, at('2026-10-01T10:00:00Z'));
  await recordFunnel(db, id, 'first_project', '', {}, at('2026-10-01T11:00:00Z'));
  await recordFunnel(db, id, 'trial_started', 'sub_1', {}, at('2026-10-02T09:00:00Z'));
  await db.query("insert into topups (user_id, polar_order_id, pack, price_usd, credit_usd, created_at, refunded) values ($1, 'o1', '5', 5, 3, '2026-10-10T00:00:00Z', true)", [id]);
  await compPro(db, 'boss@example.com', id, at('2026-12-31T00:00:00Z'), NOW);
  await db.query("update admin_audit set created_at = '2026-10-12T00:00:00Z'");
  await db.query("update users set suspended_at = '2026-10-19T00:00:00Z', suspended_reason = 'by hand' where id = $1", [id]);
  await recordCapHit(db, id, 'allowance');
  await recordCapHit(db, id, 'allowance');
  const d = await userDetail(db, id, NOW);
  expect(d.history.map((h) => [h.at.slice(0, 10), h.type, h.what])).toEqual([
    ['2026-10-19', 'suspended', 'suspended'], ['2026-10-12', 'admin', 'comp_pro'], ['2026-10-10', 'topup', '5'],
    ['2026-10-02', 'funnel', 'trial_started'], ['2026-10-01', 'funnel', 'first_project'], ['2026-10-01', 'funnel', 'signup'],
  ]);
  expect(d.history[0].detail).toEqual({ reason: 'by hand' });
  expect(d.history[1].detail).toMatchObject({ by: 'boss@example.com', until: '2026-12-31T00:00:00.000Z' });
  expect(d.history[2].detail).toEqual({ priceUsd: 5, refunded: true });
  expect(d.history.at(-1)!.detail).toEqual({ source: 'tiktok' });
  expect(d.payments.topUps).toEqual([{ id: expect.any(Number), pack: '5', priceUsd: 5, creditUsd: 3, usedUsd: 0, refunded: true, createdAt: '2026-10-10T00:00:00.000Z' }]);
  expect(d.capHits).toEqual([{ kind: 'allowance', count: 2, lastAt: expect.any(String) }]);
  expect(d.planKind).toBe('comp');
});

test('projects: name, last edit, size and share state, never the code; shared songs with plays and reports', async () => {
  const db = kit().db;
  const id = await createUser(db, 's@example.com');
  const mk = async (name: string, updated: string) => (await db.query(
    "insert into projects (owner_id, slug, name, code, updated_at) values ($1, $2, $2, 'SECRET_SONG_CODE', $3) returning id", [id, name, updated])).rows[0].id as string;
  const a = await mk('Alpha', '2026-10-10T00:00:00Z');
  const b = await mk('Beta', '2026-10-18T00:00:00Z');
  await mk('Gone', '2026-10-19T00:00:00Z');
  await db.query("update projects set trashed_at = now() where name = 'Gone'");
  await db.query("insert into exports (project_id, stem, kind, key, bytes) values ($1, 'mix', 'wav', 'k', 3000)", [a]);
  await db.query("insert into samples (project_id, sound_name, file_name, key, bytes, mime) values ($1, 'v', 'a.wav', 'k2', 500, 'audio/wav')", [a]);
  await db.query("insert into shares (id, project_id, owner_id, name, code, plays, reports) values ('sh1', $1, $2, 'Alpha', 'SECRET_SONG_CODE', 12, 1)", [a, id]);
  await db.query("insert into share_reports (share_id, reason) values ('sh1', 'loud')");
  await db.query("insert into shares (id, project_id, owner_id, name, code, stopped_at) values ('sh2', $1, $2, 'Beta', 'x', now())", [b, id]);
  const d = await userDetail(db, id, NOW);
  expect(d.projects).toEqual([
    { id: b, name: 'Beta', updatedAt: '2026-10-18T00:00:00.000Z', bytes: 0, share: 'stopped' },
    { id: a, name: 'Alpha', updatedAt: '2026-10-10T00:00:00.000Z', bytes: 3500, share: 'live' },
  ]);
  expect(d.shares.map((s) => [s.id, s.plays, s.reports, s.live, s.lastReport])).toEqual([['sh1', 12, 1, true, 'loud'], ['sh2', 0, 0, false, null]]);
  expect(JSON.stringify(d)).not.toContain('SECRET_SONG_CODE');
  expect(d.payments).toEqual({ subscription: null, topUps: [], tracks: [] });
  expect(d.period.daily.length).toBeGreaterThan(0);   // Free: the calendar month so far
  expect(d.period.daily[0].day).toBe('2026-10-01');
  expect(d.period.daily.at(-1)!.day).toBe('2026-10-20');
});
