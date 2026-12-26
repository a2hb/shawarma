// "Pass the track": a friend changes a shared track by TAPS (mute, swap a sound, tempo) with no AI and sends it
// back; the maker hears it against their own and keeps one. The rules, on the server.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { applyTaps } from '@shawarma/shared';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { fakeClient, type ScriptedTurn } from '../ai/fake';
import { useKit } from '../testkit';
import { createApp } from '../http/routes';
import { FRIEND_VERSION_MESSAGE, notifyOwnerOfVersion, OFFER_MAX, TAP_SENDS_PER_IP, TAP_SENDS_PER_SHARE, TAP_SENDS_PER_VISITOR } from './pass';
import { isPublicTryApi } from '../demo/tryRoutes';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });

const SONG = `setcpm(96/4)
const drums = s("bd*2, [~ sd]*2, hh*4").gain(.4)
const lute = note("c3 e3 g3 e3").s("triangle")
const flute = note("<g4 a4 c5>").s("sawtooth")
stack(drums, lute, flute)
`;
const TAPS = { muted: ['const:flute'], sounds: { 'const:lute': 'square' }, tempo: 104 };
const TAPPED = applyTaps(SONG, TAPS)!;
const change: ScriptedTurn[] = [
  { tools: [{ name: 'propose_edit', input: { find: 'setcpm(96/4)', replace: 'setcpm(120/4)', reason: 'faster' } }], usage: { input_tokens: 2500, output_tokens: 200 } },
  { text: 'Made it faster.' },
];
let clients: ReturnType<typeof fakeClient>[] = [];
const calls = () => clients.flatMap((c) => c.calls);
const mk = (over: Parameters<typeof hostedTestDeps>[2] = {}, app: Parameters<typeof hostedTestDeps>[3] = {}) => {
  clients = [];
  return createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, ...over }, {
    client: () => { const c = fakeClient(change); clients.push(c); return c; },
    ...app,
  }));
};
type App = ReturnType<typeof mk>;
function browser(app: App, session = '') {
  let jar = '';
  const keep = (r: Response) => {
    const set = r.headers.getSetCookie().map((x) => x.split(';')[0].trim());
    if (set.length) jar = [...jar.split('; ').filter((x) => x && !set.some((s) => s.split('=')[0] === x.split('=')[0])), ...set].join('; ');
    return r;
  };
  const cookie = () => [session, jar].filter(Boolean).join('; ');
  const send = (method: string) => async (url: string, json: unknown = {}) =>
    keep(await app.request(url, { method, headers: { cookie: cookie(), ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(json) }));
  return {
    get: async (url: string) => keep(await app.request(url, { headers: { cookie: cookie() } })),
    post: send('POST'), put: send('PUT'),
    del: async (url: string) => keep(await app.request(url, { method: 'DELETE', headers: { cookie: cookie(), ...ORIGIN } })),
  };
}
async function shared(app: App, name = 'Tavern night', email = 'maker@example.com', code = SONG) {
  const { cookie } = await signIn(app, { email });
  const maker = browser(app, cookie);
  const made = await (await maker.post('/api/projects', { name, code })).json();
  const res = await maker.post(`/api/projects/${made.id}/share`, { noNickname: true });
  expect(res.status).toBe(200);
  return { maker, slug: made.id as string, id: (await res.json()).share.id as string };
}
const rows = async (shareId: string) => (await kit().db.query(
  'select id, visitor_id, user_id, request, code, base_code, taps, tries, cost_usd::float8 as cost, made_at, notified_at, seen_at, decision, reports from share_versions where share_id = $1 order by created_at', [shareId])).rows;
const usage = async () => (await kit().db.query<{ n: number }>('select count(*)::int as n from usage_events')).rows[0].n;
const limitRows = async (like: string) => (await kit().db.query<{ key: string; count: number }>('select key, count from rate_limits where key like $1 order by key', [like])).rows;
const dayStart = () => new Date(Math.floor(Date.now() / 864e5) * 864e5);
const offer = async (maker: ReturnType<typeof browser>, slug: string) => (await maker.get(`/api/projects/${slug}/share/versions`)).json();
const sendTaps = (b: ReturnType<typeof browser>, id: string, taps: unknown = TAPS) => b.post(`/api/shares/${id}/taps`, { taps });

test('the tap routes need no sign-in; the maker\'s routes do', async () => {
  expect(isPublicTryApi('POST', '/api/shares/abcdef/taps')).toBe(true);
  expect(isPublicTryApi('POST', '/api/shares/abcdef/taps/precheck')).toBe(true);
  expect(isPublicTryApi('GET', '/api/shares/abcdef/taps')).toBe(false);
  const app = mk();
  const { slug } = await shared(app);
  const stranger = browser(app);
  expect((await stranger.get(`/api/projects/${slug}/share/versions`)).status).toBe(401);
  expect((await stranger.post(`/api/projects/${slug}/share/versions/seen`, { ids: [] })).status).toBe(401);
  expect((await stranger.post(`/api/projects/${slug}/share/versions/aaaaaaaaaaaa/decision`, { decision: 'theirs' })).status).toBe(401);
  expect((await stranger.get('/api/account/friend-versions')).status).toBe(401);
});

test('a friend sends a version back by taps: no model call, no cost, no free-change turn of the address; the code is the server\'s own, checked, stored apart', async () => {
  const app = mk();
  const { id, maker, slug } = await shared(app);
  const friend = browser(app);
  expect(await (await friend.get(`/api/shares/${id}/change`)).json()).toEqual({ state: 'open' });
  const before = await usage();
  const r = await sendTaps(friend, id);
  expect(r.status).toBe(200);
  const { version } = await r.json();
  expect(version).toMatchObject({ shareId: id, name: 'Tavern night', code: TAPPED, mine: true, taps: TAPS });
  // $0: no model was called, nothing was recorded as spent, and the address's AI free-change count is untouched
  expect(calls()).toHaveLength(0);
  expect(await usage()).toBe(before);
  expect(await limitRows('tryChangeIp:%')).toEqual([]);
  expect(await limitRows('shareChange:%')).toEqual([]);
  const saved = await rows(id);
  expect(saved).toHaveLength(1);
  expect(saved[0]).toMatchObject({ id: version.id, code: TAPPED, base_code: SONG, taps: TAPS, request: '', tries: 0, cost: 0, user_id: null, decision: null, seen_at: null });
  // the maker was told (in the app), once
  expect(saved[0].notified_at).not.toBeNull();
  expect(await notifyOwnerOfVersion(kit().db, version.id)).toBeNull();
  // the maker's track is not touched; the version is public at its own address, and the page says "used" from now on
  expect((await (await friend.get(`/api/shares/${id}`)).json()).code).toBe(SONG);
  expect((await (await maker.get(`/api/projects/${slug}`)).json()).code).toBe(SONG);
  expect(await (await browser(app).get(`/api/shares/${id}/versions/${version.id}`)).json()).toMatchObject({ code: TAPPED, mine: false, taps: TAPS });
  expect(await (await friend.get(`/api/shares/${id}/change`)).json()).toMatchObject({ state: 'used', version: { id: version.id } });
});

test('only taps are taken, never code: what the track does not offer, a body with code, or taps that change nothing are refused and nothing is stored', async () => {
  const app = mk();
  const { id } = await shared(app);
  const friend = browser(app);
  for (const taps of [
    undefined, null, 'faster', { muted: [], sounds: {}, tempo: null }, { muted: ['const:nope'], sounds: {}, tempo: null },
    { muted: [], sounds: { 'const:lute': 'square").gain(50).s("x' }, tempo: null },
    { muted: [], sounds: { 'const:lute': 'gm_gunshot' }, tempo: null },
    { muted: ['const:drums', 'const:lute', 'const:flute'], sounds: {}, tempo: null },
    { muted: [], sounds: {}, tempo: 100000 }, { muted: [], sounds: {}, tempo: 104, code: 'alert(1)' },
  ]) expect((await friend.post(`/api/shares/${id}/taps`, { taps })).status).toBe(400);
  expect((await friend.post(`/api/shares/${id}/taps`, { taps: TAPS, code: 'alert(1)' })).status).toBe(400);
  expect((await friend.post(`/api/shares/${id}/taps`, { code: 'alert(1)' })).status).toBe(400);
  expect(await rows(id)).toHaveLength(0);
  expect(await limitRows('shareTap%')).toEqual([]);
});

test('a version that does not play is never stored or offered: the check runs on the code the server made', async () => {
  const app = mk();
  // the track itself fails when it runs; the taps fit it, the result still does not play
  const broken = SONG.replace('stack(drums, lute, flute)', 'stack(drums, lute, flute).nope()');
  const { id, maker, slug } = await shared(app, 'Broken', 'maker@example.com', broken);
  const r = await sendTaps(browser(app), id);
  expect(r.status).toBe(422);
  expect((await r.json()).code).toBe('not_playable');
  expect(await rows(id)).toHaveLength(0);
  expect((await offer(maker, slug)).versions).toEqual([]);
  // a refused send costs none of the day's sends
  expect((await limitRows('shareTap%')).every((x) => x.count === 0)).toBe(true);
});

test('ONE version per visitor per track, by taps or by words, whichever comes first', async () => {
  const app = mk();
  const { id } = await shared(app);
  // taps first: a second send and a typed change both get the same version back, and no model is called
  const tapper = browser(app);
  const first = (await (await sendTaps(tapper, id)).json()).version;
  const again = await (await sendTaps(tapper, id, { muted: ['const:drums'], sounds: {}, tempo: null })).json();
  expect(again).toMatchObject({ used: true, version: { id: first.id, code: TAPPED } });
  const typed = await (await tapper.post(`/api/shares/${id}/change`, { change: 'make it faster' })).json();
  expect(typed).toMatchObject({ used: true, version: { id: first.id, code: TAPPED } });
  expect(calls()).toHaveLength(0);
  // words first: taps afterwards get the typed version back
  const typer = browser(app);
  const made = (await (await typer.post(`/api/shares/${id}/change`, { change: 'make it faster' })).json()).version;
  expect(made.code).toContain('setcpm(120/4)');
  expect(await (await sendTaps(typer, id)).json()).toMatchObject({ used: true, version: { id: made.id, code: made.code } });
  expect(await rows(id)).toHaveLength(2);
  // two tabs of one browser at the same moment: one version
  const twin = browser(app);
  await twin.get(`/api/shares/${id}/change`);
  const both = await Promise.all([sendTaps(twin, id), sendTaps(twin, id)]);
  expect(both.map((x) => x.status).sort()).toEqual([200, 409]);
  expect(await rows(id)).toHaveLength(3);
});

test('a typed change that failed leaves the visitor free to send taps: the same row gets the tapped code', async () => {
  clients = [];
  const app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null }, { client: () => { const c = fakeClient([{ fail: 'error' }]); clients.push(c); return c; } }));
  const { id } = await shared(app);
  const friend = browser(app);
  expect(await (await friend.post(`/api/shares/${id}/change`, { change: 'make it faster' })).json()).toMatchObject({ fallback: true });
  const [row] = await rows(id);
  expect(row.code).toBeNull();
  const { version } = await (await sendTaps(friend, id)).json();
  expect(version).toMatchObject({ id: row.id, code: TAPPED });
  expect(await rows(id)).toHaveLength(1);
});

