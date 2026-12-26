// AI routing in the hosted chat (ai/router.ts, ai/routing.ts): the model per request, moving a chat up to
// Opus and keeping it there, paid Pro's "Always use the best model", the route log and the admin report.
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { ChatEvent } from '@shawarma/shared';
import type { DevOidc } from '../auth/devOidc';
import { fakeClient, type ScriptedTurn } from '../ai/fake';
import { pickModel, repeatsRecent } from '../ai/routing';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { setSubscription } from '../billing/testing';
import { MODEL } from '../config';
import { spendReport } from '../operator/admin';
import { FakeEmbedder } from '../search/embedder';
import { useKit } from '../testkit';
import { appSettings } from '../appSettings/store';
import { createApp } from './routes';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });

const parse = (text: string): ChatEvent[] => text.split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)));
const route = (tier: string, unhappy = false, issue?: string): ScriptedTurn => ({ tools: [{ name: 'route', input: { tier, unhappy, ...(issue ? { issue } : {}) } }], usage: { input_tokens: 500, output_tokens: 20 } });
const reply: ScriptedTurn = { text: 'Done.' };

async function person(script: ScriptedTurn[], email: string, plan: 'free' | 'trial' | 'pro', routing = true) {
  const client = fakeClient(script);
  const app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null }, { client, routing }));
  const { cookie } = await signIn(app, { email });
  const uid = (await kit().db.query('select id from users where email = $1', [email])).rows[0].id as string;
  const now = new Date();
  const end = new Date(now.getTime() + (plan === 'trial' ? 7 : 30) * 864e5);
  if (plan !== 'free') await setSubscription(kit().db, uid, { plan: 'pro', status: plan === 'trial' ? 'trialing' : 'active', start: new Date(now.getTime() - 60_000), end, ...(plan === 'trial' ? { trialEnd: end } : {}) });
  const r = (url: string, method = 'GET', json?: unknown) => app.request(url, {
    method, headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, ...(json === undefined ? {} : { body: JSON.stringify(json) }),
  });
  await r('/api/projects', 'POST', { name: 'song', code: 's("bd sd")' });
  const chat = async (message: string) => {
    const res = await r('/api/projects/song/chat', 'POST', { code: 's("bd sd")', message });
    expect(res.status).toBe(200);
    return parse(await res.text());
  };
  const events = async () => (await kit().db.query('select tier, unhappy, model, effort, reason from route_events where user_id = $1 order by id', [uid])).rows;
  return { uid, r, chat, client, events };
}

test('each request goes to the model its size needs; the router call is recorded as usage', async () => {
  const p = await person([route('small'), reply, route('normal'), reply, route('big'), reply], 'sizes@example.com', 'pro');
  await p.chat('make it 128 bpm');
  await p.chat('add a bassline');
  await p.chat('turn it into a full song');
  // router, then the reply, for each request
  expect(p.client.calls.map((c) => [c.model, c.output_config?.effort])).toEqual([
    ['claude-haiku-5-5', undefined], ['claude-haiku-5-5', 'low'],
    ['claude-haiku-5-5', undefined], ['claude-sonnet-5-5', 'low'],
    ['claude-haiku-5-5', undefined], [MODEL, 'medium'],
  ]);
  expect(await p.events()).toEqual([
    { tier: 'small', unhappy: false, model: 'claude-haiku-5-5', effort: 'low', reason: 'tier:small' },
    { tier: 'normal', unhappy: false, model: 'claude-sonnet-5-5', effort: 'low', reason: 'tier:normal' },
    { tier: 'big', unhappy: false, model: MODEL, effort: 'medium', reason: 'tier:big' },
  ]);
  const models = (await kit().db.query('select model, count(*)::int as n from usage_events where user_id = $1 group by model order by model', [p.uid])).rows;
  expect(models).toEqual([
    { model: 'claude-haiku-5-5', n: 4 }, { model: MODEL, n: 1 }, { model: 'claude-sonnet-5-5', n: 1 },
  ].sort((a, b) => a.model.localeCompare(b.model)));
});

