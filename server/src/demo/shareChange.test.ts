// "Change it and send it back": a friend who opens a shared track changes it once with no account, on the home
// page's free-change machinery (the same cookie, model, budget, per-IP count), and the maker's track is never
// touched. The friend's version is stored apart (share_versions) and has its own page.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { fakeClient, gate, until, type ScriptedTurn } from '../ai/fake';
import { setDailyBudget } from '../billing/budgets';
import { useKit } from '../testkit';
import { createApp } from '../http/routes';
import { songPageHtml } from '../shares/routes';
import { publicShare } from '../shares/shares';
import { cleanRequest, publicVersion } from '../shares/versions';
import { isPublicTryApi, CHANGE_PER_IP, CHANGE_TRIES, TRY_MODEL } from './tryRoutes';
import { SHARE_CHANGES_PER_DAY } from './shareChange';
import { tempDir } from '../testing/tmp';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });

const SONG = 'setcpm(30)\ns("bd*4, [~ hh]*4").note("c3 eb3 g3")';
const FASTER = SONG.replace('setcpm(30)', 'setcpm(40)');
const change: ScriptedTurn[] = [
  { tools: [{ name: 'propose_edit', input: { find: 'setcpm(30)', replace: 'setcpm(40)', reason: 'faster' } }], usage: { input_tokens: 2500, output_tokens: 200 } },
  { text: 'Made it faster.' },
];
let clients: ReturnType<typeof fakeClient>[] = [];
const calls = () => clients.flatMap((c) => c.calls);
const mk = (script: ScriptedTurn[] = change, over: Parameters<typeof hostedTestDeps>[2] = {}, app: Parameters<typeof hostedTestDeps>[3] = {}) => {
  clients = [];
  return createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, ...over }, {
    client: () => { const c = fakeClient(script); clients.push(c); return c; },
    ...app,
  }));
};
type App = ReturnType<typeof mk>;
/** A browser with its own cookies (signed out unless `cookie` carries a session). */
function browser(app: App, session = '') {
  let jar = '';
  const keep = (r: Response) => {
    const set = r.headers.getSetCookie().map((x) => x.split(';')[0].trim());
    if (set.length) jar = [...jar.split('; ').filter((x) => x && !set.some((s) => s.split('=')[0] === x.split('=')[0])), ...set].join('; ');
    return r;
  };
  const cookie = () => [session, jar].filter(Boolean).join('; ');
  return {
    cookies: () => jar,
    get: async (url: string) => keep(await app.request(url, { headers: { cookie: cookie() } })),
    post: async (url: string, json: unknown, headers: Record<string, string> = {}) =>
      keep(await app.request(url, { method: 'POST', headers: { cookie: cookie(), ...ORIGIN, 'content-type': 'application/json', ...headers }, body: JSON.stringify(json) })),
    del: async (url: string) => keep(await app.request(url, { method: 'DELETE', headers: { cookie: cookie(), ...ORIGIN } })),
  };
}
/** The maker: signed in, with one shared track. */
async function shared(app: App, name = 'Tavern night', email = 'maker@example.com') {
  const { cookie } = await signIn(app, { email });
  const maker = browser(app, cookie);
  const made = await (await maker.post('/api/projects', { name, code: SONG })).json();
  const res = await maker.post(`/api/projects/${made.id}/share`, { noNickname: true });
  expect(res.status).toBe(200);
  return { maker, slug: made.id as string, id: (await res.json()).share.id as string };
}
const rows = async (shareId: string) => (await kit().db.query(
  'select id, visitor_id, user_id, request, chip, code, base_code, tries, cost_usd::float8 as cost, made_at from share_versions where share_id = $1 order by created_at', [shareId])).rows;
const visitorCost = async () => (await kit().db.query<{ n: number; usd: number }>(
  `select count(*)::int as n, coalesce(sum(cost_usd), 0)::float8 as usd from usage_events where audience = 'visitor' and user_id is null`)).rows[0];
const dayStart = () => new Date(Math.floor(Date.now() / 864e5) * 864e5);