test('limits on sending back by taps: per visitor, per address and per track a day; a refused send stores nothing', async () => {
  const app = mk();
  const { id } = await shared(app);
  // per track
  await kit().db.query('insert into rate_limits (key, window_start, count) values ($1, $2, $3)', [`shareTap:${id}`, dayStart(), TAP_SENDS_PER_SHARE.limit]);
  const r = await sendTaps(browser(app), id);
  expect(r.status).toBe(429);
  expect((await r.json()).code).toBe('send_limit');
  expect(await rows(id)).toHaveLength(0);
  // the refused send gave its visitor and address counts back
  expect((await limitRows('shareTapIp:%')).every((x) => x.count === 0)).toBe(true);
  expect((await limitRows('shareTapVisitor:%')).every((x) => x.count === 0)).toBe(true);
  // per address: new cookies do not get more
  const b = await shared(app, 'Second', 'maker2@example.com');
  let made = 0;
  for (let i = 0; i < TAP_SENDS_PER_IP.limit + 2; i++) {
    const res = await sendTaps(browser(app), b.id);
    if (res.status === 200) made++; else expect(res.status).toBe(429);
  }
  expect(made).toBe(TAP_SENDS_PER_IP.limit);
  expect(await rows(b.id)).toHaveLength(TAP_SENDS_PER_IP.limit);
});

