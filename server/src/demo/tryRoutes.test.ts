// A song before signing up: one per phone, made under the visitors' daily budget, never a "limit" page
// (the page falls back to the examples and the sign-up), opening the page holds no budget (a burst of visits all
// get the box), the AI's failure isn't counted against the visitor, and every cost is a `visitor` row.
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { fakeClient, until, type ScriptedTurn } from '../ai/fake';
import { setDailyBudget } from '../billing/budgets';
import { useKit } from '../testkit';
import { createApp } from '../http/routes';
import { main } from '../cli';
import { costUsd } from '../ai/usage';
import { FIRST_HOLD_USD, FIRST_MODEL, HOLD_USD, purgeVisitorSongs, TRY_MODEL, TRY_PER_IP, TRY_REQUEST_CHARS, VISITOR_SONG_DAYS } from './tryRoutes';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });

const SONG = 's("bd*4, [~ hh]*4").note("c3 eb3 g3")';
const write: ScriptedTurn[] = [
  { tools: [{ name: 'propose_edit', input: { from: 0, to: 0, replace: SONG, reason: 'a song' } }], usage: { input_tokens: 2000, output_tokens: 300 } },
  { text: 'Here is your song.' },
];
let clients: ReturnType<typeof fakeClient>[] = [];
/** Model calls made so far (every fake client the app built). */
const calls = () => clients.reduce((n, c) => n + c.calls.length, 0);
const mk = (script: ScriptedTurn[] = write) => {
  clients = [];
  return createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null }, { client: () => { const c = fakeClient(script); clients.push(c); return c; } }));
};
type App = ReturnType<typeof mk>;

/** A phone: keeps its cookies between requests. */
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
    post: async (url: string, json: unknown) => keep(await app.request(url, { method: 'POST', headers: { cookie: jar, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(json) })),
  };
}
/** Makes a project with `code` in the signed-in account (as the editor's /open?try=<id> does); its id. */
const copyInto = async (app: App, cookie: string, code: string) => {
  const r = await app.request('/api/projects', { method: 'POST', headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ name: `copy ${Math.random().toString(36).slice(2, 8)}`, code }) });
  expect(r.status).toBe(200);
  return (await r.json()).id as string;
};
const visitorRows = async () => (await kit().db.query(`select cost_usd::float8 as cost, visitor_id, user_id, audience from usage_events where audience = 'visitor'`)).rows;

test('the box comes with where the sounds are, so the page can load the song engine before the song is made', async () => {
  const app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, packsUrl: 'https://packs.example/packs/' }, { client: () => fakeClient(write) }));
  expect(await (await phone(app).get('/api/try')).json()).toEqual({ available: true, packsUrl: 'https://packs.example/packs/' });
});

test('a phone gets the box, makes one song (a visitor cost), and gets the same song back after', async () => {
  const app = mk();
  const p = phone(app);
  expect(await (await p.get('/api/try')).json()).toEqual({ available: true });
  const made = await (await p.post('/api/try', { request: 'a happy song about my cat' })).json();
  expect(made.song).toMatchObject({ request: 'a happy song about my cat', code: SONG });
  expect(made.song.id).toMatch(/^[a-z0-9]{12}$/);
  const rows = await visitorRows();
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.every((r) => r.user_id === null && r.visitor_id && r.cost > 0)).toBe(true);
  // the phone gets its song back; asking again makes nothing new
  expect(await (await p.get('/api/try')).json()).toMatchObject({ available: false, song: made.song });
  const before = calls();
  expect((await (await p.post('/api/try', { request: 'another one' })).json()).song.id).toBe(made.song.id);
  expect(calls()).toBe(before);
  expect(await (await p.get(`/api/try/${made.song.id}`)).json()).toMatchObject(made.song);
  const steps = (await kit().db.query(`select source, visits from source_visits where source like 'try-%'`)).rows;
  expect(steps).toEqual([{ source: 'try-made', visits: 1 }]);
});

test('budget spent: no box, and a phone without one falls back to the sign-up without calling the AI', async () => {
  await setDailyBudget(kit().db, 'visitor', 0, 'test');
  const app = mk();
  const p = phone(app);
  expect(await (await p.get('/api/try')).json()).toEqual({ available: false });
  expect(await (await p.post('/api/try', { request: 'a song please' })).json()).toEqual({ fallback: true });
  expect(calls()).toBe(0);
});