test('a friend changes a shared track with no account: the cheap visitor model, a visitor cost, a version stored apart; the maker\'s track is not touched', async () => {
  const app = mk();
  const { id, maker, slug } = await shared(app);
  const friend = browser(app);
  // the page asks what this visitor may do: the change is on offer, and the browser has its signed visitor cookie from
  // here on (so two tabs of it are one visitor)
  const state = await friend.get(`/api/shares/${id}/change`);
  expect(await state.json()).toEqual({ state: 'open' });
  expect(friend.cookies()).toContain('sh_visitor');
  const before = await visitorCost();
  const r = await friend.post(`/api/shares/${id}/change`, { change: 'make it faster' });
  expect(r.status).toBe(200);
  const { version } = await r.json();
  expect(version).toMatchObject({ shareId: id, name: 'Tavern night', code: FASTER, mine: true, request: 'make it faster', chip: null });
  expect(version.id).toMatch(/^[a-z0-9]{12}$/);
  expect(friend.cookies()).toContain('sh_visitor');
  // one model turn, on the visitors' model and bounds, with the shared track in it
  expect(calls().length).toBeGreaterThan(0);
  for (const call of calls()) {
    expect(call.model).toBe(TRY_MODEL.model);
    expect(call.max_tokens).toBe(TRY_MODEL.maxTokens);
  }
  expect(JSON.stringify(calls()[0].messages)).toContain('setcpm(30)');
  // its cost is a visitor's, never an account's (not the maker's, not anyone's)
  const after = await visitorCost();
  expect(after.n).toBeGreaterThan(before.n);
  expect((await kit().db.query(`select count(*)::int as n from usage_events where user_id is not null`)).rows[0].n).toBe(0);
  const saved = await rows(id);
  expect(saved).toHaveLength(1);
  expect(saved[0]).toMatchObject({ id: version.id, request: 'make it faster', code: FASTER, base_code: SONG, tries: 1, user_id: null });
  expect(saved[0].cost).toBeCloseTo(after.usd - before.usd, 6);
  // the maker's track: the same share, project and code as before
  expect((await (await friend.get(`/api/shares/${id}`)).json()).code).toBe(SONG);
  expect((await (await maker.get(`/api/projects/${slug}`)).json()).code).toBe(SONG);
  // the maker's share info counts it
  expect((await (await maker.get(`/api/projects/${slug}/share`)).json()).share).toMatchObject({ versions: 1, shared: true });
  // the version has its own public address; the words of the change go only to the browser that typed them
  expect(await (await friend.get(`/api/shares/${id}/versions/${version.id}`)).json()).toMatchObject({ id: version.id, code: FASTER, mine: true, request: 'make it faster' });
  const other = await (await browser(app).get(`/api/shares/${id}/versions/${version.id}`)).json();
  expect(other).toMatchObject({ id: version.id, code: FASTER, mine: false });
  expect(other).not.toHaveProperty('request');
  expect(JSON.stringify(other)).not.toContain(saved[0].visitor_id);
  // and the page now says so to that friend
  expect(await (await friend.get(`/api/shares/${id}/change`)).json()).toMatchObject({ state: 'used', version: { id: version.id } });
});

test('a chip works as a change; a body with both, neither, a model, code or unknown fields is refused with no model call', async () => {
  const app = mk();
  const { id } = await shared(app);
  const friend = browser(app);
  for (const bad of [{}, { chip: 'faster', change: 'and louder' }, { chip: 'nope' }, { change: 'x' }, { change: 'a'.repeat(201) }, { change: 'faster', model: 'claude-opus-4-8' }, { change: 'faster', code: 'x' }, { change: '\u0007\u0007 \n ' }]) {
    expect((await friend.post(`/api/shares/${id}/change`, bad)).status).toBe(400);
  }
  expect(calls()).toHaveLength(0);
  expect(await rows(id)).toHaveLength(0);
  const { version } = await (await friend.post(`/api/shares/${id}/change`, { chip: 'faster' })).json();
  expect(version).toMatchObject({ code: FASTER, chip: 'faster', request: 'Make it faster' });
});