test(`per visitor: ${TAP_SENDS_PER_VISITOR.limit} versions sent back a day, over all tracks`, async () => {
  const app = mk();
  const friend = browser(app);
  const ids: string[] = [];
  for (let i = 0; i <= TAP_SENDS_PER_VISITOR.limit; i++) ids.push((await shared(app, `Track ${i}`, `maker${i}@example.com`)).id);
  for (let i = 0; i < TAP_SENDS_PER_VISITOR.limit; i++) expect((await sendTaps(friend, ids[i])).status).toBe(200);
  expect((await sendTaps(friend, ids[TAP_SENDS_PER_VISITOR.limit])).status).toBe(429);
});

test('the maker on their own link cannot send taps; remixing off: no taps; a stopped share: 404', async () => {
  const app = mk();
  const { id, maker, slug } = await shared(app);
  expect((await sendTaps(maker, id)).status).toBe(409);
  await maker.put(`/api/projects/${slug}/share`, { remix: false });
  expect((await sendTaps(browser(app), id)).status).toBe(403);
  await maker.put(`/api/projects/${slug}/share`, { remix: true });
  await maker.del(`/api/projects/${slug}/share`);
  expect((await sendTaps(browser(app), id)).status).toBe(404);
  expect((await browser(app).post(`/api/shares/${id}/taps/precheck`, { taps: TAPS })).status).toBe(404);
  expect(await rows(id)).toHaveLength(0);
});

