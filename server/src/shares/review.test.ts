//   1. a track in the trash, restored and shared again must not bring friends' versions back;
//   5. after the maker updates the shared track, a version made from the older one is not public any more;
//   9. an older share with no name does not get a made-up name by itself;
//  10. saving or changing the public name never shares or publishes anything;
//  11. the maker reports one version of a visitor: that visitor's other waiting versions go from the maker's lists too.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { applyTaps } from '@shawarma/shared';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { fakeClient, type ScriptedTurn } from '../ai/fake';
import { useKit } from '../testkit';
import { createApp } from '../http/routes';
import { DEFAULT_NAME } from './defaultName';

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

const versionPage = (app: App, id: string, vid: string) => browser(app).get(`/api/shares/${id}/versions/${vid}`);
const nick = async (email: string) => (await kit().db.query<{ nickname: string | null }>('select nickname from users where email = $1', [email])).rows[0].nickname;

test('finding 1: trash, restore, share again: the friends\' versions do not come back (not public, not on the maker\'s list); nor after Stop sharing and a version that slipped in', async () => {
  const app = mk();
  const { maker, slug, id } = await shared(app);
  const friend = browser(app);
  expect((await sendTaps(friend, id)).status).toBe(200);
  const [v] = await rows(id);
  expect((await versionPage(app, id, v.id)).status).toBe(200);
  expect((await offer(maker, slug)).versions).toHaveLength(1);
  // to the trash: the page and the version are gone, and the version's row with them
  expect((await maker.del(`/api/projects/${slug}`)).status).toBe(200);
  expect((await versionPage(app, id, v.id)).status).toBe(404);
  expect(await rows(id)).toEqual([]);
  // restored and shared again (the same link): nothing of the friend's is back
  const trashed = (await kit().db.query<{ id: string }>('select id from projects where trashed_at is not null')).rows[0].id;
  expect((await maker.post(`/api/trash/${trashed}/restore`, {})).status).toBe(200);
  const again = await maker.post(`/api/projects/${slug}/share`, { noNickname: true });
  expect((await again.json()).share).toMatchObject({ id, shared: true });
  expect((await browser(app).get(`/api/shares/${id}`)).status).toBe(200);
  expect((await versionPage(app, id, v.id)).status).toBe(404);
  expect(await offer(maker, slug)).toEqual({ versions: [], more: 0 });
  // a row that slipped in beside Stop sharing (written a moment after its delete): sharing again clears it too
  expect((await maker.del(`/api/projects/${slug}/share`)).status).toBe(200);
  await kit().db.query(
    `insert into share_versions (id, share_id, visitor_id, request, code, base_code, base_updated_at, made_at, notified_at)
     select 'slippedin001', s.id, 'visitor-late', '', $2, s.code, s.updated_at, now(), now() from shares s where s.id = $1`, [id, TAPPED]);
  expect((await maker.post(`/api/projects/${slug}/share`, { noNickname: true })).status).toBe(200);
  expect((await versionPage(app, id, 'slippedin001')).status).toBe(404);
  expect(await rows(id)).toEqual([]);
  expect(await offer(maker, slug)).toEqual({ versions: [], more: 0 });
  // deleted for good: the share and everything under it
  expect((await sendTaps(browser(app), id)).status).toBe(200);
  expect((await maker.del(`/api/projects/${slug}`)).status).toBe(200);
  const gone = (await kit().db.query<{ id: string }>('select id from projects where trashed_at is not null')).rows[0].id;
  expect((await maker.del(`/api/trash/${gone}`)).status).toBe(200);
  expect((await kit().db.query('select 1 from share_versions')).rowCount).toBe(0);
  expect((await kit().db.query('select 1 from shares where id = $1', [id])).rowCount).toBe(0);
});