test('one change per visitor per shared track: a second ask gets the same version back and calls no model', async () => {
  const app = mk();
  const { id } = await shared(app);
  const friend = browser(app);
  const first = (await (await friend.post(`/api/shares/${id}/change`, { chip: 'faster' })).json()).version;
  const n = calls().length;
  const cost = await visitorCost();
  for (const body of [{ chip: 'faster' }, { change: 'now make it darker please' }, { chip: 'bass' }]) {
    const again = await (await friend.post(`/api/shares/${id}/change`, body)).json();
    expect(again).toMatchObject({ used: true, version: { id: first.id, code: FASTER } });
  }
  expect(calls()).toHaveLength(n);
  expect(await visitorCost()).toEqual(cost);
  expect(await rows(id)).toHaveLength(1);
  // another friend has their own one; another shared track is another change for the same friend
  const second = (await (await browser(app).post(`/api/shares/${id}/change`, { chip: 'faster' })).json()).version;
  expect(second.id).not.toBe(first.id);
  const other = await shared(app, 'Second track', 'maker2@example.com');
  expect((await (await friend.post(`/api/shares/${other.id}/change`, { chip: 'faster' })).json()).version.shareId).toBe(other.id);
});

test('two tabs at the same moment: one change is made, the other is told to wait, and one row holds it', async () => {
  const app = mk();
  const { id } = await shared(app);
  const friend = browser(app);
  await friend.get(`/api/shares/${id}/change`);   // the page's first request: both tabs carry its cookie
  const [a, b] = await Promise.all([friend.post(`/api/shares/${id}/change`, { chip: 'faster' }), friend.post(`/api/shares/${id}/change`, { chip: 'faster' })]);
  expect([a.status, b.status].sort()).toEqual([200, 409]);
  expect(await rows(id)).toHaveLength(1);
  expect((await rows(id))[0].tries).toBe(1);
});

test('the turn is claimed in the database before the model is called: a second server cannot start more turns for the same visitor', async () => {
  const app = mk([{ fail: 'error' }]);
  const { id } = await shared(app);
  const friend = browser(app);
  expect(await (await friend.post(`/api/shares/${id}/change`, { chip: 'faster' })).json()).toEqual({ fallback: true, left: true });
  expect(await (await friend.post(`/api/shares/${id}/change`, { chip: 'faster' })).json()).toEqual({ fallback: true, left: false });
  const n = calls().length;
  for (let i = 0; i < 5; i++) expect(await (await friend.post(`/api/shares/${id}/change`, { change: `try number ${i}` })).json()).toEqual({ fallback: true, left: false });
  expect(calls()).toHaveLength(n);
  expect((await rows(id))[0]).toMatchObject({ code: null, tries: CHANGE_TRIES });
  expect(await (await friend.get(`/api/shares/${id}/change`)).json()).toEqual({ state: 'spent' });
  // nothing of it is public
  expect((await friend.get(`/api/shares/${id}/versions/${(await rows(id))[0].id}`)).status).toBe(404);
});

test('a change whose code does not play, or that changes nothing, is not kept', async () => {
  const broken: ScriptedTurn[] = [
    { tools: [{ name: 'propose_edit', input: { find: 'setcpm(30)', replace: 'setcpm(40))', reason: 'broken' } }] },
    { text: 'Done.' }, { text: 'Done.' }, { text: 'Done.' },
  ];
  const app = mk(broken);
  const { id } = await shared(app);
  expect((await (await browser(app).post(`/api/shares/${id}/change`, { chip: 'faster' })).json()).fallback).toBe(true);
  const app2 = mk([{ text: 'It is fast already.' }]);
  const two = await shared(app2, 'Other', 'maker2@example.com');
  expect((await (await browser(app2).post(`/api/shares/${two.id}/change`, { chip: 'faster' })).json()).fallback).toBe(true);
  for (const s of [id, two.id]) expect((await rows(s)).every((r) => r.code === null)).toBe(true);
});

test('inside the visitors\' daily budget: with the budget spent the change is refused with no model call and no row', async () => {
  const app = mk();
  const { id } = await shared(app);
  const friend = browser(app);
  await setDailyBudget(kit().db, 'visitor', 0, 'test');
  expect(await (await friend.post(`/api/shares/${id}/change`, { chip: 'faster' })).json()).toEqual({ fallback: true, left: true });
  expect(calls()).toHaveLength(0);
  expect(await rows(id)).toHaveLength(0);
  await setDailyBudget(kit().db, 'visitor', 1, 'test');
  expect((await (await friend.post(`/api/shares/${id}/change`, { chip: 'faster' })).json()).version.code).toBe(FASTER);
});