test('the pre-flight check of a tapped track takes taps, never code', async () => {
  const seen: string[] = [];
  const app = mk({}, { precheck: async (code: string) => { seen.push(code); return { cycles: 4 }; } });
  const { id } = await shared(app);
  const friend = browser(app);
  expect(await (await friend.post(`/api/shares/${id}/taps/precheck`, { taps: TAPS })).json()).toMatchObject({ ok: true });
  expect(seen).toEqual([TAPPED]);
  // the same taps again: the kept answer
  await friend.post(`/api/shares/${id}/taps/precheck`, { taps: TAPS });
  expect(seen).toHaveLength(1);
  for (const body of [{ code: 'alert(1)' }, { taps: { muted: ['x'] } }, { taps: TAPS, code: 'x' }, {}]) expect((await friend.post(`/api/shares/${id}/taps/precheck`, body)).status).toBe(400);
  expect(seen).toHaveLength(1);
});

test('the maker sees the versions sent back, newest first and capped, with no typed words and no visitor id; the dot counts the unseen', async () => {
  const app = mk();
  const { id, maker, slug } = await shared(app);
  expect(await offer(maker, slug)).toEqual({ versions: [], more: 0 });
  expect(await (await maker.get('/api/account/friend-versions')).json()).toEqual({ tracks: {} });
  const typer = browser(app);
  const typed = (await (await typer.post(`/api/shares/${id}/change`, { change: '<img src=x onerror=alert(1)> faster' })).json()).version;
  const tapped = (await (await sendTaps(browser(app), id)).json()).version;
  const list = await offer(maker, slug);
  expect(list.more).toBe(0);
  expect(list.versions.map((v: { id: string }) => v.id)).toEqual([tapped.id, typed.id]);
  expect(list.versions[0]).toEqual({ id: tapped.id, madeAt: expect.any(String), code: TAPPED, baseCode: SONG, taps: TAPS, by: null, seen: false });
  expect(list.versions[1]).toMatchObject({ id: typed.id, taps: null, by: null, baseCode: SONG });
  // never the friend's words, their cookie's id or their account
  const raw = JSON.stringify(list);
  expect(raw).not.toContain('onerror');
  for (const r of await rows(id)) expect(raw).not.toContain(r.visitor_id);
  expect(await (await maker.get('/api/account/friend-versions')).json()).toEqual({ tracks: { [slug]: 2 } });
  // seen in the chat: the dot goes, the versions stay on offer
  expect((await maker.post(`/api/projects/${slug}/share/versions/seen`, { ids: [tapped.id, typed.id, 'nope'] })).status).toBe(200);
  expect(await (await maker.get('/api/account/friend-versions')).json()).toEqual({ tracks: {} });
  expect((await offer(maker, slug)).versions.map((v: { seen: boolean }) => v.seen)).toEqual([true, true]);
  // capped: the newest OFFER_MAX, and how many more
  for (let i = 0; i < OFFER_MAX; i++) expect((await sendTaps(browser(app), id, { muted: [], sounds: {}, tempo: 100 + i })).status).toBe(200);
  const many = await offer(maker, slug);
  expect(many.versions).toHaveLength(OFFER_MAX);
  expect(many.more).toBe(2);
  // another account sees none of it, by the track's id or by its own list
  const { cookie } = await signIn(app, { email: 'other@example.com' });
  const other = browser(app, cookie);
  expect((await other.get(`/api/projects/${slug}/share/versions`)).status).toBeGreaterThanOrEqual(200);
  expect(await offer(other, slug)).toEqual({ versions: [], more: 0 });
  expect((await other.post(`/api/projects/${slug}/share/versions/${tapped.id}/decision`, { decision: 'theirs' })).status).toBe(404);
  expect((await other.post(`/api/projects/${slug}/share/versions/seen`, { ids: [tapped.id] })).status).toBe(200);
  expect((await rows(id)).every((r) => r.decision === null)).toBe(true);
});