test('each chat turn records how it went on its route event', async () => {
  const p = await person([route('small'), reply], 'turnstats@example.com', 'pro');
  await p.chat('make it 128 bpm');
  const rows = (await kit().db.query('select first_check_ok, fix_rounds, tool_rounds, turn_ms from route_events where user_id = $1', [p.uid])).rows;
  expect(rows).toHaveLength(1);
  expect(rows[0].fix_rounds).toBe(0);
  expect(rows[0].tool_rounds).toBeGreaterThanOrEqual(0);
  expect(rows[0].turn_ms).toBeGreaterThanOrEqual(0);
  expect(rows[0].turn_ms).not.toBeNull();
});

test('an unhappy request moves the chat up to Opus, and the next two stay there', async () => {
  const p = await person([
    route('small'), reply, route('small', true), reply, route('small'), reply, route('small'), reply, route('small'), reply,
  ], 'unhappy@example.com', 'pro');
  for (const m of ['quieter hats', 'still wrong!', 'quieter kick', 'more reverb', 'slower']) await p.chat(m);
  // after the sticky requests the chat keeps its model (fix 5): no drop back from Opus within the hour (a cold cache)
  expect((await p.events()).map((e) => e.reason)).toEqual(['tier:small', 'escalate:unhappy', 'escalate:sticky', 'escalate:sticky', 'pinned']);
  expect((await p.events()).map((e) => e.model)).toEqual(['claude-haiku-5-5', MODEL, MODEL, MODEL, MODEL]);
});

test('the router\'s reading of why someone is unhappy is kept with the turn (no text)', async () => {
  const p = await person([route('small'), reply, route('small', true, 'wrong_result'), reply], 'issue@example.com', 'pro');
  for (const m of ['quieter hats', 'no that is wrong']) await p.chat(m);
  expect((await kit().db.query('select unhappy, issue from route_events where user_id = $1 order by id', [p.uid])).rows)
    .toEqual([{ unhappy: false, issue: null }, { unhappy: true, issue: 'wrong_result' }]);
});

test('a rejected change moves the next request up', async () => {
  const p = await person([
    route('small'), { tools: [{ name: 'propose_edit', input: { find: '"bd sd"', replace: '"bd sd hh"', reason: 'hats' } }] }, reply,
    route('small'), reply,
  ], 'reject@example.com', 'pro');
  const first = await p.chat('add hats');
  const proposal = first.find((e) => e.type === 'proposal') as Extract<ChatEvent, { type: 'proposal' }>;
  expect((await p.r('/api/projects/song/decisions', 'POST', { proposalId: proposal.id, status: 'rejected' })).status).toBe(200);
  await p.chat('try again');
  expect((await p.events()).map((e) => e.reason)).toEqual(['tier:small', 'escalate:undone']);
});

test('Think deeper skips the router and uses Opus at high effort', async () => {
  const p = await person([reply], 'deep@example.com', 'pro');
  const res = await p.r('/api/projects/song/chat', 'POST', { code: 's("bd sd")', message: 'more', deep: true });
  await res.text();
  expect(p.client.calls).toHaveLength(1);
  expect(p.client.calls[0]).toMatchObject({ model: MODEL, output_config: { effort: 'high' } });
  expect((await p.events())[0]).toMatchObject({ reason: 'deep', tier: null });
});

test('"Always use the best model": paid Pro only; when on, every reply is Opus with no router call', async () => {
  const trial = await person([], 'best-trial@example.com', 'trial');
  expect(await (await trial.r('/api/ai-model')).json()).toEqual({ alwaysBest: false, available: false });
  const refused = await trial.r('/api/ai-model', 'PUT', { alwaysBest: true });
  expect(refused.status).toBe(402);
  expect(await refused.json()).toMatchObject({ code: 'pro_required' });
  const free = await person([], 'best-free@example.com', 'free');
  expect((await free.r('/api/ai-model', 'PUT', { alwaysBest: true })).status).toBe(402);

  const paid = await person([reply, route('small'), reply], 'best-paid@example.com', 'pro');
  expect(await (await paid.r('/api/ai-model')).json()).toEqual({ alwaysBest: false, available: true });
  expect(await (await paid.r('/api/ai-model', 'PUT', { alwaysBest: true })).json()).toEqual({ alwaysBest: true, available: true });
  await paid.chat('make it 128 bpm');
  expect(paid.client.calls).toHaveLength(1);
  expect(paid.client.calls[0]).toMatchObject({ model: MODEL, output_config: { effort: 'medium' } });
  expect((await paid.events())[0]).toMatchObject({ reason: 'always_best' });

  // Pro lapses to the trial (or Free): the setting is kept but no longer applies
  await setSubscription(kit().db, paid.uid, { plan: 'pro', status: 'trialing', start: new Date(Date.now() - 60_000), end: new Date(Date.now() + 864e5) });
  expect(await (await paid.r('/api/ai-model')).json()).toEqual({ alwaysBest: false, available: false });
  await paid.chat('make it 128 bpm');
  expect((await paid.events())[1]).toMatchObject({ reason: 'tier:small' });

  // the admin report counts and lists them
  await setSubscription(kit().db, paid.uid, { plan: 'pro', status: 'active', start: new Date(Date.now() - 60_000), end: new Date(Date.now() + 864e5) });
  const s = await spendReport(kit().db, new Date());
  expect(s.alwaysBest).toMatchObject({ count: 1, applying: 1, people: [{ email: 'best-paid@example.com', applies: true }] });
  expect(s.routes).toEqual(expect.arrayContaining([{ reason: 'always_best', requests: 1 }, { reason: 'tier:small', requests: 1 }]));
  expect(s.models.map((m) => m.model)).toEqual(expect.arrayContaining([MODEL, 'claude-haiku-5-5']));
});