test('finding 5: the maker updates the shared track: a version made from the older one stays on the maker\'s list, but its public page is gone; its friend sees the updated track and no second change', async () => {
  const app = mk();
  const { maker, slug, id } = await shared(app);
  const friend = browser(app);
  expect((await sendTaps(friend, id)).status).toBe(200);
  const [v] = await rows(id);
  expect((await versionPage(app, id, v.id)).status).toBe(200);
  // "Update shared track" with the same code changes nothing for the version
  expect((await maker.post(`/api/projects/${slug}/share`, { update: true })).status).toBe(200);
  expect((await versionPage(app, id, v.id)).status).toBe(200);
  // the maker takes the flute's line out and updates the share: the old version still holds what was removed
  const next = SONG.replace('const flute = note("<g4 a4 c5>").s("sawtooth")', 'const flute = note("c5").s("sine")');
  expect((await maker.put(`/api/projects/${slug}`, { code: next })).status).toBe(200);
  expect((await maker.post(`/api/projects/${slug}/share`, { update: true })).status).toBe(200);
  const page = await versionPage(app, id, v.id);
  expect(page.status).toBe(404);
  expect(JSON.stringify(await page.json())).not.toContain('sawtooth');
  // nobody can report or precheck it into view either
  expect((await browser(app).post(`/api/shares/${id}/versions/${v.id}/report`, { reason: 'x' })).status).toBe(404);
  // the friend's own page: the updated track, their one change is used, the old version is not handed out
  const state = await (await friend.get(`/api/shares/${id}/change`)).json();
  expect(state).toEqual({ state: 'spent' });
  expect((await (await friend.get(`/api/shares/${id}`)).json()).code).toBe(next);
  // the maker still has it to hear and answer (their own list, signed in)
  const list = await offer(maker, slug);
  expect(list.versions.map((x: { id: string }) => x.id)).toEqual([v.id]);
  expect(list.versions[0].baseCode).toBe(SONG);
  // a new friend's version of the updated track is public as usual
  expect((await sendTaps(browser(app), id, { muted: ['const:lute'], sounds: {}, tempo: null })).status).toBe(200);
  const fresh = (await rows(id)).find((r) => r.id !== v.id)!;
  expect((await versionPage(app, id, fresh.id)).status).toBe(200);
});

test('finding 9: an older share with no name stays with no name when it is updated or tapped again; a made-up name comes only with a NEW share, a share after Stop sharing, or when the person sets one', async () => {
  const app = mk();
  // a share made by an older page: no name at all
  const { maker, slug, id } = await shared(app, 'Old track', 'older@example.com');
  expect(await nick('older@example.com')).toBeNull();
  expect((await maker.post(`/api/projects/${slug}/share`, { update: true })).status).toBe(200);
  const tapped = await maker.post(`/api/projects/${slug}/share`, {});
  expect(tapped.status).toBe(200);
  expect((await tapped.json()).nickname).toBeNull();
  expect(await nick('older@example.com')).toBeNull();
  expect((await (await browser(app).get(`/api/shares/${id}`)).json()).maker ?? null).toBeNull();
  // a NEW share of another track: the made-up name, from then on
  const other = await (await maker.post('/api/projects', { name: 'New track', code: SONG })).json();
  const fresh = await (await maker.post(`/api/projects/${other.id}/share`, {})).json();
  expect(fresh.nickname).toMatch(DEFAULT_NAME);
  expect(await nick('older@example.com')).toBe(fresh.nickname);
  // and for one who never had a name, sharing again after Stop sharing is a fresh share too
  const second = await shared(app, 'Second', 'stopper@example.com');
  expect((await second.maker.del(`/api/projects/${second.slug}/share`)).status).toBe(200);
  expect(await nick('stopper@example.com')).toBeNull();
  expect((await (await second.maker.post(`/api/projects/${second.slug}/share`, {})).json()).nickname).toMatch(DEFAULT_NAME);
});

