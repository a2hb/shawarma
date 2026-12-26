// One free change to a track made before signing up: on the same cheap visitor path and model as the track, inside
// the visitors' daily budget, one per track and only for the phone that made it. The changed track is what plays,
// what the precheck allows and what an account keeps.
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { fakeClient, gate, until, type ScriptedTurn } from '../ai/fake';
import { setDailyBudget } from '../billing/budgets';
import { useKit } from '../testkit';
import { createApp } from '../http/routes';
import { isPublicTryApi, CHANGE_PER_IP, CHANGE_TRIES, changeHoldUsd, TRY_MODEL } from './tryRoutes';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });

const SONG = 'setcpm(30)\ns("bd*4, [~ hh]*4").note("c3 eb3 g3")';
const FASTER = SONG.replace('setcpm(30)', 'setcpm(40)');
const write: ScriptedTurn[] = [
  { tools: [{ name: 'propose_edit', input: { from: 0, to: 0, replace: SONG, reason: 'a song' } }], usage: { input_tokens: 2000, output_tokens: 300 } },
  { text: 'Here is your song.' },
];
const change: ScriptedTurn[] = [
  { tools: [{ name: 'propose_edit', input: { find: 'setcpm(30)', replace: 'setcpm(40)', reason: 'faster' } }], usage: { input_tokens: 2500, output_tokens: 200 } },
  { text: 'Made it faster.' },
];
let clients: ReturnType<typeof fakeClient>[] = [];
let changers: ReturnType<typeof fakeClient>[] = [];
/** Model calls made so far (tracks and changes). */
const calls = () => clients.reduce((n, c) => n + c.calls.length, 0);
/** The model calls that answered a change. */
const changeCalls = () => changers.flatMap((c) => c.calls);
/** The app: a track request (its preface says "for the first time") gets `write`, a change request gets `changeScript`. */
const mk = (changeScript: ScriptedTurn[] = change, over: Parameters<typeof hostedTestDeps>[2] = {}) => {
  clients = [];
  changers = [];
  return createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, ...over }, {
    client: () => {
      const first = fakeClient(write);
      const later = fakeClient(changeScript);
      clients.push(first, later);
      changers.push(later);
      return { calls: later.calls, stream: (params: any, opts?: { signal?: AbortSignal }) => (JSON.stringify(params.messages?.[0] ?? '').includes('for the first time') ? first : later).stream(params, opts) };
    },
  }));
};
type App = ReturnType<typeof mk>;
function phone(app: App) {
  let jar = '';
  const keep = (r: Response) => {
    const set = r.headers.get('set-cookie');
    if (set) jar = set.split(/,(?=\s*\w+=)/).map((x) => x.split(';')[0].trim()).join('; ');
    return r;
  };
  return {
    /** This phone's cookies (its signed visitor cookie), for a request that also carries a session. */
    cookies: () => jar,
    get: async (url: string) => keep(await app.request(url, { headers: { cookie: jar } })),
    post: async (url: string, json: unknown, headers: Record<string, string> = {}) =>
      keep(await app.request(url, { method: 'POST', headers: { cookie: jar, ...ORIGIN, 'content-type': 'application/json', ...headers }, body: JSON.stringify(json) })),
  };
}
const row = async (id: string) => (await kit().db.query(
  'select code, changed_code, change_request, change_chip, change_tries, changed_at, cost_usd::float8 as cost from visitor_songs where id = $1', [id])).rows[0];
const visitorCost = async () => (await kit().db.query<{ n: number; usd: number }>(
  `select count(*)::int as n, coalesce(sum(cost_usd), 0)::float8 as usd from usage_events where audience = 'visitor' and user_id is null`)).rows[0];