test('a burst of visitors from a video: every phone that opens the page gets the box, and can make its song', async () => {
  // each page load held $0.06 of the $1 for 10 minutes, so 17 loads in 10 minutes (TikTok preloads included) took the
  // box away from everyone after them, while real songs cost about $0.001
  await setDailyBudget(kit().db, 'visitor', 1, 'test');
  const app = mk();
  const phones = Array.from({ length: 40 }, () => phone(app));
  for (const p of phones) expect(await (await p.get('/api/try')).json()).toEqual({ available: true });
  expect((await (await phones[39].post('/api/try', { request: 'calm piano' })).json()).song.code).toBe(SONG);
});

test('the budget runs out between the box and the tap: the song falls back to the sign-up, no AI call', async () => {
  const app = mk();
  const p = phone(app);
  expect((await (await p.get('/api/try')).json()).available).toBe(true);
  await setDailyBudget(kit().db, 'visitor', 0, 'test');
  expect((await (await phone(app).get('/api/try')).json()).available).toBe(false);
  expect(await (await p.post('/api/try', { request: 'calm piano' })).json()).toEqual({ fallback: true });
  expect(calls()).toBe(0);
});

test('the AI failing is not counted against the visitor: fallback now, a new try later', async () => {
  const p1 = phone(mk([{ fail: 'error' }]));
  expect(await (await p1.post('/api/try', { request: 'a sad song' })).json()).toEqual({ fallback: true });
  expect((await kit().db.query('select count(*)::int as n from visitor_songs')).rows[0].n).toBe(0);
});

test(`at most ${TRY_PER_IP} songs a day from one IP; bad requests are refused plainly`, async () => {
  const app = mk();
  for (let i = 0; i < TRY_PER_IP; i++) expect((await (await phone(app).post('/api/try', { request: `song number ${i}` })).json()).song).toBeTruthy();
  const late = phone(app);
  expect((await (await late.get('/api/try')).json()).available).toBe(false);
  expect(await (await late.post('/api/try', { request: 'one more' })).json()).toEqual({ fallback: true });
  const bad = await late.post('/api/try', { request: 'x' });
  expect(bad.status).toBe(400);
});

test('the precheck is for that song only; steps are counted; Keep marks a later sign-up as from it', async () => {
  const app = mk();
  const p = phone(app);
  const { song } = await (await p.post('/api/try', { request: 'disco' })).json();
  expect((await p.post(`/api/try/${song.id}/precheck`, { code: 'other()' })).status).toBe(400);
  expect((await p.post('/api/try/nope00000000/precheck', { code: SONG })).status).toBe(404);
  for (const step of ['seen', 'box', 'keep']) expect((await p.post('/api/try/event', { step })).status).toBe(200);
  expect((await p.post('/api/try/event', { step: 'other' })).status).toBe(400);
  const keep = await app.request('/api/try/event', { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ step: 'keep' }) });
  expect(keep.headers.get('set-cookie')).toMatch(/sh_src=try|source=try|=try;/);
});

test('the box\'s measurement steps are counted per day: refused, first focus, first letter typed', async () => {
  const p = phone(mk());
  for (const step of ['refused', 'focus', 'typed', 'typed']) expect((await p.post('/api/try/event', { step })).status).toBe(200);
  const rows = (await kit().db.query(`select source, visits from source_visits where source like 'try-%' order by source`)).rows;
  expect(rows).toEqual([{ source: 'try-focus', visits: 1 }, { source: 'try-refused', visits: 1 }, { source: 'try-typed', visits: 2 }]);
});

test('the guides\' live editor: opened, and its code made into a track, are counted', async () => {
  const p = phone(mk());
  for (const step of ['guide-edit', 'guide-carry']) expect((await p.post('/api/try/event', { step })).status).toBe(200);
  const rows = (await kit().db.query(`select source from source_visits where source like 'try-%' order by source`)).rows;
  expect(rows.map((r: { source: string }) => r.source)).toEqual(['try-guide-carry', 'try-guide-edit']);
});

test('the steps that tell people from page loads are counted: a hand, the box in view, a first sound, a hand on a screen taken for a machine', async () => {
  const p = phone(mk());
  for (const step of ['person', 'view', 'sound', 'odd']) expect((await p.post('/api/try/event', { step })).status).toBe(200);
  const rows = (await kit().db.query(`select source from source_visits where source like 'try-%' order by source`)).rows;
  expect(rows.map((r: { source: string }) => r.source)).toEqual(['try-odd', 'try-person', 'try-sound', 'try-view']);
});

