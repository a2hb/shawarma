// First sound fast: the two times of a reply, sent by the app and shown as medians in the admin view.
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { createApp } from '../http/routes';
import { useKit } from '../testkit';
import { recordSoundTimes, soundTimesReport, SOUND_TIMES_PER_DAY } from './soundTimes';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });

const ADMIN = 'boss@example.com';
let app: ReturnType<typeof createApp>;
beforeEach(() => { app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, adminEmails: [ADMIN] })); });

const req = (cookie: string) => (url: string, json?: unknown) => app.request(url, json === undefined
  ? { headers: { cookie } }
  : { method: 'POST', headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(json) });
const idOf = async (email: string) => (await kit().db.query('select id from users where email = $1', [email])).rows[0].id as string;
const good = { newTrack: true, firstSoundMs: 1800, finishedMs: 24000, steps: 2 };

test('POST /api/me/sound-times: signed in only, numbers only, in range', async () => {
  expect((await req('')('/api/me/sound-times', good)).status).toBe(401);
  const { cookie } = await signIn(app, { email: 'p@example.com' });
  const uid = await idOf('p@example.com');
  expect((await req(cookie)('/api/me/sound-times', good)).status).toBe(200);
  expect((await req(cookie)('/api/me/sound-times', { ...good, newTrack: false, firstSoundMs: null })).status).toBe(200);
  for (const bad of [
    { ...good, text: 'my request' }, { ...good, finishedMs: -1 }, { ...good, finishedMs: 600001 }, { ...good, firstSoundMs: 1.5 },
    { ...good, steps: 101 }, { ...good, newTrack: 'yes' }, { firstSoundMs: 1 }, {}, 'fast', null,
  ]) expect((await req(cookie)('/api/me/sound-times', bad)).status, JSON.stringify(bad)).toBe(400);
  const rows = await kit().db.query('select user_id, new_track, first_sound_ms, finished_ms, steps from reply_sound_times order by id');
  expect(rows.rows).toEqual([
    { user_id: uid, new_track: true, first_sound_ms: 1800, finished_ms: 24000, steps: 2 },
    { user_id: uid, new_track: false, first_sound_ms: null, finished_ms: 24000, steps: 2 },
  ]);
});

test('one account cannot fill the table: a day holds a fixed number of rows, also when they come at once', async () => {
  const { cookie } = await signIn(app, { email: 'p@example.com' });
  const uid = await idOf('p@example.com');
  const rows = async () => Number((await kit().db.query('select count(*)::int as n from reply_sound_times where user_id = $1', [uid])).rows[0].n);
  expect(SOUND_TIMES_PER_DAY).toBe(30);
  const day = new Date('2026-11-20T10:00:00Z');
  // all at once (a script, two tabs): the cap holds, not "count, then insert" racing past it
  const done = await Promise.all(Array.from({ length: SOUND_TIMES_PER_DAY + 10 }, () => recordSoundTimes(kit().db, uid, good, day)));
  expect(done.filter(Boolean)).toHaveLength(SOUND_TIMES_PER_DAY);
  expect(await rows()).toBe(SOUND_TIMES_PER_DAY);
  expect(await recordSoundTimes(kit().db, uid, good, day)).toBe(false);
  expect(await recordSoundTimes(kit().db, uid, good, new Date('2026-11-21T00:00:01Z'))).toBe(true);   // the next UTC day
  // the endpoint answers ok all the same (the app never retries or shows this)
  expect((await req(cookie)('/api/me/sound-times', good)).status).toBe(200);
});