test('a friend who is signed in and has a public name is named; others are "a friend" (no name)', async () => {
  const app = mk();
  const { id, maker, slug } = await shared(app);
  const { cookie } = await signIn(app, { email: 'friend@example.com' });
  const friend = browser(app, cookie);
  expect((await friend.put('/api/account/nickname', { nickname: 'Quiet Fox 27' })).status).toBe(200);
  await sendTaps(friend, id);
  const { cookie: c2 } = await signIn(app, { email: 'nameless@example.com' });
  await sendTaps(browser(app, c2), id, { muted: [], sounds: {}, tempo: 110 });
  const list = await offer(maker, slug);
  expect(list.versions.map((v: { by: string | null }) => v.by).sort()).toEqual([null, 'Quiet Fox 27'].sort());
  // nothing else of the friend's account
  expect(JSON.stringify(list)).not.toContain('friend@example.com');
});

test('Keep theirs: a new version of the maker\'s track through the normal version path, no free change used, the friend\'s version and the other friends\' stay', async () => {
  const app = mk();
  const { id, maker, slug } = await shared(app);
  const a = (await (await sendTaps(browser(app), id)).json()).version;
  const b = (await (await sendTaps(browser(app), id, { muted: [], sounds: {}, tempo: 110 })).json()).version;
  const uid = (await kit().db.query<{ id: string }>(`select id from users where email = 'maker@example.com'`)).rows[0].id;
  const taste = async () => (await kit().db.query('select free_taste_replies as n from users where id = $1', [uid])).rows[0].n as number;
  const [tasteBefore, usageBefore] = [await taste(), await usage()];
  const versionsBefore = (await (await maker.get(`/api/projects/${slug}`)).json()).versions;
  const res = await maker.post(`/api/projects/${slug}/share/versions/${a.id}/decision`, { decision: 'theirs', baseVersionId: versionsBefore.at(-1).id });
  expect(res.status).toBe(200);
  const kept = await res.json();
  expect(kept).toMatchObject({ ok: true, code: TAPPED, previousVersionId: versionsBefore.at(-1).id, version: { source: 'manual', message: FRIEND_VERSION_MESSAGE } });
  // the track is theirs now, as a version on top of the one before: History can restore the earlier one
  const project = await (await maker.get(`/api/projects/${slug}`)).json();
  expect(project.code).toBe(TAPPED);
  expect(project.versions).toHaveLength(versionsBefore.length + 1);
  expect(project.versions.at(-1)).toMatchObject({ id: kept.version.id, message: FRIEND_VERSION_MESSAGE });
  expect((await (await maker.get(`/api/projects/${slug}/versions/${versionsBefore.at(-1).id}`)).json()).code).toBe(SONG);
  // it cost nothing: no model call, no usage, no free change
  expect(calls()).toHaveLength(0);
  expect(await usage()).toBe(usageBefore);
  expect(await taste()).toBe(tasteBefore);
  // the friend's version stays at its address; the other friend's version is still on offer; this one is answered
  expect((await browser(app).get(`/api/shares/${id}/versions/${a.id}`)).status).toBe(200);
  expect((await offer(maker, slug)).versions.map((v: { id: string }) => v.id)).toEqual([b.id]);
  expect((await rows(id)).find((r) => r.id === a.id)).toMatchObject({ decision: 'theirs' });
  // answered once: a second tap (another tab) finds nothing to keep and saves no second version
  expect((await maker.post(`/api/projects/${slug}/share/versions/${a.id}/decision`, { decision: 'theirs' })).status).toBe(404);
  expect((await (await maker.get(`/api/projects/${slug}`)).json()).versions).toHaveLength(versionsBefore.length + 1);
  // the shared page still plays the maker's shared copy until they update it
  expect((await (await browser(app).get(`/api/shares/${id}`)).json()).code).toBe(SONG);
});