test(`per IP: the address's ${CHANGE_PER_IP} free-change turns of the day are the home page's too (one counter), and new cookies do not get more`, async () => {
  const app = mk();
  const { id } = await shared(app);
  // each "friend" is a script that throws its cookie away: a new visitor every time, the same address
  const made: string[] = [];
  for (let i = 0; i < CHANGE_PER_IP + 3; i++) {
    const body = await (await browser(app).post(`/api/shares/${id}/change`, { chip: 'faster' })).json();
    if (body.version) made.push(body.version.id); else expect(body).toEqual({ fallback: true, left: true });
  }
  expect(made).toHaveLength(CHANGE_PER_IP);
  expect(await rows(id)).toHaveLength(CHANGE_PER_IP);
  // the same counter as the home page's free change: no second allowance for the address
  const keys = (await kit().db.query<{ key: string; count: number }>(`select key, count from rate_limits where key like 'tryChangeIp:%'`)).rows;
  expect(keys).toHaveLength(1);
  expect(keys[0].count).toBeGreaterThanOrEqual(CHANGE_PER_IP);
  expect((await kit().db.query(`select 1 from rate_limits where key like 'shareChangeIp:%'`)).rowCount).toBe(0);
});

test(`per shared track: at most ${SHARE_CHANGES_PER_DAY} turns a day, whoever asks; a refused one costs the address nothing`, async () => {
  const app = mk();
  const { id } = await shared(app);
  await kit().db.query('insert into rate_limits (key, window_start, count) values ($1, $2, $3)', [`shareChange:${id}`, dayStart(), SHARE_CHANGES_PER_DAY]);
  expect(await (await browser(app).post(`/api/shares/${id}/change`, { chip: 'faster' })).json()).toEqual({ fallback: true, left: true });
  expect(calls()).toHaveLength(0);
  expect(await rows(id)).toHaveLength(0);
  expect((await kit().db.query<{ count: number }>(`select count from rate_limits where key like 'tryChangeIp:%'`)).rows[0].count).toBe(0);
  // another shared track is not held back by this one
  const other = await shared(app, 'Second track', 'maker2@example.com');
  expect((await (await browser(app).post(`/api/shares/${other.id}/change`, { chip: 'faster' })).json()).version.code).toBe(FASTER);
});

test('the change is rate limited per IP like the track page', async () => {
  const app = mk(change, { rateRules: { songPage: { limit: 2, windowSec: 600 } } });
  const { id } = await shared(app);
  const friend = browser(app);
  expect((await friend.post(`/api/shares/${id}/change`, { chip: 'faster' })).status).toBe(200);
  expect((await friend.post(`/api/shares/${id}/change`, { chip: 'faster' })).status).toBe(200);
  expect((await friend.post(`/api/shares/${id}/change`, { chip: 'faster' })).status).toBe(429);
});

test('the maker on their own link is not offered the change and cannot take one; a signed-in friend can, as a visitor', async () => {
  const app = mk();
  const { id, maker } = await shared(app);
  expect(await (await maker.get(`/api/shares/${id}/change`)).json()).toEqual({ state: 'own', project: expect.any(String) });
  expect((await maker.post(`/api/shares/${id}/change`, { chip: 'faster' })).status).toBe(409);
  expect(calls()).toHaveLength(0);
  expect(await rows(id)).toHaveLength(0);
  const { cookie } = await signIn(app, { email: 'friend@example.com' });
  const friend = browser(app, cookie);
  expect(await (await friend.get(`/api/shares/${id}/change`)).json()).toEqual({ state: 'open' });
  const { version } = await (await friend.post(`/api/shares/${id}/change`, { chip: 'faster' })).json();
  expect(version.code).toBe(FASTER);
  const [row] = await rows(id);
  expect(row.user_id).not.toBeNull();
  // still the visitors' money: the friend's account is charged nothing, and their free changes are not used
  expect((await kit().db.query(`select count(*)::int as n from usage_events where user_id is not null`)).rows[0].n).toBe(0);
  // one per visitor still: the same signed-in friend gets the same version
  expect((await (await friend.post(`/api/shares/${id}/change`, { chip: 'bass' })).json())).toMatchObject({ used: true, version: { id: version.id } });
});