test('routing off: one model, no router call, nothing logged', async () => {
  const p = await person([reply], 'off@example.com', 'pro', false);
  await p.chat('make it 128 bpm');
  expect(p.client.calls.map((c) => c.model)).toEqual([MODEL]);
  expect(await p.events()).toEqual([]);
});

test('a failed router call sends the request to Opus', async () => {
  const p = await person([{ fail: 'error' }, reply], 'router-down@example.com', 'pro');
  await p.chat('make it 128 bpm');
  expect(p.client.calls.map((c) => c.model)).toEqual(['claude-haiku-5-5', MODEL]);
  expect((await p.events())[0]).toMatchObject({ reason: 'router_failed', tier: null });
});

test('asking for the same thing again (embedding similarity) moves up; no embedder, no check', async () => {
  const chat = [{ role: 'user', text: 'make the hi-hats quieter' }, { role: 'assistant', text: 'Done.' }];
  const e = new FakeEmbedder();
  expect(await repeatsRecent(e, 'make the hi-hats quieter', chat)).toBe(true);
  expect(await repeatsRecent(e, 'add a long string melody over the chords', chat)).toBe(false);
  expect(await repeatsRecent(null, 'make the hi-hats quieter', chat)).toBe(false);
  expect(await repeatsRecent(e, 'anything', [])).toBe(false);

  const db = kit().db;
  const uid = kit().owner.id;
  const created = await kit().store.create(uid, 'r', 's("bd")');
  const project = await kit().store.info(uid, created.id);
  const usage = { record: async () => 0, spentToday: async () => 0, assertUnderCap: async () => {} };
  const r = await pickModel({ db, client: fakeClient([route('small')]), embedder: e, usage, userId: uid, projectId: project.id, request: 'make the hi-hats quieter', chat, deep: false, hosted: false, now: new Date() });
  expect(r).toMatchObject({ model: MODEL, reason: 'escalate:repeat', escalated: true });
});

test('a phone visitor can email themselves a link for the computer (queued for their own address)', async () => {
  const p = await person([], 'phone@example.com', 'free');
  expect(await (await p.r('/api/desktop-link', 'POST', {})).json()).toEqual({ sent: true });
  const jobs = (await kit().db.query(`select payload from jobs where kind = 'send_email'`)).rows.map((r) => r.payload);
  expect(jobs).toContainEqual(expect.objectContaining({ userId: p.uid, kind: 'desktop_link', key: new Date().toISOString().slice(0, 10) }));
});