test('finding 10: saving or changing the public name never shares or publishes anything by itself', async () => {
  const app = mk();
  const { cookie } = await signIn(app, { email: 'namer@example.com' });
  const maker = browser(app, cookie);
  const never = await (await maker.post('/api/projects', { name: 'Never shared', code: SONG })).json();
  const stopped = await (await maker.post('/api/projects', { name: 'Stopped', code: SONG.replace('96', '90') })).json();
  const sid = (await (await maker.post(`/api/projects/${stopped.id}/share`, {})).json()).share.id as string;
  expect((await maker.del(`/api/projects/${stopped.id}/share`)).status).toBe(200);
  const before = (await kit().db.query('select id, stopped_at, updated_at, code from shares order by id')).rows;
  // a first name, then another
  for (const name of ['Night Owl', 'Day Owl']) {
    const r = await maker.put('/api/account/nickname', { nickname: name });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ nickname: name });
  }
  // no share was made, the stopped one is still stopped, and neither track has a public page
  expect((await kit().db.query('select id, stopped_at, updated_at, code from shares order by id')).rows).toEqual(before);
  expect((await kit().db.query('select 1 from shares s join projects p on p.id = s.project_id where p.slug = $1', [never.id])).rowCount).toBe(0);
  expect((await browser(app).get(`/api/shares/${sid}`)).status).toBe(404);
  expect((await (await maker.get(`/api/projects/${never.id}/share`)).json()).share).toBeNull();
  expect((await (await maker.get(`/api/projects/${stopped.id}/share`)).json()).share).toMatchObject({ shared: false });
});

test('finding 11: the maker reports one version of a visitor: that visitor\'s other waiting versions leave the maker\'s lists too; other friends\' stay; one visitor has one version per track', async () => {
  const app = mk();
  const a = await shared(app, 'Tavern night');
  const second = await (await a.maker.post('/api/projects', { name: 'Forest road', code: SONG.replace('96', '100') })).json();
  const idB = (await (await a.maker.post(`/api/projects/${second.id}/share`, { noNickname: true })).json()).share.id as string;
  const pest = browser(app);
  const friend = browser(app);
  // one visitor, one version per track: a second send to the same track makes no second row
  expect((await sendTaps(pest, a.id)).status).toBe(200);
  expect((await sendTaps(pest, a.id, { muted: ['const:lute'], sounds: {}, tempo: null })).status).toBe(200);
  expect(await rows(a.id)).toHaveLength(1);
  expect((await sendTaps(pest, idB, { muted: ['const:flute'], sounds: {}, tempo: null })).status).toBe(200);
  expect((await sendTaps(friend, idB, { muted: ['const:lute'], sounds: {}, tempo: null })).status).toBe(200);
  expect((await offer(a.maker, second.id)).versions).toHaveLength(2);
  const [bad] = await rows(a.id);
  expect((await a.maker.post(`/api/projects/${a.slug}/share/versions/${bad.id}/decision`, { decision: 'report', reason: 'noise' })).status).toBe(200);
  // the reported one is gone, and so is the same visitor's version of the maker's other track; the friend's stays
  expect(await offer(a.maker, a.slug)).toEqual({ versions: [], more: 0 });
  const left = await offer(a.maker, second.id);
  expect(left.versions).toHaveLength(1);
  const pestOnB = (await rows(idB)).find((r) => r.visitor_id === bad.visitor_id)!;
  expect(left.versions[0].id).not.toBe(pestOnB.id);
  expect(pestOnB.decision).toBe('reported');
  // only this maker's lists: the visitor's version of another maker's track is untouched
  const other = await shared(app, 'Other maker', 'other@example.com');
  expect((await sendTaps(pest, other.id)).status).toBe(200);
  expect((await offer(other.maker, other.slug)).versions).toHaveLength(1);
  // one report to the operator, for the version the maker named
  expect((await kit().db.query('select 1 from share_reports')).rowCount).toBe(1);
});