test('remixing switched off by the maker: no change either', async () => {
  const app = mk();
  const { id } = await shared(app);
  await kit().db.query('update shares set remix = false where id = $1', [id]);
  const friend = browser(app);
  expect(await (await friend.get(`/api/shares/${id}/change`)).json()).toEqual({ state: 'off' });
  expect((await friend.post(`/api/shares/${id}/change`, { chip: 'faster' })).status).toBe(403);
  expect(calls()).toHaveLength(0);
});

test('stop sharing: the page and the friends\' versions are gone (404), and the rows deleted; sharing again does not bring them back', async () => {
  const app = mk();
  const { id, maker, slug } = await shared(app);
  const friend = browser(app);
  const { version } = await (await friend.post(`/api/shares/${id}/change`, { chip: 'faster' })).json();
  expect((await maker.del(`/api/projects/${slug}/share`)).status).toBe(200);
  expect((await friend.get(`/api/shares/${id}/versions/${version.id}`)).status).toBe(404);
  expect((await friend.get(`/api/shares/${id}/change`)).status).toBe(404);
  expect((await friend.post(`/api/shares/${id}/change`, { chip: 'faster' })).status).toBe(404);
  expect((await friend.post(`/api/shares/${id}/versions/${version.id}/precheck`, { code: FASTER })).status).toBe(404);
  expect(await rows(id)).toHaveLength(0);
  expect((await (await maker.post(`/api/projects/${slug}/share`, { noNickname: true })).json()).share).toMatchObject({ id, shared: true, versions: 0 });
  expect((await friend.get(`/api/shares/${id}/versions/${version.id}`)).status).toBe(404);
});

test('a track in the trash, deleted, or taken down by the operator: its friends\' versions are not public; a deleted project takes the rows', async () => {
  const app = mk();
  const { id, maker, slug } = await shared(app);
  const friend = browser(app);
  const { version } = await (await friend.post(`/api/shares/${id}/change`, { chip: 'faster' })).json();
  const url = `/api/shares/${id}/versions/${version.id}`;
  await kit().db.query('update shares set taken_down_at = now() where id = $1', [id]);
  expect((await friend.get(url)).status).toBe(404);
  expect((await friend.post(`/api/shares/${id}/change`, { chip: 'faster' })).status).toBe(404);
  await kit().db.query('update shares set taken_down_at = null where id = $1', [id]);
  expect((await friend.get(url)).status).toBe(200);
  expect((await maker.del(`/api/projects/${slug}`)).status).toBeLessThan(300);   // to the trash
  expect((await friend.get(url)).status).toBe(404);
  await kit().db.query('delete from projects where slug = $1', [slug]);          // purged
  expect(await rows(id)).toHaveLength(0);
});

test('a share stopped while the model works: the late change is dropped, nothing is stored', async () => {
  // the model's answer waits until the share is stopped below, however long that takes on the machine
  const stopped = gate();
  const slow: ScriptedTurn[] = [{ ...change[0], before: stopped.wait }, change[1]];
  const app = mk(slow);
  const { id, maker, slug } = await shared(app);
  const friend = browser(app);
  await friend.get(`/api/shares/${id}/change`);
  const pending = friend.post(`/api/shares/${id}/change`, { chip: 'faster' });
  await until(() => calls().length > 0);
  // the model is at work (the turn is claimed); the maker stops sharing
  expect((await rows(id))[0]).toMatchObject({ tries: 1, code: null });
  expect((await maker.del(`/api/projects/${slug}/share`)).status).toBe(200);
  stopped.open();
  expect(await (await pending).json()).toEqual({ fallback: true, left: false });
  expect(await rows(id)).toHaveLength(0);
  // shared again while a late writer could still be around: nothing of the old change is there
  await maker.post(`/api/projects/${slug}/share`, { noNickname: true });
  expect(await rows(id)).toHaveLength(0);
});