test('our own checks (ShawarmaMonitor in the user agent) are answered but not counted', async () => {
  const app = mk();
  const post = (path: string, ua: string) => app.request(path, { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/json', 'user-agent': ua }, body: JSON.stringify({ step: 'seen' }) });
  const MONITOR = 'Mozilla/5.0 (iPhone) Mobile/15E148 musical_ly_36.5.0 ShawarmaMonitor/1 (uptime-check)';
  expect((await post('/api/try/event', MONITOR)).status).toBe(200);
  expect((await app.request('/go/tiktok', { headers: { 'user-agent': MONITOR } })).headers.get('location')).toBe('/?from=tiktok');
  expect((await kit().db.query('select source from source_visits')).rows).toEqual([]);
  expect((await post('/api/try/event', 'Mozilla/5.0 (Linux; Android 10) thirdLandingPageFeInfra Chrome/120.0 Mobile')).status).toBe(200);
  expect((await post('/api/try/event', 'Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/120.0.0.0 Safari/537.36')).status).toBe(200);
  expect((await post('/api/try/event', 'Mozilla/5.0 (iPhone) Mobile/15E148 musical_ly_36.5.0')).status).toBe(200);
  expect((await kit().db.query('select source, visits from source_visits')).rows).toEqual([{ source: 'try-seen', visits: 1 }]);
});

test('a marked check gets the fixed test track: no model call, no row, nothing counted; the page can still play it', async () => {
  const app = mk();
  const MONITOR = 'Mozilla/5.0 (iPhone) Mobile/15E148 musical_ly_36.5.0 ShawarmaMonitor/1 (uptime-check)';
  const send = (path: string, body: unknown, ua = MONITOR) => app.request(path, { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/json', 'user-agent': ua }, body: JSON.stringify(body) });
  const r = await send('/api/try', { request: 'calm piano' });
  expect(r.status).toBe(200);
  const { song } = await r.json();
  expect(song.request).toBe('calm piano');
  expect(song.code.length).toBeGreaterThan(0);
  expect(calls()).toBe(0);
  expect((await kit().db.query('select id from visitor_songs')).rows).toEqual([]);
  expect((await kit().db.query('select source from source_visits')).rows).toEqual([]);
  expect((await kit().db.query(`select id from usage_events where audience = 'visitor'`)).rows).toEqual([]);
  // what the page does next with it: load it by id, the pre-flight check, the way the iPhone plays it
  const got = await app.request(`/api/try/${song.id}`, { headers: { 'user-agent': MONITOR } });
  expect(got.status).toBe(200);
  expect((await got.json()).code).toBe(song.code);
  expect((await send(`/api/try/${song.id}/precheck`, { code: song.code })).status).toBe(200);
  expect((await send(`/api/try/${song.id}/precheck`, { code: 'other' })).status).toBe(400);
  // a person's request still goes to the model and makes a row
  const person = await (await send('/api/try', { request: 'calm piano' }, 'Mozilla/5.0 (iPhone) Mobile/15E148')).json();
  expect(person.song.id).not.toBe(song.id);
  expect(calls()).toBeGreaterThan(0);
  expect((await kit().db.query('select id from visitor_songs')).rows).toHaveLength(1);
});

test('GET /api/try says whether the phone\'s track was kept, and never by whom', async () => {
  const app = mk();
  const p = phone(app);
  const { song } = await (await p.post('/api/try', { request: 'lofi' })).json();
  const before = await (await p.get('/api/try')).json();
  expect(before.song.id).toBe(song.id);
  expect(before.kept).toBe(false);
  const { cookie } = await signIn(app, { email: 'first@example.com' });
  const projectId = await copyInto(app, cookie, song.code);
  // the same browser signed up: its request carries the session and the phone's own cookie
  await app.request(`/api/try/${song.id}/kept`, { method: 'POST', headers: { cookie: `${cookie}; ${p.cookies()}`, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ projectId }) });
  const after = await (await p.get('/api/try')).json();
  expect(after.kept).toBe(true);
  expect(JSON.stringify(after)).not.toContain('first@example.com');
  expect(after.kept_by).toBeUndefined();
});

test('signed in: the editor marks the song kept', async () => {
  const app = mk();
  const p = phone(app);
  const { song } = await (await p.post('/api/try', { request: 'lofi' })).json();
  const { cookie } = await signIn(app, { email: 'keeper@example.com' });
  const projectId = await copyInto(app, cookie, song.code);
  const r = await app.request(`/api/try/${song.id}/kept`, { method: 'POST', headers: { cookie: `${cookie}; ${p.cookies()}`, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ projectId }) });
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ ok: true, kept: true });
  expect((await kit().db.query('select kept_by is not null as kept, kept_project from visitor_songs where id = $1', [song.id])).rows[0]).toEqual({ kept: true, kept_project: projectId });
});

