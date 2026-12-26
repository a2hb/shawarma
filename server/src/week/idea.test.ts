// This week's idea and this week's track: where the idea comes from (the owner's, else the list in the repo), both
// languages, the week's edges in UTC, the owner-only admin field, and the mark for the track a person made from the
// idea.
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { listIdeaFor, WEEK_IDEAS, WEEK_IDEA_MAX } from '@shawarma/shared';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { createApp } from '../http/routes';
import { useKit } from '../testkit';
import { ideaNow, madeThisWeek, setWeekIdea, weekTrackOf } from './idea';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });
beforeEach(async () => { await kit().db.query('delete from week_ideas'); });

const SUN = new Date('2026-11-15T23:59:59.999Z');
const MON = new Date('2026-11-16T00:00:00Z');
const WED = new Date('2026-11-18T12:00:00Z');
const SONG = 'setcpm(30)\ns("bd*4")';

test('with nothing written by the owner, the idea is the list\'s for the week, in both languages', async () => {
  const { db } = kit();
  const now = await ideaNow(db, WED);
  expect(now).toEqual({ week: '2026-11-16', idea: WEEK_IDEAS[1], source: 'list', nextAt: '2026-11-23T00:00:00.000Z' });
  expect(now.idea.en).toBe('oud for a quiet night');
  expect(now.idea.ar).toBe('عود لليلة هادية');
});

test('the week\'s edges are Monday 00:00 UTC: the idea changes at that moment, not before', async () => {
  const { db } = kit();
  expect((await ideaNow(db, SUN)).week).toBe('2026-11-09');
  expect((await ideaNow(db, SUN)).idea).toEqual(listIdeaFor('2026-11-09'));
  expect((await ideaNow(db, MON)).week).toBe('2026-11-16');
  expect((await ideaNow(db, MON)).idea).toEqual(listIdeaFor('2026-11-16'));
  expect((await ideaNow(db, SUN)).nextAt).toBe('2026-11-16T00:00:00.000Z');
});

test('the owner\'s idea wins for its week only; the week after is the list\'s again; taking it away brings the list back', async () => {
  const { db } = kit();
  await setWeekIdea(db, '2026-11-16', { en: '  a beat for a sandstorm. ', ar: 'إيقاع لعاصفة رمل' }, 'admin@example.com');
  expect(await ideaNow(db, SUN)).toMatchObject({ week: '2026-11-09', source: 'list' });
  expect(await ideaNow(db, MON)).toEqual({ week: '2026-11-16', idea: { en: 'a beat for a sandstorm', ar: 'إيقاع لعاصفة رمل' }, source: 'owner', nextAt: '2026-11-23T00:00:00.000Z' });
  expect(await ideaNow(db, new Date('2026-11-23T00:00:00Z'))).toMatchObject({ week: '2026-11-23', source: 'list', idea: listIdeaFor('2026-11-23') });
  // written again: the newer words
  await setWeekIdea(db, '2026-11-16', { en: 'a beat for a storm', ar: 'إيقاع لعاصفة' }, 'admin@example.com');
  expect((await ideaNow(db, WED)).idea.en).toBe('a beat for a storm');
  await setWeekIdea(db, '2026-11-16', null, 'admin@example.com');
  expect(await ideaNow(db, WED)).toMatchObject({ source: 'list', idea: listIdeaFor('2026-11-16') });
});

test('an idea needs both languages, and a real week', async () => {
  const { db } = kit();
  await expect(setWeekIdea(db, '2026-11-16', { en: 'a beat for rain', ar: '  ' }, 'a')).rejects.toThrow(/both/i);
  await expect(setWeekIdea(db, '2026-11-16', { en: '', ar: 'إيقاع للمطر' }, 'a')).rejects.toThrow(/both/i);
  await expect(setWeekIdea(db, '2026-11-17', { en: 'a beat for rain', ar: 'إيقاع للمطر' }, 'a')).rejects.toThrow(/week/i);
  await expect(setWeekIdea(db, '2026-11-16', { en: 'a <b>beat</b>', ar: 'إيقاع للمطر' }, 'a')).rejects.toThrow(/letters/i);
  // long words are cut to the chip's room
  await setWeekIdea(db, '2026-11-16', { en: 'a '.repeat(80), ar: 'إيقاع للمطر' }, 'a');
  expect((await ideaNow(db, WED)).idea.en.length).toBeLessThanOrEqual(WEEK_IDEA_MAX);
});