test('a version can be reported and taken down on its own: the maker\'s track stays up', async () => {
  const alerts: string[] = [];
  const app = mk(change, { adminEmails: ['admin@example.com'] }, { alert: async (m: string) => { alerts.push(m); } });
  const { id, maker, slug } = await shared(app);
  const friend = browser(app);
  const { version } = await (await friend.post(`/api/shares/${id}/change`, { chip: 'faster' })).json();
  const reporter = browser(app);
  expect((await reporter.post(`/api/shares/${id}/versions/${version.id}/report`, { reason: 'rude <b>words</b>' })).status).toBe(200);
  // a repeat is thanked, not counted again
  expect((await reporter.post(`/api/shares/${id}/versions/${version.id}/report`, { reason: 'again' })).status).toBe(200);
  expect((await reporter.post(`/api/shares/${id}/versions/${version.id}/report`, { reason: 'x', extra: 1 })).status).toBe(400);
  const reports = (await kit().db.query('select version_id, reason from share_reports where share_id = $1', [id])).rows;
  expect(reports).toHaveLength(1);
  expect(reports[0]).toMatchObject({ version_id: version.id });
  expect(alerts.join('\n')).toContain(`/s/${id}/v/${version.id}`);
  // the operator takes the version down: it is gone, the friend cannot make another, the track still plays
  const { cookie } = await signIn(app, { email: 'admin@example.com' });
  const admin = browser(app, cookie);
  expect((await (await admin.get('/api/admin/shares')).json()).shares[0]).toMatchObject({ id, reportedVersion: version.id, reports: 1 });
  const down = await admin.post(`/api/admin/share-versions/${version.id}/take-down`, { down: true });
  expect(down.status).toBe(200);
  expect((await down.json()).shares[0]).toMatchObject({ id, reportedVersion: null, live: true });
  expect((await friend.get(`/api/shares/${id}/versions/${version.id}`)).status).toBe(404);
  expect(await (await friend.get(`/api/shares/${id}/change`)).json()).toEqual({ state: 'spent' });
  expect(await (await friend.post(`/api/shares/${id}/change`, { chip: 'faster' })).json()).toEqual({ fallback: true, left: false });
  expect((await friend.get(`/api/shares/${id}`)).status).toBe(200);
  expect((await (await maker.get(`/api/projects/${slug}/share`)).json()).share.versions).toBe(0);
  // not the operator: refused
  expect((await friend.post(`/api/admin/share-versions/${version.id}/take-down`, { down: true })).status).toBeGreaterThanOrEqual(401);
});

test('"Keep my version": signed in, the version is copied into the account with the maker credited; signed out it is refused', async () => {
  const app = mk();
  const { id } = await shared(app);
  const friend = browser(app);
  const { version } = await (await friend.post(`/api/shares/${id}/change`, { chip: 'faster' })).json();
  expect((await friend.post(`/api/shares/${id}/versions/${version.id}/remix`, {})).status).toBe(401);
  const { cookie } = await signIn(app, { email: 'friend@example.com' });
  const kept = await browser(app, cookie).post(`/api/shares/${id}/versions/${version.id}/remix`, {});
  expect(kept.status).toBe(200);
  const copy = await kept.json();
  const project = await (await browser(app, cookie).get(`/api/projects/${copy.id}`)).json();
  expect(project.code).toBe(`// remix of "Tavern night": shawarma.example/s/${id}\n${FASTER}`);
});

test('the precheck checks only the version itself', async () => {
  const seen: string[] = [];
  const app = mk(change, {}, { precheck: async (code: string) => { seen.push(code); return { hang: false }; } });
  const { id } = await shared(app);
  const friend = browser(app);
  const { version } = await (await friend.post(`/api/shares/${id}/change`, { chip: 'faster' })).json();
  expect((await friend.post(`/api/shares/${id}/versions/${version.id}/precheck`, { code: 'alert(1)' })).status).toBe(400);
  expect((await friend.post(`/api/shares/${id}/versions/${version.id}/precheck`, { code: SONG })).status).toBe(400);
  expect(await (await friend.post(`/api/shares/${id}/versions/${version.id}/precheck`, { code: FASTER })).json()).toMatchObject({ ok: true });
  expect(seen.filter((c) => c === FASTER).length).toBeGreaterThan(0);
  expect(seen).not.toContain('alert(1)');
});