test('only the account that holds the copy can mark a visitor track kept', async () => {
  const app = mk();
  const maker = phone(app);
  const { song } = await (await maker.post('/api/try', { request: 'lofi' })).json();
  const kept = async (cookie: string, body: object) =>
    app.request(`/api/try/${song.id}/kept`, { method: 'POST', headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const stranger = (await signIn(app, { email: 'stranger@example.com' })).cookie;
  // no project, a project that is not the copy, another account's project: all refused, and the track stays free
  expect((await kept(stranger, {})).status).toBe(404);
  expect((await kept(stranger, { projectId: await copyInto(app, stranger, 'note("c")') })).status).toBe(404);
  const owner = (await signIn(app, { email: 'maker@example.com' })).cookie;
  const ownersCopy = await copyInto(app, owner, song.code);
  expect((await kept(stranger, { projectId: ownersCopy })).status).toBe(404);
  expect((await maker.get('/api/try').then((r) => r.json())).kept).toBe(false);
  // the account that made the copy marks it (the maker's own browser: session and visitor cookie together)
  expect((await kept(`${owner}; ${maker.cookies()}`, { projectId: ownersCopy })).status).toBe(200);
  expect((await maker.get('/api/try').then((r) => r.json())).kept).toBe(true);
});

// A friend who opened it, signed in, got a copy AND marked the track kept: the maker lost the free change (409
// "kept") and the track no longer came along into the maker's own first account.
test('a signed-in stranger who opens the shared address gets a copy, and the track stays the maker\'s', async () => {
  const app = mk();
  const maker = phone(app);
  const { song } = await (await maker.post('/api/try', { request: 'lofi' })).json();
  const kept = async (cookie: string, projectId: string) =>
    app.request(`/api/try/${song.id}/kept`, { method: 'POST', headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ projectId }) });
  const state = async () => (await kit().db.query('select kept_by is not null as kept, kept_project from visitor_songs where id = $1', [song.id])).rows[0];
  // the friend: an account, no visitor cookie of the maker; the editor made their copy and tells the server
  const friend = (await signIn(app, { email: 'friend@example.com' })).cookie;
  const friendsCopy = await copyInto(app, friend, song.code);
  const r = await kept(friend, friendsCopy);
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ ok: true, kept: false });
  expect(await state()).toEqual({ kept: false, kept_project: null });
  // a friend with a visitor cookie of their own (they made a track too) changes nothing either
  const other = phone(app);
  await other.post('/api/try', { request: 'house' });
  expect(await (await kept(`${friend}; ${other.cookies()}`, friendsCopy)).json()).toEqual({ ok: true, kept: false });
  // a forged cookie: not signed by the server
  expect(await (await kept(`${friend}; sh_visitor=${maker.cookies().split('=')[1].split('.')[0]}.forged`, friendsCopy)).json()).toEqual({ ok: true, kept: false });
  expect(await state()).toEqual({ kept: false, kept_project: null });
  // the maker still has the track: not kept, its free change on offer, and the friend's account has no project of it to open
  const mine = await (await maker.get('/api/try')).json();
  expect(mine.kept).toBe(false);
  expect(mine.change).toEqual({ left: true });
  expect(await (await app.request(`/api/try/${song.id}/kept`, { headers: { cookie: friend } })).json()).toEqual({ projectId: null });
  // and the maker's own sign-up keeps it
  const own = (await signIn(app, { email: 'maker2@example.com' })).cookie;
  const ownCopy = await copyInto(app, own, song.code);
  expect(await (await kept(`${own}; ${maker.cookies()}`, ownCopy)).json()).toEqual({ ok: true, kept: true });
  expect(await state()).toEqual({ kept: true, kept_project: ownCopy });
});

