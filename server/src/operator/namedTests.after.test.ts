// A test member is Pro during the test and Free, with 5 free changes a week, from the moment it ends. What the
// product does TODAY for an account that goes down to Free with more than 3 tracks (http/hosted.ts projectLimit:
// "Someone already over it keeps every project; they just can't make another") holds for a member too:
//   - every track made during the test stays, opens and can be changed (with the week's free changes);
//   - no new track of their own until they have fewer than 3 (delete some, or pay);
//   - the week's track is its own rule: one a week, never counted, so it can be made even while over 3;
//   - the offer in the refusal is Pro without a free week (the test was the free time).
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { checkAllowance } from '../billing/allowance';
import { PLANS } from '../billing/plans';
import type { BillingStatus } from '../billing/routes';
import { projectCount } from '../http/hosted';
import { createApp } from '../http/routes';
import { useKit } from '../testkit';
import { addToTest, createTest } from './namedTests';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });

const ADMIN = 'boss@example.com';
const HOUR = 3600e3;
const SONG = 'setcpm(30)\ns("bd*4")';
/** The test: made on Monday November 16, 14 days, so it ends with Monday November 30 (UTC). */
const START = new Date('2026-11-16T09:00:00Z');
const DURING = new Date('2026-11-18T12:00:00Z');

test('a member is Pro in the test; after its end Free with 5 changes a week: the tracks stay, no new own track until under 3, the week\'s track still once a week', async () => {
  const { db } = kit();
  const clock = { now: START };
  const app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, now: () => clock.now, adminEmails: [ADMIN] }));
  const me = await signIn(app, { email: 'gm@example.com' });
  const id = (await db.query<{ id: string }>('select id from users where email = $1', ['gm@example.com'])).rows[0].id;
  const send = (method: string, url: string, body?: unknown) => app.request(url, { method, headers: { cookie: me.cookie, ...ORIGIN, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const status = async () => (await (await app.request('/api/billing/status', { headers: { cookie: me.cookie } })).json()) as BillingStatus;
  const tracks = async () => (await (await app.request('/api/projects', { headers: { cookie: me.cookie } })).json()) as { id: string; name: string }[];
  const own = (name: string) => send('POST', '/api/projects', { name, code: SONG });
  const weekTrack = (week: string, name: string) => send('POST', '/api/week/track', { week, name, code: SONG });

  const t = await createTest(db, ADMIN, { name: 'Game night test', days: 14 }, START);
  expect(t.endsAt.toISOString()).toBe('2026-11-30T23:59:59.999Z');
  expect(await addToTest(db, ADMIN, t.id, [id], START)).toEqual([{ who: id, result: 'added' }]);

  // ---- during the test: Pro, with no weekly counter; more than 3 own tracks, and this week's track ----
  clock.now = DURING;
  const during = await status();
  expect(during).toMatchObject({ plan: 'pro', comp: true, test: { name: 'Game night test', ask: false } });
  expect(during.freeReplies).toBeUndefined();
  expect(PLANS.free.maxProjects).toBe(3);
  for (const name of ['Tavern night', 'Dungeon door', 'Dragon fight', 'Long road', 'Camp fire']) expect((await own(name)).status, name).toBe(200);
  expect((await weekTrack('2026-11-16', 'Oud for a quiet night')).status).toBe(200);
  expect(await projectCount(db, id)).toBe(5);   // the week's track is not one of them
  expect(await tracks()).toHaveLength(6);

  // ---- the moment the test ends: Free, 5 free changes a week, nothing lost ----
  clock.now = new Date(t.endsAt.getTime() + HOUR);   // Tuesday December 1, 00:59 UTC: the week of November 30
  const after = await status();
  expect(after.plan).toBe('free');
  expect(after.comp).toBeFalsy();
  expect(after.freeReplies).toMatchObject({ total: 5, left: 5 });
  expect(after.test).toMatchObject({ name: 'Game night test', ask: true });
  expect(await checkAllowance(db, id, clock.now)).toMatchObject({ plan: 'free', ok: true, freeReplies: { total: 5, left: 5 }, trialUsed: true });
  // they keep every track: all 6 are listed and each one opens
  const kept = await tracks();
  expect(kept.map((p) => p.name).sort()).toEqual(['Camp fire', 'Dragon fight', 'Dungeon door', 'Long road', 'Oud for a quiet night', 'Tavern night']);
  for (const p of kept) expect((await app.request(`/api/projects/${p.id}`, { headers: { cookie: me.cookie } })).status, p.name).toBe(200);
  // ...and each can still be saved (changing a track they have is not making a new one)
  const first = kept.find((p) => p.name === 'Tavern night')!;
  expect((await send('PUT', `/api/projects/${first.id}`, { code: `${SONG}\n// louder` })).status).toBe(200);

  // no new track of their own while they have 3 or more: refused, with the way on, and no free week offered again
  const refused = await own('One more');
  expect(refused.status).toBe(402);
  const body = await refused.json() as { error: string; code: string; canUpgrade?: boolean };
  expect(body).toMatchObject({ code: 'project_limit', canUpgrade: true });
  expect(body.error).toBe(`You have 5 projects and the Free plan keeps 3, so you can't make a new one. Delete some, or upgrade to Pro for up to ${PLANS.pro.maxProjects}.`);
  expect(body.error).not.toMatch(/7 days|free trial|trial/i);
  expect(await tracks()).toHaveLength(6);

  // the week's track is its own rule: the new week's one can be made while over 3, once
  expect((await weekTrack('2026-11-30', 'A beat for rain')).status).toBe(200);
  const again = await weekTrack('2026-11-30', 'A second one');
  expect(again.status).toBe(409);
  expect((await again.json() as { code: string }).code).toBe('made');
  // last week's idea is over: no way to an extra track through it
  expect((await weekTrack('2026-11-16', 'Late')).status).toBe(409);
  expect(await projectCount(db, id)).toBe(5);
  expect(await tracks()).toHaveLength(7);

  // down to 3 of their own: still the most on Free; under 3: a new one is made
  const byName = async (name: string) => (await tracks()).find((p) => p.name === name)!.id;
  for (const name of ['Camp fire', 'Long road']) expect((await send('DELETE', `/api/projects/${await byName(name)}`)).status, name).toBe(200);
  const atThree = await own('One more');
  expect(atThree.status).toBe(402);
  expect((await atThree.json() as { error: string }).error).toBe(`You have 3 projects, the most on the Free plan. Delete one to make room, or upgrade to Pro for up to ${PLANS.pro.maxProjects}.`);
  expect((await send('DELETE', `/api/projects/${await byName('Dragon fight')}`)).status).toBe(200);
  expect((await own('One more')).status).toBe(200);
  expect(await projectCount(db, id)).toBe(3);
  // the two week's tracks were never in the count, and are still there
  expect((await tracks()).map((p) => p.name).sort()).toEqual(['A beat for rain', 'Dungeon door', 'One more', 'Oud for a quiet night', 'Tavern night']);
});