test('top-ups: a checkout for the $10 or $20 pack; the old $5, a wrong pack and an unset product are refused', async () => {
  const topups = { month: 'prod_month', year: 'prod_year', topup5: 'prod_t5', topup10: 'prod_t10', topup20: 'prod_t20' };
  const mkApp = (products: object) => createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, products: products as any }, { client: fakeClient([]) }));
  const app = mkApp(topups);
  const as = async (email: string, plan: 'trial' | 'pro') => {
    const { cookie } = await signIn(app, { email });
    const uid = (await kit().db.query('select id from users where email = $1', [email])).rows[0].id as string;
    const end = new Date(Date.now() + 20 * 864e5);
    await setSubscription(kit().db, uid, { plan: 'pro', status: plan === 'trial' ? 'trialing' : 'active', start: new Date(Date.now() - 60_000), end, ...(plan === 'trial' ? { trialEnd: end } : {}) });
    return (json: unknown) => app.request('/api/billing/topup', { method: 'POST', headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(json) });
  };
  const paid = await as('topup-paid@example.com', 'pro');
  const ok = await paid({ pack: '10', returnTo: '/?project=song' });
  expect(ok.status).toBe(200);
  expect((await ok.json()).url).toMatch(/^http/);
  const twenty = await paid({ pack: '20' });
  expect(twenty.status).toBe(200);
  expect((await twenty.json()).url).toMatch(/^http/);
  expect((await paid({ pack: '7' })).status).toBe(400);
  const five = await paid({ pack: '5' });
  expect(five.status).toBe(400);
  expect((await five.json()).error).toBe('Choose the $10 or the $20 top-up');
  const trial = await as('topup-trial@example.com', 'trial');
  // on every plan: the trial and Free too
  expect((await trial({ pack: '20' })).status).toBe(200);
  // the old settings (only the $5 and $10 products): top-ups stay off until the $20 product is set
  const old = mkApp({ month: 'prod_month', year: 'prod_year', topup5: 'prod_t5', topup10: 'prod_t10' });
  const o = await signIn(old, { email: 'topup-old@example.com' });
  const oid = (await kit().db.query('select id from users where email = $1', ['topup-old@example.com'])).rows[0].id as string;
  await setSubscription(kit().db, oid, { plan: 'pro', status: 'active', start: new Date(Date.now() - 60_000), end: new Date(Date.now() + 20 * 864e5) });
  expect((await (await old.request('/api/billing/status', { headers: { cookie: o.cookie } })).json()).canTopUp).toBe(false);
  expect((await old.request('/api/billing/topup', { method: 'POST', headers: { cookie: o.cookie, ...ORIGIN, 'content-type': 'application/json' }, body: '{"pack":"20"}' })).status).toBe(503);
  const none = mkApp({ month: 'prod_month', year: 'prod_year' });
  const { cookie } = await signIn(none, { email: 'topup-none@example.com' });
  const uid = (await kit().db.query('select id from users where email = $1', ['topup-none@example.com'])).rows[0].id as string;
  await setSubscription(kit().db, uid, { plan: 'pro', status: 'active', start: new Date(Date.now() - 60_000), end: new Date(Date.now() + 20 * 864e5) });
  expect((await none.request('/api/billing/topup', { method: 'POST', headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, body: '{"pack":"20"}' })).status).toBe(503);
});

test('Show code: a new account has not chosen (the app asks once); the choice is kept', async () => {
  const p = await person([], 'view@example.com', 'free');
  expect((await (await p.r('/api/me')).json()).showCode).toBeNull();
  expect(await (await p.r('/api/view', 'PUT', { showCode: false })).json()).toEqual({ showCode: false });
  expect((await (await p.r('/api/me')).json()).showCode).toBe(false);
  expect((await p.r('/api/view', 'PUT', { showCode: 'no' })).status).toBe(400);
});

test('Projects: a song in a project brings its memory and sounds into the request; others cannot touch it', async () => {
  const p = await person([reply], 'groups@example.com', 'pro', false);
  const created = await (await p.r('/api/groups', 'POST', { name: '  Album  ', memory: 'Dark Gulf trap, 140 BPM.', sounds: ['808_bd', 'darbuka_doum', '808_bd'] })).json();
  expect(created).toMatchObject({ name: 'Album', sounds: ['808_bd', 'darbuka_doum'], songs: 0 });
  const moved = await (await p.r('/api/projects/song/group', 'PUT', { groupId: created.id })).json();
  expect(moved.projects[0]).toMatchObject({ id: 'song', groupId: created.id });
  expect((await (await p.r('/api/groups')).json()).groups[0].songs).toBe(1);

  await p.chat('add a bassline');
  const sent = JSON.stringify(p.client.calls[0].messages.at(-1));
  expect(sent).toContain('PROJECT: this track is part of the person');
  expect(sent).toContain('Dark Gulf trap, 140 BPM.');
  expect(sent).toContain('808_bd, darbuka_doum');

  const other = await person([], 'groups-other@example.com', 'free');
  expect((await other.r(`/api/groups/${created.id}`, 'PATCH', { name: 'mine' })).status).toBe(404);
  expect((await other.r('/api/projects/song/group', 'PUT', { groupId: created.id })).status).toBe(404);

  // deleting the project keeps the song
  expect((await (await p.r(`/api/groups/${created.id}`, 'DELETE')).json()).groups).toEqual([]);
  expect((await (await p.r('/api/projects')).json()).projects?.[0] ?? (await (await p.r('/api/projects')).json())[0]).not.toHaveProperty('groupId');
});