const appAt = (clock: { now: Date }) => createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, now: () => clock.now, adminEmails: ['admin@example.com'] }));
const json = (cookie: string, method: string, body?: unknown) => ({ method, headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

test('GET /api/week: the idea for a signed-in person, and nothing for a visitor', async () => {
  const clock = { now: WED };
  const app = appAt(clock);
  expect((await app.request('/api/week')).status).toBe(401);
  const me = await signIn(app, { email: 'me@example.com' });
  const r = await app.request('/api/week', { headers: { cookie: me.cookie } });
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ week: '2026-11-16', idea: WEEK_IDEAS[1], nextAt: '2026-11-23T00:00:00.000Z', made: null });
  // who wrote the idea is not the app's business
  expect(JSON.stringify(await (await app.request('/api/week', { headers: { cookie: me.cookie } })).json())).not.toContain('source');
});

const make = (app: ReturnType<typeof appAt>, cookie: string, week: string, name: string) => app.request('/api/week/track', json(cookie, 'POST', { week, name, code: SONG }));
const uid = async (email: string) => (await kit().db.query<{ id: string }>('select id from users where email = $1', [email])).rows[0].id;
const live = async (id: string) => (await kit().db.query<{ name: string }>('select name from projects where owner_id = $1 and trashed_at is null order by created_at, name', [id])).rows.map((r) => r.name);
const marks = async () => (await kit().db.query<{ week: string; name: string }>(`select to_char(w.week, 'YYYY-MM-DD') as week, p.name from week_tracks w join projects p on p.id = w.project_id order by w.week`)).rows;