test('one account cannot move the median: it is the median of each person\'s own median', async () => {
  await kit().db.query(`delete from users where email = 'owner@localhost'`);
  for (const e of ['a@example.com', 'b@example.com', 'c@example.com']) await signIn(app, { email: e });
  const [a, b, c] = [await idOf('a@example.com'), await idOf('b@example.com'), await idOf('c@example.com')];
  const now = new Date('2026-12-20T12:00:00Z');
  const at = new Date(now.getTime() - 3600e3);
  // a script on one account: its whole day's fill at the slowest time there is
  for (let i = 0; i < SOUND_TIMES_PER_DAY; i++) await recordSoundTimes(kit().db, a, { newTrack: true, firstSoundMs: 600_000, finishedMs: 600_000, steps: 0 }, at);
  await recordSoundTimes(kit().db, b, { newTrack: true, firstSoundMs: 1000, finishedMs: 10_000, steps: 1 }, at);
  await recordSoundTimes(kit().db, c, { newTrack: true, firstSoundMs: 2000, finishedMs: 20_000, steps: 1 }, at);
  const r = await soundTimesReport(kit().db, now, new Set());
  expect(r.newTracks).toMatchObject({ replies: SOUND_TIMES_PER_DAY + 2, firstSoundMedianMs: 2000, finishedMedianMs: 20_000 });
});

test('the times have their own rate-limit room: the Week 2 moments\' room being full does not refuse them, nor the reverse', async () => {
  const limited = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: { moments: { limit: 1, windowSec: 600 }, soundTimes: { limit: 1, windowSec: 600 } }, adminEmails: [ADMIN] }));
  const { cookie } = await signIn(limited, { email: 'r@example.com' });
  const post = (url: string, json: unknown) => limited.request(url, { method: 'POST', headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(json) });
  expect((await post('/api/me/moments', { kind: 'first_sound' })).status).not.toBe(429);
  expect((await post('/api/me/moments', { kind: 'first_sound' })).status).toBe(429);
  expect((await post('/api/me/sound-times', good)).status).toBe(200);
  expect((await post('/api/me/sound-times', good)).status).toBe(429);
});

test('the report: medians for new tracks and for changes, the last 28 days, without the house', async () => {
  await kit().db.query(`delete from users where email = 'owner@localhost'`);
  await signIn(app, { email: 'p@example.com' });
  await signIn(app, { email: 'q@example.com' });
  const { cookie: admin } = await signIn(app, { email: ADMIN });
  const [p, q, boss] = [await idOf('p@example.com'), await idOf('q@example.com'), await idOf(ADMIN)];
  const now = new Date('2026-12-20T12:00:00Z');
  const at = (d: number) => new Date(now.getTime() - d * 24 * 3600e3);
  const add = (u: string, newTrack: boolean, first: number | null, finished: number, d = 1) => recordSoundTimes(kit().db, u, { newTrack, firstSoundMs: first, finishedMs: finished, steps: 1 }, at(d));
  await add(p, true, 2000, 20000);
  await add(p, true, 3000, 30000);
  await add(q, true, 12000, 40000);
  await add(q, true, null, 50000);          // sound was locked: nothing played
  await add(q, false, 9000, 9000);
  await add(p, true, 500, 500, 40);         // older than the window
  await add(boss, true, 100, 100);          // the house
  const r = await soundTimesReport(kit().db, now, new Set([ADMIN]));
  expect(r).toEqual({
    days: 28,
    // each person's own median first (p: 2500 and 25000; q: 12000 and 45000), then the median of those
    newTracks: { replies: 4, heard: 3, firstSoundMedianMs: 7250, finishedMedianMs: 35000, under10s: 2 },
    changes: { replies: 1, heard: 1, firstSoundMedianMs: 9000, finishedMedianMs: 9000, under10s: 1 },
  });
  // the admin view gets it with the Week 2 report; nobody else does
  const res = await req(admin)('/api/admin/week2');
  expect(res.status).toBe(200);
  expect((await res.json()).speed).toMatchObject({ days: 28, newTracks: { replies: expect.any(Number) }, changes: { replies: expect.any(Number) } });
  const { cookie } = await signIn(app, { email: 'p@example.com' });
  expect((await req(cookie)('/api/admin/week2')).status).toBe(403);
});

test('no rows: the report is empty, not an error', async () => {
  expect(await soundTimesReport(kit().db, new Date(), new Set())).toEqual({
    days: 28,
    newTracks: { replies: 0, heard: 0, firstSoundMedianMs: null, finishedMedianMs: null, under10s: 0 },
    changes: { replies: 0, heard: 0, firstSoundMedianMs: null, finishedMedianMs: null, under10s: 0 },
  });
});