test('which routes are open to signed-out visitors: the change, the version, its precheck and report; nothing else', () => {
  for (const [m, p] of [['GET', '/api/shares/k3x9ab/change'], ['POST', '/api/shares/k3x9ab/change'], ['GET', '/api/shares/k3x9ab/versions/abcdef123456'],
    ['POST', '/api/shares/k3x9ab/versions/abcdef123456/precheck'], ['POST', '/api/shares/k3x9ab/versions/abcdef123456/report']]) expect(isPublicTryApi(m, p)).toBe(true);
  for (const [m, p] of [['POST', '/api/shares/k3x9ab/versions/abcdef123456/remix'], ['POST', '/api/shares/k3x9ab/versions/abcdef123456'], ['DELETE', '/api/shares/k3x9ab/change'],
    ['GET', '/api/shares/k3x9ab/versions'], ['GET', '/api/shares/k3x9ab/versions/abcdef123456/precheck'], ['POST', '/api/shares/NOPE/change'], ['POST', '/api/admin/share-versions/abcdef123456/take-down'],
    ['POST', '/api/shares/k3x9ab/versions/ABCDEF123456/report']]) expect(isPublicTryApi(m, p)).toBe(false);
});

test('the words of a change are stored as one clean line, and the version\'s page escapes every word and is never indexed', async () => {
  expect(cleanRequest('  make\nit\u0000 <b>faster</b>\u202e  ')).toBe('make it <b>faster</b>');
  expect(cleanRequest('x'.repeat(500))).toHaveLength(200);
  const app = mk();
  const { id } = await shared(app, 'Night <script>alert(1)</script> "x"');
  const friend = browser(app);
  const { version } = await (await friend.post(`/api/shares/${id}/change`, { change: '<img src=x onerror=alert(1)> faster' })).json();
  expect(version.request).toBe('<img src=x onerror=alert(1)> faster');
  const s = (await publicShare(kit().db, id))!;
  const v = (await publicVersion(kit().db, id, version.id))!;
  const shell = '<html lang="en"><head><title>Shawarma</title><meta name="robots" content="noindex" /></head><body><div id="root"></div></body></html>';
  for (const lang of ['en', 'ar'] as const) {
    const html = songPageHtml(shell, { ...s, indexable: true }, 'https://shawarma.test', lang, v);
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).not.toContain('rel="canonical"');
    expect(html).not.toContain('hreflang');
    expect(html).not.toContain('<script>alert(1)');
    expect(html).not.toContain('onerror');          // the friend's words are not on the page at all
    expect(html).toContain(`/s/${id}/v/${version.id}`);
  }
  // the track's own page keeps its head as it was: indexable when it has earned it, canonical, both languages
  const own = songPageHtml(shell, { ...s, indexable: true }, 'https://shawarma.test', 'en');
  expect(own).not.toContain('noindex');
  expect(own).toContain(`<link rel="canonical" href="https://shawarma.test/s/${id}">`);
  expect(own).toContain('hreflang="ar"');
  expect(own).toContain('Made in Shawarma, with AI.');
});

test('the version\'s page is served with noindex, and 404 once the track is not shared', async () => {
  const dist = await tempDir('share-dist-');
  await fs.writeFile(path.join(dist, 'index.html'), '<html lang="en"><head><title>Shawarma</title></head><body><div id="root"></div></body></html>');
  const app = mk(change, {}, { appDist: dist });
  const { id, maker, slug } = await shared(app);
  const friend = browser(app);
  const { version } = await (await friend.post(`/api/shares/${id}/change`, { chip: 'faster' })).json();
  for (const p of [`/s/${id}/v/${version.id}`, `/ar/s/${id}/v/${version.id}`]) {
    const page = await app.request(p, { headers: { host: 'localhost:5173' } });
    expect(page.status).toBe(200);
    expect(page.headers.get('x-robots-tag')).toBe('noindex');
    expect(await page.text()).toContain('Tavern night');
  }
  expect((await app.request(`/s/${id}/v/aaaaaaaaaaaa`, { headers: { host: 'localhost:5173' } })).status).toBe(404);
  await maker.del(`/api/projects/${slug}/share`);
  expect((await app.request(`/s/${id}/v/${version.id}`, { headers: { host: 'localhost:5173' } })).status).toBe(404);
});