test('a pinned track says so in the list until unpinned; someone else\'s track cannot be pinned', async () => {
  const p = await person([], 'pin@example.com', 'free');
  const pinned = await (await p.r('/api/projects/song/pin', 'PUT', { pinned: true })).json();
  expect(pinned.projects[0].pinnedAt).toEqual(expect.any(String));
  const unpinned = await (await p.r('/api/projects/song/pin', 'PUT', { pinned: false })).json();
  expect(unpinned.projects[0]).not.toHaveProperty('pinnedAt');
  expect((await p.r('/api/projects/nope/pin', 'PUT', { pinned: true })).status).toBe(404);
});

test('album palette: suggested by description (charged), one role again, edits saved, and the request uses it', async () => {
  const names = ['808_bd', '808_sd', '808_hh', '909_bd', '909_sd', '909_hh', 'gm_synth_bass_1', 'sawtooth', 'square'];
  const client = fakeClient([
    { tools: [{ name: 'palette', input: { roles: [
      { name: 'Drum kit', kind: 'kit', picks: [{ name: '808', label: 'Classic 808' }, { name: '909', label: 'Punchy 909' }] },
      { name: 'Bass', kind: 'sound', picks: [{ name: 'gm_synth_bass_1', label: 'Synth bass' }] },
    ] } }] },
    { tools: [{ name: 'palette', input: { roles: [{ name: 'Bass', kind: 'sound', picks: [{ name: 'square', label: 'Hollow square' }] }] } }] },
    reply,
  ]);
  // the client is built with the company's key (an empty key failed in production: "Could not resolve authentication method")
  const keysUsed: string[] = [];
  const app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null }, { client: (key: string) => { keysUsed.push(key); return client; }, routing: false, soundNames: async () => names }));
  const { cookie } = await signIn(app, { email: 'palette@example.com' });
  const uid = (await kit().db.query('select id from users where email = $1', ['palette@example.com'])).rows[0].id as string;
  await setSubscription(kit().db, uid, { plan: 'pro', status: 'active', start: new Date(Date.now() - 60_000), end: new Date(Date.now() + 30 * 864e5) });
  const r = (url: string, method = 'GET', json?: unknown) => app.request(url, { method, headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, ...(json === undefined ? {} : { body: JSON.stringify(json) }) });
  await r('/api/projects', 'POST', { name: 'song', code: 's("bd sd")' });
  const g = await (await r('/api/groups', 'POST', { name: 'Night' })).json();
  await r('/api/projects/song/group', 'PUT', { groupId: g.id });

  const suggested = (await (await r(`/api/groups/${g.id}/palette`, 'POST', { description: 'dark trap' })).json()).groups[0].palette;
  expect(suggested.roles.map((x: any) => [x.name, x.options.length])).toEqual([['Drum kit', 2], ['Bass', 1]]);
  expect(keysUsed.length).toBeGreaterThan(0);
  expect(keysUsed.every((k) => k.length > 0)).toBe(true);
  expect((await kit().db.query('select count(*)::int as n from usage_events where user_id = $1', [uid])).rows[0].n).toBe(1);

  const bass = suggested.roles[1];
  const again = (await (await r(`/api/groups/${g.id}/palette/roles/${bass.id}/again`, 'POST', { steer: 'hollower' })).json()).groups[0].palette;
  expect(again.roles[1].options[0]).toEqual({ label: 'Hollow square', sound: 'square' });

  const drums = suggested.roles[0];
  const saved = (await (await r(`/api/groups/${g.id}/palette`, 'PUT', { roles: [
    { id: drums.id, chosen: 1, kept: true, swaps: { sd: '808_sd' } }, { id: bass.id, chosen: 0, kept: false },
  ] })).json()).groups[0].palette;
  expect(saved.roles[0]).toMatchObject({ chosen: 1, kept: true, swaps: { sd: '808_sd' } });

  await (await r('/api/projects/song/chat', 'POST', { code: 's("bd sd")', message: 'add a bassline' })).text();
  const sent = JSON.stringify(client.calls.at(-1).messages.at(-1));
  expect(sent).toContain('The album\'s sound: dark trap');
  expect(sent).toContain('Drum kit: bd 909_bd, sd 808_sd, hh 909_hh');
  expect(sent).toContain('Bass: square');
});