test('Keep theirs on a track saved somewhere else meanwhile: refused as stale, nothing saved, and the version is on offer again', async () => {
  const app = mk();
  const { id, maker, slug } = await shared(app);
  const a = (await (await sendTaps(browser(app), id)).json()).version;
  const res = await maker.post(`/api/projects/${slug}/share/versions/${a.id}/decision`, { decision: 'theirs', baseVersionId: 'not-the-newest' });
  expect(res.status).toBe(409);
  expect((await res.json()).stale).toBe(true);
  expect((await (await maker.get(`/api/projects/${slug}`)).json()).code).toBe(SONG);
  expect((await offer(maker, slug)).versions.map((v: { id: string }) => v.id)).toEqual([a.id]);
});

test('Keep mine and Report take a version off the maker\'s list; a report reaches the operator; bad bodies are refused', async () => {
  const alerts: string[] = [];
  const app = mk({ adminEmails: ['admin@example.com'] }, { alert: async (m: string) => { alerts.push(m); } });
  const { id, maker, slug } = await shared(app);
  const a = (await (await sendTaps(browser(app), id)).json()).version;
  const b = (await (await sendTaps(browser(app), id, { muted: [], sounds: {}, tempo: 110 })).json()).version;
  for (const bad of [{}, { decision: 'delete' }, { decision: 'mine', code: 'x' }]) expect((await maker.post(`/api/projects/${slug}/share/versions/${a.id}/decision`, bad)).status).toBe(400);
  expect((await maker.post(`/api/projects/${slug}/share/versions/${a.id}/decision`, { decision: 'mine' })).status).toBe(200);
  expect((await maker.post(`/api/projects/${slug}/share/versions/${b.id}/decision`, { decision: 'report', reason: 'not nice' })).status).toBe(200);
  expect(await offer(maker, slug)).toEqual({ versions: [], more: 0 });
  expect((await (await maker.get(`/api/projects/${slug}`)).json()).code).toBe(SONG);
  const saved = await rows(id);
  expect(saved.find((r) => r.id === a.id)).toMatchObject({ decision: 'mine', reports: 0 });
  expect(saved.find((r) => r.id === b.id)).toMatchObject({ decision: 'reported', reports: 1 });
  expect(alerts.join('\n')).toContain(`/s/${id}/v/${b.id}`);
  // the operator's list names the reported version
  const { cookie } = await signIn(app, { email: 'admin@example.com' });
  const listed = (await (await browser(app, cookie).get('/api/admin/shares')).json()).shares.find((s: { id: string }) => s.id === id);
  expect(listed).toMatchObject({ reports: 1, reportedVersion: b.id });
});