test('one free change: the same cheap model, a visitor cost, and the changed track replaces the first one', async () => {
  const app = mk();
  const p = phone(app);
  const made = await (await p.post('/api/try', { request: 'slow tavern music' })).json();
  // the track comes with the change on offer
  expect(made.change).toEqual({ left: true });
  expect((await (await p.get('/api/try')).json()).change).toEqual({ left: true });
  const before = await visitorCost();
  const r = await p.post(`/api/try/${made.song.id}/change`, { chip: 'faster' });
  expect(r.status).toBe(200);
  const body = await r.json();
  expect(body.song).toEqual({ id: made.song.id, request: 'slow tavern music', code: FASTER });
  expect(body.change).toEqual({ left: false, chip: 'faster', text: 'Make it faster' });
  // the model: the visitors' cheap one, with the track's code and the request, never a paid tier
  const call = changeCalls()[0];
  expect(call.model).toBe(TRY_MODEL.model);
  expect(call.max_tokens).toBe(TRY_MODEL.maxTokens);
  expect(JSON.stringify(call.messages)).toContain('Make it faster');
  expect(JSON.stringify(call.messages)).toContain('setcpm(30)');
  // counted in the visitors' pool, with no account
  const after = await visitorCost();
  expect(after.n).toBeGreaterThan(before.n);
  expect(after.usd).toBeGreaterThan(before.usd);
  const saved = await row(made.song.id);
  expect(saved).toMatchObject({ code: SONG, changed_code: FASTER, change_request: 'Make it faster', change_chip: 'faster', change_tries: 1 });
  expect(saved.changed_at).toBeInstanceOf(Date);
  expect(saved.cost).toBeCloseTo(after.usd, 6);
  // a reload gets the changed track, and the change is used
  const again = await (await p.get('/api/try')).json();
  expect(again.song.code).toBe(FASTER);
  expect(again.change).toEqual({ left: false, chip: 'faster', text: 'Make it faster' });
  // the track's own address (what Keep and a shared link open) is the changed version
  expect((await (await p.get(`/api/try/${made.song.id}`)).json()).code).toBe(FASTER);
});

test('typed words work as a change; a body with both, neither, or unknown fields is refused with no model call', async () => {
  const app = mk();
  const p = phone(app);
  const { song } = await (await p.post('/api/try', { request: 'lofi for study' })).json();
  const n = calls();
  for (const bad of [{}, { chip: 'louder' }, { change: 'x' }, { change: 'a'.repeat(201) }, { chip: 'faster', change: 'and darker' }, { chip: 'faster', model: 'claude-opus' }]) {
    expect((await p.post(`/api/try/${song.id}/change`, bad)).status).toBe(400);
  }
  expect(calls()).toBe(n);
  const body = await (await p.post(`/api/try/${song.id}/change`, { change: '  a bit quicker please ' })).json();
  expect(body.change).toEqual({ left: false, chip: null, text: 'a bit quicker please' });
  expect(body.song.code).toBe(FASTER);
});

test('one change per track: a second ask (another tab, a reload, a script) gets the changed track back and calls no model', async () => {
  const app = mk();
  const p = phone(app);
  const { song } = await (await p.post('/api/try', { request: 'lofi' })).json();
  expect((await (await p.post(`/api/try/${song.id}/change`, { chip: 'faster' })).json()).song.code).toBe(FASTER);
  const n = calls();
  const cost = await visitorCost();
  for (const body of [{ chip: 'darker' }, { change: 'add a choir' }, { chip: 'faster' }]) {
    const r = await p.post(`/api/try/${song.id}/change`, body);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ song: { id: song.id, request: 'lofi', code: FASTER }, change: { left: false, chip: 'faster', text: 'Make it faster' }, used: true });
  }
  expect(calls()).toBe(n);
  expect(await visitorCost()).toEqual(cost);
  expect((await row(song.id)).change_tries).toBe(1);
});

test('two tabs at the same moment: one change is made, the other waits its turn and is told so', async () => {
  const slow: ScriptedTurn[] = [{ ...change[0], delayMs: 300 }, change[1]];
  const app = mk(slow);
  const p = phone(app);
  const { song } = await (await p.post('/api/try', { request: 'lofi' })).json();
  const [a, b] = await Promise.all([p.post(`/api/try/${song.id}/change`, { chip: 'faster' }), p.post(`/api/try/${song.id}/change`, { chip: 'darker' })]);
  expect([a.status, b.status].sort()).toEqual([200, 409]);
  // one change's model turn only (each turn has a client of its own)
  expect(changers.filter((c) => c.calls.length > 0)).toHaveLength(1);
  expect((await row(song.id)).change_tries).toBe(1);
});

test('only the phone that made the track can change it: another phone with the id, or no cookie, gets 404 and no model call', async () => {
  const app = mk();
  const maker = phone(app);
  const { song } = await (await maker.post('/api/try', { request: 'lofi' })).json();
  const n = calls();
  expect((await phone(app).post(`/api/try/${song.id}/change`, { chip: 'faster' })).status).toBe(404);
  expect((await phone(app).post('/api/try/nope00000000/change', { chip: 'faster' })).status).toBe(404);
  // the fixed test track of our own checks has no row: nothing to change
  expect((await maker.post('/api/try/testtrack000/change', { chip: 'faster' })).status).toBe(404);
  expect(calls()).toBe(n);
  expect((await row(song.id)).change_tries).toBe(0);
  // the Origin rule of every POST applies (a script on another site cannot ask)
  const noOrigin = await app.request(`/api/try/${song.id}/change`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chip: 'faster' }) });
  expect(noOrigin.status).toBe(403);
});