test('"Send to my laptop": the account the maker sent the track to keeps it from another browser, once the link was opened', async () => {
  const app = mk();
  const maker = phone(app);
  const { song } = await (await maker.post('/api/try', { request: 'lofi' })).json();
  const laptop = (await signIn(app, { email: 'Laptop.Person@example.com' })).cookie;
  const copy = await copyInto(app, laptop, song.code);
  const kept = async () => (await app.request(`/api/try/${song.id}/kept`, { method: 'POST', headers: { cookie: laptop, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ projectId: copy }) })).json();
  const link = (used: string | null, email: string, token: string) => kit().db.query(
    `insert into laptop_links (token_hash, email, email_hash, try_id, title, created_at, expires_at, used_at) values ($1, $2, 'h', $3, 'lofi', now(), now() + interval '7 days', $4)`, [token, email, song.id, used]);
  // a link sent to someone else's address, and one to this address that was never opened: not theirs yet
  await link(new Date().toISOString(), 'someone.else@example.com', 't1');
  await link(null, 'laptop.person@example.com', 't2');
  expect(await kept()).toEqual({ ok: true, kept: false });
  // opened: it is the maker's own track, on the laptop
  await kit().db.query(`update laptop_links set used_at = now() where token_hash = 't2'`);
  expect(await kept()).toEqual({ ok: true, kept: true });
  expect((await maker.get('/api/try').then((r) => r.json())).kept).toBe(true);
});

test('a visitor track holds what one visitor turn can cost at most, so a few tracks in progress leave the box to others', () => {
  // the dearest turn: every round writes all its output tokens, and reads a request that grows by that much each round
  const base = TRY_REQUEST_CHARS;   // system prompt, tools and the request, in characters
  let worst = 0;
  for (let r = 0; r < TRY_MODEL.maxRounds; r++) {
    worst += costUsd({ input_tokens: 0, output_tokens: TRY_MODEL.maxTokens, cache_creation_input_tokens: Math.ceil((base + r * TRY_MODEL.maxTokens * 4) / 4) }, TRY_MODEL.model);
  }
  expect(HOLD_USD).toBeGreaterThanOrEqual(worst);
  // and not much more: 16 tracks in progress no longer take the $1 day from everyone else
  expect(HOLD_USD).toBeLessThan(0.03);
  expect(17 * HOLD_USD).toBeLessThan(1);
});

test('the first track is made by its own, better model; when the day has no room for it, by the cheap one; never past the budget', async () => {
  const model = async (cap: number) => {
    await setDailyBudget(kit().db, 'visitor', cap, 'test');
    const app = mk();
    const r = await (await phone(app).post('/api/try', { request: 'calm piano' })).json();
    return r.fallback ? 'fallback' : clients.flatMap((c) => c.calls)[0];
  };
  const best: any = await model(5);
  expect(clients.flatMap((c) => c.calls).length).toBe(1);   // no goodbye round after a version that plays
  expect([best.model, best.output_config.effort, best.max_tokens]).toEqual([FIRST_MODEL.model, FIRST_MODEL.effort, FIRST_MODEL.maxTokens]);
  const spent = async () => (await visitorRows()).reduce((s, x) => s + x.cost, 0);
  // one cent short of the better model's most: today's model, and the box is still there
  const cap = Math.floor((await spent() + FIRST_HOLD_USD - 0.01) * 100) / 100;
  const cheap: any = await model(cap);
  expect([cheap.model, cheap.output_config.effort]).toEqual([TRY_MODEL.model, TRY_MODEL.effort]);
  expect(await spent()).toBeLessThan(cap);
  expect(await model(0)).toBe('fallback');
});

test('the holds are for the request as it really is: its system prompt, tools and words fit in what they count', async () => {
  const app = mk();
  await phone(app).post('/api/try', { request: 'x'.repeat(300) });
  const { system, tools, messages } = clients.flatMap((c) => c.calls)[0] as any;
  expect(JSON.stringify({ system, tools, messages }).length).toBeLessThan(TRY_REQUEST_CHARS);
  expect(FIRST_HOLD_USD).toBeLessThan(0.5);
});