test('album palette on Free: refused with the trial offer, nothing spent', async () => {
  const client = fakeClient([{ tools: [{ name: 'palette', input: { roles: [] } }] }]);
  const app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null }, { client, routing: false, soundNames: async () => ['808_bd', '808_sd'] }));
  const { cookie } = await signIn(app, { email: 'palette-free@example.com' });
  const r = (url: string, method = 'GET', json?: unknown) => app.request(url, { method, headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, ...(json === undefined ? {} : { body: JSON.stringify(json) }) });
  const g = await (await r('/api/groups', 'POST', { name: 'Free album' })).json();
  const res = await r(`/api/groups/${g.id}/palette`, 'POST', { description: 'trap' });
  expect(res.status).toBe(402);
  expect(await res.json()).toMatchObject({ code: 'pro_required', canUpgrade: true });
  expect(client.calls).toHaveLength(0);
});

test('a request about one part gets an edit budget: a rewrite of the whole track is refused, the part itself lands (fix 5)', async () => {
  const code = 'setcpm(50)\nconst kick = s("bd ~ bd ~")\nconst hats = s("hh*8")\nconst bass = note("d2 f2").s("sine")\nconst oud = note("d3 f3 a3").s("oud")\nconst ney = note("a4").s("ney")\nstack(kick, hats, bass, oud, ney)';
  const p = await person([
    { tools: [{ name: 'route', input: { tier: 'small', unhappy: true, issue: 'angry', scope: 'one_part', parts: ['oud'] } }], usage: { input_tokens: 500, output_tokens: 20 } },
    { tools: [{ name: 'propose_edit', input: { from: 0, to: code.length, replace: 'setcpm(60)\nnote("c3 e3").s("oud")', reason: 'rewrote it' } }] },
    { tools: [{ name: 'propose_edit', input: { find: 'note("d3 f3 a3").s("oud")', replace: 'note("d3@2 f3 a3@2").s("oud")', reason: 'slower oud' } }] },
    reply,
  ], 'budget@example.com', 'pro');
  const res = await p.r('/api/projects/song/chat', 'POST', { code, message: 'slower oud ffs' });
  const events = parse(await res.text());
  // the router saw the code's parts
  expect(p.client.calls[0].messages[0].content).toMatch(/Parts in the code: kick, hats, bass, oud, ney/);
  // the rewrite was refused with words the model can act on, the one-part edit kept
  expect(p.client.calls[2].messages.at(-1).content[0]).toMatchObject({ is_error: true, content: expect.stringMatching(/the request was about oud/) });
  const proposal = events.find((e) => e.type === 'proposal') as Extract<ChatEvent, { type: 'proposal' }>;
  expect(proposal.code).toContain('note("d3@2 f3 a3@2").s("oud")');
  expect(proposal.code).toContain('const kick = s("bd ~ bd ~")');
});

test('keeping the model per chat can be turned off in admin Settings', async () => {
  appSettings.attach(kit().db);
  try {
    await appSettings.set({ routePin: false }, 'boss@example.com');
    const p = await person([route('big'), reply, route('small'), reply], 'unpinned@example.com', 'pro');
    for (const m of ['turn it into a full song', 'quieter hats']) await p.chat(m);
    expect((await p.events()).map((e) => e.reason)).toEqual(['tier:big', 'tier:small']);
    await appSettings.set({ routePin: true }, 'boss@example.com');
    const q = await person([route('big'), reply, route('small'), reply], 'pinned@example.com', 'pro');
    for (const m of ['turn it into a full song', 'quieter hats']) await q.chat(m);
    expect((await q.events()).map((e) => e.reason)).toEqual(['tier:big', 'pinned']);
  } finally {
    await kit().db.query('delete from app_settings');
    await appSettings.refresh();
    appSettings.detach();
  }
});