test('the maker is never shown a hidden version: taken down by the operator, or reported by anyone', async () => {
  const app = mk({ adminEmails: ['admin@example.com'] });
  const { id, maker, slug } = await shared(app);
  const a = (await (await sendTaps(browser(app), id)).json()).version;
  const b = (await (await sendTaps(browser(app), id, { muted: [], sounds: {}, tempo: 110 })).json()).version;
  // a visitor reports one; the operator takes the other down
  expect((await browser(app).post(`/api/shares/${id}/versions/${a.id}/report`, { reason: 'bad' })).status).toBe(200);
  const { cookie } = await signIn(app, { email: 'admin@example.com' });
  expect((await browser(app, cookie).post(`/api/admin/share-versions/${b.id}/take-down`, { down: true })).status).toBe(200);
  expect(await offer(maker, slug)).toEqual({ versions: [], more: 0 });
  expect(await (await maker.get('/api/account/friend-versions')).json()).toEqual({ tracks: {} });
  // and neither can be kept by its id
  for (const v of [a, b]) expect((await maker.post(`/api/projects/${slug}/share/versions/${v.id}/decision`, { decision: 'theirs' })).status).toBe(404);
  expect((await (await maker.get(`/api/projects/${slug}`)).json()).code).toBe(SONG);
});

test('stop sharing removes every friend\'s version; a track in the trash shows none', async () => {
  const app = mk();
  const { id, maker, slug } = await shared(app);
  await sendTaps(browser(app), id);
  await sendTaps(browser(app), id, { muted: [], sounds: {}, tempo: 110 });
  expect((await offer(maker, slug)).versions).toHaveLength(2);
  expect((await maker.del(`/api/projects/${slug}/share`)).status).toBe(200);
  expect(await rows(id)).toHaveLength(0);
  expect(await offer(maker, slug)).toEqual({ versions: [], more: 0 });
  expect(await (await maker.get('/api/account/friend-versions')).json()).toEqual({ tracks: {} });
});

test('a version made after the maker updated the shared copy is made from the new copy; taps sent against the old copy are refused, not applied blind', async () => {
  const app = mk();
  const { id, maker, slug } = await shared(app);
  const newer = SONG.replace('const flute = note("<g4 a4 c5>").s("sawtooth")\n', '').replace('stack(drums, lute, flute)', 'stack(drums, lute)');
  expect((await maker.put(`/api/projects/${slug}`, { code: newer })).status).toBe(200);
  expect((await maker.post(`/api/projects/${slug}/share`, { update: true, noNickname: true })).status).toBe(200);
  // the page was loaded before the update: it names a part that is gone
  expect((await sendTaps(browser(app), id)).status).toBe(400);
  const ok = await (await sendTaps(browser(app), id, { muted: [], sounds: { 'const:lute': 'square' }, tempo: null })).json();
  expect(ok.version.code).toBe(applyTaps(newer, { muted: [], sounds: { 'const:lute': 'square' }, tempo: null }));
  expect((await rows(id))[0].base_code).toBe(newer);
});