test('one track at a time per phone: a second request while the first is made calls no model and makes no second track', async () => {
  // the first track's model answers only once the other request was answered, however long that takes on the machine
  let answered = 0;
  const slow: ScriptedTurn[] = [{ ...write[0], before: () => until(() => answered > 0) }, write[1]];
  const app = mk(slow);
  const p = phone(app);
  await p.get('/api/try');   // the phone's cookie
  const ask = () => p.post('/api/try', { request: 'calm piano' }).then((r) => { answered++; return r; });
  const [a, b] = await Promise.all([ask(), ask()]);
  const bodies = [await a.json(), await b.json()];
  expect(bodies.filter((x) => x.song).length).toBe(1);
  expect((await kit().db.query('select count(*)::int as n from visitor_songs')).rows[0].n).toBe(1);
  expect(clients.filter((x) => x.calls.length > 0)).toHaveLength(1);
});

test('code that does not play is never kept as the visitor track: the page falls back to the sign-up', async () => {
  const broken = 's("bd sd"))';
  const app = mk([
    { tools: [{ name: 'propose_edit', input: { from: 0, to: 0, replace: broken, reason: 'a track' } }] },
    { text: 'Here it is.' },
  ]);
  expect(await (await phone(app).post('/api/try', { request: 'a broken one' })).json()).toEqual({ fallback: true });
  expect((await kit().db.query('select count(*)::int as n from visitor_songs')).rows[0].n).toBe(0);
});

test(`songs made before signing up are deleted after ${VISITOR_SONG_DAYS} days`, async () => {
  const db = kit().db;
  await db.query(`insert into visitor_songs (id, visitor_id, request, code, created_at) values
    ('old000000000', 'v1', 'old', 'x', now() - interval '91 days'), ('new000000000', 'v2', 'new', 'x', now() - interval '89 days')`);
  expect(await purgeVisitorSongs(db)).toBe(1);
  expect((await db.query('select id from visitor_songs')).rows).toEqual([{ id: 'new000000000' }]);
});

// ---- "The feel" ----------------------------------------------------------------------

const FEEL = { tempo: '100 to 110 BPM, steady', groove: 'a kick on every beat, light shakers', key: 'minor, a little dark', sounds: 'warm bass, bright plucks, soft pads', mood: 'calm, but it moves' };
const writeWithFeel: ScriptedTurn[] = [
  { tools: [
    { name: 'propose_edit', input: { from: 0, to: 0, replace: SONG, reason: 'a song' } },
    { name: 'describe_feel', input: { ...FEEL, groove: 'a kick on every beat, light shakers, like the Copper Owls' } },
  ], usage: { input_tokens: 2000, output_tokens: 300 } },
  { text: 'Here is your track.' },
];

test('the feel: a request that names a band gets the five lines with its track, with no name, in the one reply', async () => {
  const app = mk(writeWithFeel);
  const p = phone(app);
  const made = await (await p.post('/api/try', { request: 'something like the Copper Owls, for a night drive' })).json();
  expect(made.song.code).toBe(SONG);
  expect(made.feel).toEqual(FEEL);
  expect(JSON.stringify(made.feel)).not.toMatch(/copper|owls/i);
  // one reply: as many calls to the model as the same track with no feel
  const withCard = calls();
  // the card is there again after a reload
  expect((await (await p.get('/api/try')).json()).feel).toEqual(FEEL);
  expect((await (await p.post('/api/try', { request: 'another one' })).json()).feel).toEqual(FEEL);
  await phone(mk()).post('/api/try', { request: 'a happy track about my cat' });
  expect(withCard).toBe(calls());
});

test('the feel: a track whose request names nobody has none, on the way in and on the way out', async () => {
  const app = mk();
  const p = phone(app);
  const made = await (await p.post('/api/try', { request: 'a happy track about my cat' })).json();
  expect('feel' in made).toBe(false);
  expect('feel' in (await (await p.get('/api/try')).json())).toBe(false);
  expect((await kit().db.query('select feel from visitor_songs')).rows).toEqual([{ feel: null }]);
});

test('the feel costs what the track costs: the same usage with the card and without', async () => {
  const cost = async (script: ScriptedTurn[], request: string) => {
    await kit().db.query('truncate visitor_songs, usage_events cascade');
    await phone(mk(script)).post('/api/try', { request });
    return (await visitorRows()).reduce((n, r) => n + r.cost, 0);
  };
  const withCard = await cost(writeWithFeel, 'something like the Copper Owls');
  const without = await cost(write, 'a happy track about my cat');
  expect(withCard).toBeGreaterThan(0);
  expect(withCard).toBeCloseTo(without, 10);
});