test('a kept track is the account\'s: its free change is over', async () => {
  const app = mk();
  const p = phone(app);
  const { song } = await (await p.post('/api/try', { request: 'lofi' })).json();
  const { cookie } = await signIn(app, { email: 'keeper@example.com' });
  const made = await app.request('/api/projects', { method: 'POST', headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'copy', code: song.code }) });
  const projectId = (await made.json()).id;
  expect((await app.request(`/api/try/${song.id}/kept`, { method: 'POST', headers: { cookie: `${cookie}; ${p.cookies()}`, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ projectId }) })).status).toBe(200);
  const n = calls();
  expect((await p.post(`/api/try/${song.id}/change`, { chip: 'faster' })).status).toBe(409);
  expect(calls()).toBe(n);
  expect((await (await p.get('/api/try')).json()).change).toEqual({ left: false });
});

test('inside the visitors\' daily budget: with the budget spent the change is refused with no model call, and stays on offer', async () => {
  const app = mk();
  const p = phone(app);
  const { song } = await (await p.post('/api/try', { request: 'lofi' })).json();
  await setDailyBudget(kit().db, 'visitor', 0, 'test');
  const n = calls();
  expect(await (await p.post(`/api/try/${song.id}/change`, { chip: 'faster' })).json()).toEqual({ fallback: true, left: true });
  expect(calls()).toBe(n);
  expect((await row(song.id)).change_tries).toBe(0);
  // the next day's budget: the same change works
  await setDailyBudget(kit().db, 'visitor', 1, 'test');
  expect((await (await p.post(`/api/try/${song.id}/change`, { chip: 'faster' })).json()).song.code).toBe(FASTER);
});

test('a change holds what its turn can cost at most, and that is a few cents', () => {
  expect(changeHoldUsd(0)).toBeGreaterThan(0);
  expect(changeHoldUsd(8000)).toBeGreaterThan(changeHoldUsd(0));
  expect(changeHoldUsd(24_000)).toBeLessThan(0.06);
});

test(`a change that fails can be asked once more, never more: ${CHANGE_TRIES} model turns per track at most`, async () => {
  const app = mk([{ fail: 'error' }]);
  const p = phone(app);
  const { song } = await (await p.post('/api/try', { request: 'lofi' })).json();
  expect(await (await p.post(`/api/try/${song.id}/change`, { chip: 'faster' })).json()).toEqual({ fallback: true, left: true });
  expect(await (await p.post(`/api/try/${song.id}/change`, { chip: 'faster' })).json()).toEqual({ fallback: true, left: false });
  const n = calls();
  // from here no request reaches the model, whatever it asks
  for (let i = 0; i < 5; i++) expect(await (await p.post(`/api/try/${song.id}/change`, { change: `try number ${i}` })).json()).toEqual({ fallback: true, left: false });
  expect(calls()).toBe(n);
  const saved = await row(song.id);
  expect(saved).toMatchObject({ changed_code: null, change_tries: CHANGE_TRIES });
  expect((await (await p.get('/api/try')).json()).change).toEqual({ left: false });
  // the first track still plays
  expect((await (await p.get('/api/try')).json()).song.code).toBe(SONG);
});

test('a change whose code does not play, or that changes nothing, is not kept: the first track stays', async () => {
  const broken: ScriptedTurn[] = [
    { tools: [{ name: 'propose_edit', input: { find: 'setcpm(30)', replace: 'setcpm(40))', reason: 'broken' } }] },
    { text: 'Done.' }, { text: 'Done.' }, { text: 'Done.' },
  ];
  const p = phone(mk(broken));
  const { song } = await (await p.post('/api/try', { request: 'lofi' })).json();
  expect((await (await p.post(`/api/try/${song.id}/change`, { chip: 'faster' })).json()).fallback).toBe(true);
  expect((await row(song.id)).changed_code).toBeNull();
  const p2 = phone(mk([{ text: 'It is fast already.' }]));
  const second = (await (await p2.post('/api/try', { request: 'lofi two' })).json()).song;
  expect((await (await p2.post(`/api/try/${second.id}/change`, { chip: 'faster' })).json()).fallback).toBe(true);
  expect((await row(second.id)).changed_code).toBeNull();
});