test('the week\'s track is made by its own route: one per person and week, shown in the chip\'s place, and gone with its track', async () => {
  const { db, store } = kit();
  const clock = { now: WED };
  const app = appAt(clock);
  const me = await signIn(app, { email: 'me@example.com' });
  const other = await signIn(app, { email: 'other@example.com' });
  const id = await uid('me@example.com');
  const week = async (cookie: string) => (await (await app.request('/api/week', { headers: { cookie } })).json()).made;
  // a bad body, a week that is over, signed out: nothing is made
  expect((await app.request('/api/week/track', json(me.cookie, 'POST', { name: 'X' }))).status).toBe(400);
  expect((await app.request('/api/week/track', json(me.cookie, 'POST', { week: '2026-11-16', name: '', code: SONG }))).status).toBe(400);
  expect((await make(app, me.cookie, '2026-11-09', 'Last week')).status).toBe(409);
  expect((await app.request('/api/week/track', { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/json' }, body: '{}' })).status).toBe(401);
  expect(await live(id)).toEqual([]);
  // made: a new track of the person's, marked for the week
  const ok = await make(app, me.cookie, '2026-11-16', 'Oud for a quiet night');
  expect(ok.status).toBe(200);
  const made = await ok.json();
  expect(made).toEqual({ ok: true, made: { id: made.made.id, name: 'Oud for a quiet night' }, project: { id: made.made.id, name: 'Oud for a quiet night', updatedAt: made.project.updatedAt } });
  expect(await store.readCode(id, made.made.id)).toBe(SONG);
  expect(await week(me.cookie)).toEqual(made.made);
  expect(await week(other.cookie)).toBeNull();
  expect(await weekTrackOf(db, id, '2026-11-16')).toEqual(made.made);
  // a second one in the same week is refused, with the first; nothing more is made
  const again = await make(app, me.cookie, '2026-11-16', 'Second');
  expect(again.status).toBe(409);
  expect(await again.json()).toMatchObject({ code: 'made', made: made.made });
  expect(await live(id)).toEqual(['Oud for a quiet night']);
  // two tabs at the same moment: one track
  const both = await Promise.all([make(app, other.cookie, '2026-11-16', 'Tab one'), make(app, other.cookie, '2026-11-16', 'Tab two')]);
  expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(await live(await uid('other@example.com'))).toHaveLength(1);
  // renamed: the new name
  await store.rename(id, made.made.id, 'Quiet oud');
  expect((await week(me.cookie)).name).toBe('Quiet oud');
  // in the trash: the chip is back, and a new track can be the week's
  await store.remove(id, (await week(me.cookie)).id);
  expect(await week(me.cookie)).toBeNull();
  expect((await make(app, me.cookie, '2026-11-16', 'Second')).status).toBe(200);
  expect((await week(me.cookie)).name).toBe('Second');
  // the next week: a new idea, nothing made yet
  clock.now = new Date('2026-11-23T00:00:00Z');
  expect(await week(me.cookie)).toBeNull();
});

test('Free keeps 3 tracks of its own PLUS one per weekly idea: the week\'s track does not count, this week or later', async () => {
  const { db, store } = kit();
  const clock = { now: WED };
  const app = appAt(clock);
  const me = await signIn(app, { email: 'free@example.com' });
  const id = await uid('free@example.com');
  const create = (name: string) => app.request('/api/projects', json(me.cookie, 'POST', { name, code: SONG }));
  for (const n of ['One', 'Two', 'Three']) expect((await create(n)).status).toBe(200);
  // the limit as before: a fourth track of the person's own is refused
  const refused = await create('Four');
  expect(refused.status).toBe(402);
  expect(await refused.json()).toMatchObject({ code: 'project_limit', canUpgrade: true, error: expect.stringContaining('You have 3 projects, the most on the Free plan.') });
  // the week's track is made all the same
  expect((await make(app, me.cookie, '2026-11-16', 'Week one')).status).toBe(200);
  expect(await live(id)).toHaveLength(4);
  // only ONE such track a week
  expect((await make(app, me.cookie, '2026-11-16', 'Week one again')).status).toBe(409);
  // it opens no room for an ordinary track, and the limit's words still count 3
  expect(await (await create('Four')).json()).toMatchObject({ code: 'project_limit', error: expect.stringContaining('You have 3 projects') });
  // a copy of the week's track is an ordinary track: refused at 3
  const weekOne = (await weekTrackOf(db, id, '2026-11-16'))!;
  expect((await app.request(`/api/projects/${weekOne.id}/duplicate`, json(me.cookie, 'POST', { name: 'Copy of week one' }))).status).toBe(402);
  // what the agent API and a remix make goes through the store's own check: counted, and never a week's track
  await expect(store.create(id, 'From an agent', SONG, { source: 'ai', message: 'made by an agent' })).rejects.toMatchObject({ refusal: { code: 'project_limit' } });
  expect(await marks()).toEqual([{ week: '2026-11-16', name: 'Week one' }]);

  // a later week: last week's track stays not counted, and this week's is one more
  clock.now = new Date('2026-11-25T12:00:00Z');
  expect((await create('Four')).status).toBe(402);
  expect((await make(app, me.cookie, '2026-11-23', 'Week two')).status).toBe(200);
  expect(await live(id)).toHaveLength(5);
  expect((await create('Four')).status).toBe(402);

  // deleting a week's track frees nothing: still 3 of the person's own
  await store.remove(id, weekOne.id);
  expect((await create('Four')).status).toBe(402);
  // it comes back from the trash though the account is at its limit (it never counted)
  const trashed = (await db.query<{ id: string }>('select id from projects where owner_id = $1 and trashed_at is not null', [id])).rows[0].id;
  expect((await app.request(`/api/trash/${trashed}/restore`, json(me.cookie, 'POST', {}))).status).toBe(200);
  expect(await live(id)).toHaveLength(5);
  // an ordinary track in the trash does not: the limit holds
  await store.remove(id, 'one');
  expect((await create('Four')).status).toBe(200);
  const one = (await db.query<{ id: string }>(`select id from projects where owner_id = $1 and trashed_at is not null and name = 'One'`, [id])).rows[0].id;
  expect((await app.request(`/api/trash/${one}/restore`, json(me.cookie, 'POST', {}))).status).toBe(402);
});

test('a person cannot turn an ordinary track into a week\'s track; a week\'s track that was replaced counts again', async () => {
  const { db, store } = kit();
  const clock = { now: WED };
  const app = appAt(clock);
  const me = await signIn(app, { email: 'tricks@example.com' });
  const id = await uid('tricks@example.com');
  const mine = await store.create(id, 'Ordinary', SONG);
  // the route makes a track; it takes no track to mark (the earlier body is refused whole)
  expect((await app.request('/api/week/track', json(me.cookie, 'POST', { projectId: mine.id, week: '2026-11-16' }))).status).toBe(400);
  expect((await app.request('/api/week/track', json(me.cookie, 'POST', { projectId: mine.id, week: '2026-11-16', name: 'Ordinary', code: SONG }))).status).toBe(400);
  expect(await marks()).toEqual([]);
  // the week's track in the trash, then a new one for the same week: the mark moves, the first is ordinary now
  await store.create(id, 'Two', SONG);
  expect((await make(app, me.cookie, '2026-11-16', 'Week A')).status).toBe(200);
  const a = (await weekTrackOf(db, id, '2026-11-16'))!;
  await store.remove(id, a.id);
  expect((await make(app, me.cookie, '2026-11-16', 'Week B')).status).toBe(200);
  expect(await marks()).toEqual([{ week: '2026-11-16', name: 'Week B' }]);
  // restoring the first brings an ordinary track back: allowed while under 3 of the person's own, then counted
  const trashed = (await db.query<{ id: string }>('select id from projects where owner_id = $1 and trashed_at is not null', [id])).rows[0].id;
  expect((await app.request(`/api/trash/${trashed}/restore`, json(me.cookie, 'POST', {}))).status).toBe(200);
  expect(await live(id)).toHaveLength(4);
  expect((await app.request('/api/projects', json(me.cookie, 'POST', { name: 'Fourth own', code: SONG }))).status).toBe(402);
  // only this file's module writes the mark: nothing else in the server can mint a week's track
  const { readdirSync, readFileSync, statSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  // fileURLToPath, not .pathname: a path with a space (the owner's checkout) comes back as %20 from .pathname
  const root = fileURLToPath(new URL('..', import.meta.url));
  const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(`${d}/${f}`).isDirectory() ? walk(`${d}/${f}`) : [`${d}/${f}`]));
  const writers = walk(root).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && /insert into week_tracks|update week_tracks/.test(readFileSync(f, 'utf8'))).map((f) => f.slice(root.length).replace(/^\//, ''));
  expect(writers).toEqual(['week/idea.ts']);
});

test('how many made this week\'s track: tracks whose first change was kept, not the house\'s, not the trash', async () => {
  const { db, store } = kit();
  const mk = async (email: string, changed: boolean) => {
    const u = (await db.query<{ id: string }>(`insert into users (email) values ($1) returning id`, [email])).rows[0];
    const p = await store.create(u.id, 'Week', SONG);
    const uuid = (await db.query<{ id: string }>('select id from projects where owner_id = $1', [u.id])).rows[0].id;
    await db.query(`insert into week_tracks (user_id, week, project_id, created_at) values ($1, '2026-11-16', $2, $3)`, [u.id, uuid, WED]);
    if (changed) await store.saveVersion(u.id, p.id, `${SONG}\n// made`, 'ai', 'the track');
    return { id: u.id, slug: p.id };
  };
  await mk('a@example.com', true);
  await mk('b@example.com', true);
  await mk('nothing@example.com', false);          // the first reply made nothing: still the simple beat
  await mk('house@example.com', true);
  const gone = await mk('trash@example.com', true);
  await store.remove(gone.id, gone.slug);
  expect(await madeThisWeek(db, '2026-11-16', ['house@example.com'])).toBe(2);
  expect(await madeThisWeek(db, '2026-11-23', ['house@example.com'])).toBe(0);
});

test('the admin field: owner only; it shows this week and the next with a preview, and sets or clears an idea', async () => {
  const clock = { now: WED };
  const app = appAt(clock);
  const member = await signIn(app, { email: 'member@example.com' });
  expect((await app.request('/api/admin/week-ideas')).status).toBe(401);
  expect((await app.request('/api/admin/week-ideas', { headers: { cookie: member.cookie } })).status).toBe(403);
  expect((await app.request('/api/admin/week-ideas/2026-11-16', json(member.cookie, 'PUT', { en: 'a beat for me', ar: 'إيقاع لي' }))).status).toBe(403);
  const admin = await signIn(app, { email: 'admin@example.com' });
  const get = async () => (await app.request('/api/admin/week-ideas', { headers: { cookie: admin.cookie } })).json();
  expect(await get()).toEqual({
    max: WEEK_IDEA_MAX, madeThisWeek: 0,
    weeks: [
      { week: '2026-11-16', from: '2026-11-16T00:00:00.000Z', owner: null, list: WEEK_IDEAS[1], shown: WEEK_IDEAS[1] },
      { week: '2026-11-23', from: '2026-11-23T00:00:00.000Z', owner: null, list: WEEK_IDEAS[2], shown: WEEK_IDEAS[2] },
    ],
  });
  // next week's idea
  const put = await app.request('/api/admin/week-ideas/2026-11-23', json(admin.cookie, 'PUT', { en: 'A beat for a sandstorm.', ar: 'إيقاع لعاصفة رمل' }));
  expect(put.status).toBe(200);
  const after = await get();
  expect(after.weeks[1]).toEqual({ week: '2026-11-23', from: '2026-11-23T00:00:00.000Z', owner: { en: 'A beat for a sandstorm', ar: 'إيقاع لعاصفة رمل' }, list: WEEK_IDEAS[2], shown: { en: 'A beat for a sandstorm', ar: 'إيقاع لعاصفة رمل' } });
  expect(after.weeks[0].owner).toBeNull();
  // people still see this week's; from Monday they see his
  const week = async () => (await (await app.request('/api/week', { headers: { cookie: member.cookie } })).json()).idea.en;
  expect(await week()).toBe(WEEK_IDEAS[1].en);
  clock.now = new Date('2026-11-23T00:00:00Z');
  expect(await week()).toBe('A beat for a sandstorm');
  // only this week and the next can be set; one language alone is refused; both empty clears
  expect((await app.request('/api/admin/week-ideas/2026-12-14', json(admin.cookie, 'PUT', { en: 'x y z', ar: 'س ص ع' }))).status).toBe(400);
  expect((await app.request('/api/admin/week-ideas/2026-11-16', json(admin.cookie, 'PUT', { en: 'x y z', ar: 'س ص ع' }))).status).toBe(400);
  expect((await app.request('/api/admin/week-ideas/2026-11-23', json(admin.cookie, 'PUT', { en: 'only english', ar: '' }))).status).toBe(400);
  expect(await week()).toBe('A beat for a sandstorm');
  expect((await app.request('/api/admin/week-ideas/2026-11-23', json(admin.cookie, 'PUT', { en: '', ar: '' }))).status).toBe(200);
  expect(await week()).toBe(WEEK_IDEAS[2].en);
  // each change is in the admin's audit log, with no more than the week and the words
  const audit = (await kit().db.query<{ action: string; admin_email: string }>(`select action, admin_email from admin_audit where action like 'week_idea%' order by id`)).rows;
  expect(audit).toEqual([{ action: 'week_idea_set', admin_email: 'admin@example.com' }, { action: 'week_idea_clear', admin_email: 'admin@example.com' }]);
});