test(`at most ${CHANGE_PER_IP} changes a day from one IP, counted apart from the tracks`, async () => {
  const db = kit().db;
  const app = mk();
  const first = phone(app);
  const { song } = await (await first.post('/api/try', { request: 'lofi' })).json();
  // the address already used its changes today
  const dayStart = new Date(Math.floor(Date.now() / 864e5) * 864e5);
  const keys = (await db.query<{ key: string }>(`select key from rate_limits where key like 'tryIp:%'`)).rows;
  expect(keys).toHaveLength(1);
  await db.query('insert into rate_limits (key, window_start, count) values ($1, $2, $3)', [keys[0].key.replace('tryIp:', 'tryChangeIp:'), dayStart, CHANGE_PER_IP]);
  const n = calls();
  expect(await (await first.post(`/api/try/${song.id}/change`, { chip: 'faster' })).json()).toEqual({ fallback: true, left: true });
  expect(calls()).toBe(n);
  // a refused change used none of the track's tries, and none of the IP's tracks
  expect((await row(song.id)).change_tries).toBe(0);
  expect((await db.query<{ count: number }>(`select count from rate_limits where key like 'tryIp:%'`)).rows[0].count).toBe(1);
});

test('the change is rate limited like the track request, per IP', async () => {
  const app = mk(change, { rateRules: { songPage: { limit: 2, windowSec: 600 } } });
  const p = phone(app);
  const { song } = await (await p.post('/api/try', { request: 'lofi' })).json();   // 1
  expect((await p.post(`/api/try/${song.id}/change`, { chip: 'faster' })).status).toBe(200);   // 2
  const over = await p.post(`/api/try/${song.id}/change`, { chip: 'faster' });
  expect(over.status).toBe(429);
});

test('the precheck allows the changed track and the first one (a tab that still plays it); keeping takes the changed one', async () => {
  const app = mk();
  const p = phone(app);
  const { song } = await (await p.post('/api/try', { request: 'lofi' })).json();
  await p.post(`/api/try/${song.id}/change`, { chip: 'faster' });
  expect((await p.post(`/api/try/${song.id}/precheck`, { code: FASTER })).status).not.toBe(400);
  expect((await p.post(`/api/try/${song.id}/precheck`, { code: SONG })).status).not.toBe(400);
  expect((await p.post(`/api/try/${song.id}/precheck`, { code: 'other()' })).status).toBe(400);
  // the editor copies what GET /api/try/:id gives (the changed track) and marks it kept
  const { cookie } = await signIn(app, { email: 'keeper@example.com' });
  const kept = await (await app.request(`/api/try/${song.id}`)).json();
  expect(kept.code).toBe(FASTER);
  const made = await app.request('/api/projects', { method: 'POST', headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'copy', code: kept.code }) });
  const r = await app.request(`/api/try/${song.id}/kept`, { method: 'POST', headers: { cookie: `${cookie}; ${p.cookies()}`, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ projectId: (await made.json()).id }) });
  expect(r.status).toBe(200);
  expect((await (await p.get('/api/try')).json()).kept).toBe(true);
});

test('a track kept while its change is being made stays as the account took it: the late change is dropped', async () => {
  // the model's answer waits until the keep below is done, however long signing in and copying take on the machine
  const keptDone = gate();
  const slow: ScriptedTurn[] = [{ ...change[0], before: keptDone.wait }, change[1]];
  const app = mk(slow);
  const p = phone(app);
  const { song } = await (await p.post('/api/try', { request: 'lofi' })).json();
  const changing = p.post(`/api/try/${song.id}/change`, { chip: 'faster' });
  await until(() => changeCalls().length > 0);
  // the model is at work; the person signs up and the editor copies the track as it is now (the first version)
  expect((await row(song.id)).change_tries).toBe(1);
  const { cookie } = await signIn(app, { email: 'early-keeper@example.com' });
  const now = await (await app.request(`/api/try/${song.id}`)).json();
  expect(now.code).toBe(SONG);
  const made = await app.request('/api/projects', { method: 'POST', headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'copy', code: now.code }) });
  const kept = await app.request(`/api/try/${song.id}/kept`, { method: 'POST', headers: { cookie: `${cookie}; ${p.cookies()}`, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ projectId: (await made.json()).id }) });
  expect(await kept.json()).toEqual({ ok: true, kept: true });
  keptDone.open();
  // the change ends after that: nothing is written, and the page is told there is no change (and none left)
  const done = await (await changing).json();
  expect(done).toEqual({ fallback: true, left: false });
  const after = await row(song.id);
  expect(after.changed_code).toBeNull();
  expect(after.changed_at).toBeNull();
  expect((await (await app.request(`/api/try/${song.id}`)).json()).code).toBe(SONG);
});

test('the change route is open to signed-out visitors, like the track request; nothing else under it is', () => {
  expect(isPublicTryApi('POST', '/api/try/abc123def456/change')).toBe(true);
  expect(isPublicTryApi('GET', '/api/try/abc123def456/change')).toBe(false);
  expect(isPublicTryApi('POST', '/api/try/abc123def456/kept')).toBe(false);
});
