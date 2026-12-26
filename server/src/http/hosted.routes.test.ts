// Hosted mode on the routes: sessions required, the CSRF/Origin check on PUBLIC_URL, the webhook without
// a session, allowance and global cap before chat, plan limits, storage and rate limits, signed sample
// links for the song runtime, and the company key's settings.
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { sampleTokens } from '../auth/sessions';
import { hostedTestDeps, ORIGIN, PUBLIC_URL, signIn, startTestOidc, TEST_SECRET } from '../auth/testing';
import { FREE_AI_MESSAGE, GLOBAL_CAP_MESSAGE, TRIAL_CAP_MESSAGE } from '../billing/allowance';
import { FakePolarApi } from '../billing/polar';
import { WEBHOOK_PATH } from '../billing/routes';
import { signWebhook } from '../billing/signing';
import { personFingerprint } from '../operator/emailHistory';
import { addUsage, setSubscription } from '../billing/testing';
import { useKit } from '../testkit';
import type { HostedDeps } from './hosted';
import { createApp } from './routes';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });
// the caps here come from the environment (HostedDeps); the seeded admin budgets (migration 024) would replace them
beforeEach(async () => { await kit().db.query('delete from daily_budgets'); });

let app: ReturnType<typeof createApp>;
let polar: FakePolarApi;
const mk = (over: Partial<HostedDeps> = {}) => {
  polar = new FakePolarApi();
  return createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, polar, ...over }));
};
beforeEach(() => { app = mk(); });

const wav = () => {
  const b = Buffer.alloc(48);
  b.write('RIFF', 0); b.writeUInt32LE(40, 4); b.write('WAVE', 8);
  return b;
};
type Init = RequestInit & { json?: unknown };
const req = (cookie: string) => (url: string, init: Init = {}) => {
  const { json, ...rest } = init;
  const method = (rest.method ?? 'GET').toUpperCase();
  return app.request(url, {
    ...rest,
    headers: { cookie, ...(method === 'GET' ? {} : ORIGIN), ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...(rest.headers as object) },
    ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
  });
};
const userId = async (email: string) => (await kit().db.query('select id from users where email = $1', [email])).rows[0].id as string;
const chat = (r: ReturnType<typeof req>, id: string, extra: object = {}) => r(`/api/projects/${id}/chat`, { method: 'POST', json: { code: 's("bd sd")', message: 'more', ...extra } });

test('every API route needs a session (401 JSON)', async () => {
  for (const [m, u] of [['GET', '/api/projects'], ['GET', '/api/me'], ['GET', '/api/settings'], ['GET', '/api/billing/status']] as const) {
    const r = await app.request(u, { method: m });
    expect(r.status, u).toBe(401);
    expect(await r.json()).toMatchObject({ code: 'signed_out' });
  }
});

test('CSRF: non-GET requests need Origin = PUBLIC_URL; other hosts are refused', async () => {
  const { cookie } = await signIn(app);
  const post = (headers: Record<string, string>) => app.request('/api/projects', { method: 'POST', headers: { cookie, 'content-type': 'application/json', ...headers }, body: JSON.stringify({ name: 'x' }) });
  expect((await post({})).status).toBe(403);
  expect((await post({ origin: 'https://evil.example' })).status).toBe(403);
  expect((await post({ origin: 'http://localhost:8787' })).status).toBe(403);   // local mode's other origins are not accepted
  expect((await post({ origin: 'null' })).status).toBe(403);
  expect((await post(ORIGIN)).status).toBe(200);
  // a GET from another site is refused too (it would only work with CORS anyway)
  expect((await app.request('/api/projects', { headers: { cookie, origin: 'https://evil.example' } })).status).toBe(403);
  expect((await app.request('/api/projects', { headers: { cookie, host: 'evil.example' } })).status).toBe(403);
  // PUBLIC_URL's host is answered
  expect((await app.request('/api/projects', { headers: { cookie, host: 'localhost:5173' } })).status).toBe(200);
});

test('the Polar webhook needs no session or Origin, only a valid signature', async () => {
  const { cookie } = await signIn(app, { email: 'payer@example.com' });
  const uid = await userId('payer@example.com');
  const now = new Date();
  polar.setState(uid, { customerId: 'cus_1', subscriptions: [{ id: 'sub_1', productId: 'prod_month', status: 'active', currentPeriodStart: now, currentPeriodEnd: new Date(now.getTime() + 30 * 864e5), cancelAtPeriodEnd: false }] });
  const body = JSON.stringify({ type: 'subscription.active', timestamp: now.toISOString(), data: { id: 'sub_1', customer_id: 'cus_1', customer: { id: 'cus_1', external_id: uid } } });
  const secret = 'whsec_' + Buffer.from('test-webhook-secret').toString('base64');
  const bad = await app.request(WEBHOOK_PATH, { method: 'POST', headers: { 'content-type': 'application/json', ...signWebhook('whsec_' + Buffer.from('other').toString('base64'), body) }, body });
  expect(bad.status).toBe(403);
  const ok = await app.request(WEBHOOK_PATH, { method: 'POST', headers: { 'content-type': 'application/json', ...signWebhook(secret, body) }, body });
  expect(ok.status).toBe(200);
  expect((await (await req(cookie)('/api/me')).json()).plan).toBe('pro');
});

test('chat: Free gets its free replies, then the trial offer; the trial gets its allowance; Pro its own; the global cap stops all but paying Pro', async () => {
  const { cookie } = await signIn(app, { email: 'chatty@example.com' });
  const r = req(cookie);
  await r('/api/projects', { method: 'POST', json: { name: 'Song', code: 's("bd sd")' } });
  const uid = await userId('chatty@example.com');
  const now = new Date();

  // Free: the free replies (all used here), then the trial offer, and nothing more is spent
  expect((await (await r('/api/me')).json())).toMatchObject({ plan: 'free', billing: { ok: true, freeReplies: { total: 5, left: 5 } }, limits: { maxProjects: 3, thinkDeeper: false, exportRetentionDays: 30 } });
  const taste = await chat(r, 'song');
  expect(taste.status).toBe(200);
  await taste.text();
  await kit().db.query('update users set free_taste_replies = 5 where id = $1', [uid]);
  const spentRows = (await kit().db.query('select count(*)::int as n from usage_events where user_id = $1', [uid])).rows[0].n;
  const free = await chat(r, 'song');
  expect(free.status).toBe(402);
  expect(await free.json()).toEqual({ error: FREE_AI_MESSAGE, code: 'pro_required', canUpgrade: true });
  expect((await kit().db.query('select count(*)::int as n from usage_events where user_id = $1', [uid])).rows[0].n).toBe(spentRows);
  expect((await (await r('/api/me')).json())).toMatchObject({ plan: 'free', billing: { ok: false, code: 'pro_required', freeReplies: { total: 5, left: 0 } }, limits: { maxProjects: 3, thinkDeeper: false } });

  // on the trial: chat works and is recorded
  const trialEnd = new Date(now.getTime() + 7 * 864e5);
  await setSubscription(kit().db, uid, { plan: 'pro', status: 'trialing', start: new Date(now.getTime() - 60_000), end: trialEnd, trialEnd });
  const first = await chat(r, 'song');
  expect(first.status).toBe(200);
  await first.text();
  expect((await kit().db.query('select count(*)::int as n from usage_events where user_id = $1', [uid])).rows[0].n).toBeGreaterThan(0);
  expect((await (await r('/api/me')).json())).toMatchObject({ plan: 'pro', billing: { trial: true }, limits: { maxProjects: 200, thinkDeeper: false, exportRetentionDays: null } });

  // Think deeper waits for the end of the trial (no upgrade offer: they are on Pro already)
  const deep = await chat(r, 'song', { deep: true });
  expect(deep.status).toBe(402);
  expect(await deep.json()).toEqual({ error: 'Careful mode starts when your trial ends and Pro begins. Turn it off to send this message.', code: 'upgrade_required' });

  // the trial's allowance used up
  await addUsage(kit().db, uid, 2, new Date());
  const out = await chat(r, 'song');
  expect(out.status).toBe(402);
  const body = await out.json();
  expect(body).toMatchObject({ code: 'allowance', canUpgrade: false });
  expect(body.error).toMatch(/^You've used up your trial's chat use\. Pro's full chat use starts when the trial ends on /);
  expect((await (await r('/api/me')).json()).billing).toMatchObject({ ok: false, usedPercent: 100, trial: true });

  // the trial converts: a fresh Pro allowance (period starts now) and Think deeper
  await setSubscription(kit().db, uid, { plan: 'pro', status: 'active', start: new Date(), end: new Date(Date.now() + 30 * 864e5) });
  const pro = await chat(r, 'song', { deep: true });
  expect(pro.status).toBe(200);
  await pro.text();

  // the global cap does not stop paying Pro (its own allowance does); it stops the trial
  const capped = mk({ globalCapUsd: 1 });
  const send = () => capped.request('/api/projects/song/chat', { method: 'POST', headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ code: 'x', message: 'y' }) });
  const paying = await send();
  expect(paying.status).toBe(200);
  await paying.text();
  await setSubscription(kit().db, uid, { plan: 'pro', status: 'trialing', start: new Date(), end: trialEnd, trialEnd });
  const res = await send();
  expect(res.status).toBe(429);
  expect(await res.json()).toEqual({ error: GLOBAL_CAP_MESSAGE, code: 'global_cap' });
});

test('the trial pool cap pauses trial chat for today, alerts once, and leaves paying Pro alone', async () => {
  const alerts: string[] = [];
  app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, polar: new FakePolarApi(), trialCapUsd: 0.5 }, { alert: async (l: string) => { alerts.push(l); } }));
  const now = new Date();
  const trier = await signIn(app, { email: 'trier@example.com' });
  const payer = await signIn(app, { email: 'payer2@example.com' });
  const trialEnd = new Date(now.getTime() + 7 * 864e5);
  await setSubscription(kit().db, await userId('trier@example.com'), { plan: 'pro', status: 'trialing', start: now, end: trialEnd, trialEnd });
  await setSubscription(kit().db, await userId('payer2@example.com'), { plan: 'pro', status: 'active', start: now, end: new Date(now.getTime() + 30 * 864e5) });
  for (const who of [trier, payer]) await req(who.cookie)('/api/projects', { method: 'POST', json: { name: 'S' } });
  // someone else on a trial spent the pool today
  const other = await signIn(app, { email: 'other-trial@example.com' });
  expect(other.cookie).toBeTruthy();
  const otherId = await userId('other-trial@example.com');
  await setSubscription(kit().db, otherId, { plan: 'pro', status: 'trialing', start: now, end: trialEnd, trialEnd });
  await addUsage(kit().db, otherId, 0.5, new Date(), { audience: 'trial' });

  const t1 = await chat(req(trier.cookie), 's');
  expect(t1.status).toBe(429);
  expect(await t1.json()).toEqual({ error: TRIAL_CAP_MESSAGE, code: 'trial_cap' });
  expect(TRIAL_CAP_MESSAGE).toMatch(/^The chat is full for free trials today/);
  const p1 = await chat(req(payer.cookie), 's');
  expect(p1.status).toBe(200);
  await p1.text();
  await (await chat(req(trier.cookie), 's')).text();
  // one alert per UTC day, however many refusals
  expect(alerts.filter((a) => a.includes('budget for the trial'))).toHaveLength(1);
});

test('Free keeps 3 projects; the 4th is refused with the trial action', async () => {
  const { cookie } = await signIn(app);
  const r = req(cookie);
  for (let i = 0; i < 3; i++) expect((await r('/api/projects', { method: 'POST', json: { name: `p${i}` } })).status).toBe(200);
  const over = await r('/api/projects', { method: 'POST', json: { name: 'p3' } });
  expect(over.status).toBe(402);
  expect(await over.json()).toEqual({
    error: 'You have 3 projects, the most on the Free plan. Delete one to make room, or start a 7-day free trial of Pro for up to 200.',
    code: 'project_limit', canUpgrade: true,
  });
  expect((await r('/api/projects/p0/duplicate', { method: 'POST', json: {} })).status).toBe(402);
  // a deleted project frees its place
  expect((await r('/api/projects/p0', { method: 'DELETE' })).status).toBe(200);
  expect((await r('/api/projects', { method: 'POST', json: { name: 'p3' } })).status).toBe(200);
});

test('a Free person already over the limits keeps everything but cannot add more, and is told so', async () => {
  const { cookie } = await signIn(app, { email: 'old@example.com' });
  const r = req(cookie);
  const uid = await userId('old@example.com');
  // made on Pro (or under the old Free limits): 6 projects and 300 MB of files
  const now = new Date();
  await setSubscription(kit().db, uid, { plan: 'pro', status: 'active', start: now, end: new Date(now.getTime() + 30 * 864e5) });
  for (let i = 0; i < 6; i++) expect((await r('/api/projects', { method: 'POST', json: { name: `p${i}` } })).status).toBe(200);
  const pid = (await kit().db.query(`select id from projects where owner_id = $1 order by created_at limit 1`, [uid])).rows[0].id;
  await kit().db.query(`insert into exports (project_id, stem, kind, key, bytes) values ($1, 'old', 'wav', 'k', $2)`, [pid, 300 * 1024 * 1024]);
  await setSubscription(kit().db, uid, { plan: 'free', status: 'canceled' });

  expect(await (await r('/api/projects')).json()).toHaveLength(6);
  const proj = await r('/api/projects', { method: 'POST', json: { name: 'p6' } });
  expect(proj.status).toBe(402);
  expect(await proj.json()).toEqual({
    error: "You have 6 projects and the Free plan keeps 3, so you can't make a new one. Delete some, or start a 7-day free trial of Pro for up to 200.",
    code: 'project_limit', canUpgrade: true,
  });
  const exp = await r('/api/projects/p0/exports/start', { method: 'POST', json: { name: 'x' } });
  expect(exp.status).toBe(413);
  expect(await exp.json()).toEqual({
    error: 'Your files use 300 MB and the Free plan gives each person 200 MB, so nothing new fits. Delete old downloads or samples, or start a 7-day free trial of Pro for 2 GB.',
    code: 'storage_limit', canUpgrade: true,
  });
  const up = await r('/api/projects/p0/samples/kick/a.wav', { method: 'PUT', body: wav(), duplex: 'half' } as RequestInit);
  expect(up.status).toBe(413);
  // existing projects still open
  expect((await r('/api/projects/p5')).status).toBe(200);
});

test('settings: the company key is never shown or changed; Reveal in Finder is not offered', async () => {
  const { cookie } = await signIn(app);
  const r = req(cookie);
  expect(await (await r('/api/settings')).json()).toEqual({ hasKey: true, keyHint: null, dailyCapUsd: 0, spentTodayUsd: 0, fakeAi: false, mode: 'hosted' });
  expect((await r('/api/settings/key', { method: 'PUT', json: { key: 'sk-ant-api03-xxxxxxxxxxxxxxxxxxxx' } })).status).toBe(403);
  expect((await r('/api/settings/key', { method: 'DELETE' })).status).toBe(403);
  expect((await r('/api/settings', { method: 'PUT', json: { dailyCapUsd: 100 } })).status).toBe(403);
  await r('/api/projects', { method: 'POST', json: { name: 'S' } });
  expect((await r('/api/projects/s/reveal', { method: 'POST', json: {} })).status).toBe(404);
});

test('the song runtime loads samples through a signed per-user link, without cookies', async () => {
  const a = await signIn(app, { email: 'a@example.com' });
  const b = await signIn(app, { email: 'b@example.com' });
  const ra = req(a.cookie);
  await ra('/api/projects', { method: 'POST', json: { name: 'Beat' } });
  expect((await ra('/api/projects/beat/samples/kick/a.wav', { method: 'PUT', body: wav(), duplex: 'half' } as RequestInit)).status).toBe(200);
  const { mapUrl } = await (await ra('/api/projects/beat/samples')).json();
  const map = new URL(mapUrl);
  expect(map.origin).toBe(PUBLIC_URL);
  // no cookie (opaque-origin runtime), Origin: null, served by token
  const runtime = { headers: { origin: 'null', host: 'localhost:5173' } };
  expect((await app.request(map.pathname, runtime)).status).toBe(200);
  expect((await app.request(map.pathname.replace('strudel.json', 'kick/a.wav'), runtime)).status).toBe(200);
  // B's own token does not open A's project; forged and expired tokens open nothing
  await req(b.cookie)('/api/projects', { method: 'POST', json: { name: 'Mine' } });
  const bMap = new URL((await (await req(b.cookie)('/api/projects/mine/samples')).json()).mapUrl);
  const bToken = bMap.pathname.split('/')[2];
  const aToken = map.pathname.split('/')[2];
  expect((await app.request(map.pathname.replace(aToken, bToken), runtime)).status).toBe(404);
  expect((await app.request(map.pathname.replace(aToken, aToken.slice(0, -2) + 'xx'), runtime)).status).toBe(404);
  const expired = sampleTokens(TEST_SECRET, 1000, () => Date.now() - 10_000).issue(await userId('a@example.com'));
  expect((await app.request(map.pathname.replace(aToken, expired), runtime)).status).toBe(404);
  // other hosts are refused
  expect((await app.request(map.pathname, { headers: { host: 'evil.example' } })).status).toBe(403);
});

test('storage: samples per project and per person are capped (Pro: 2 GB)', async () => {
  const { cookie } = await signIn(app, { email: 'big@example.com' });
  const r = req(cookie);
  const now = new Date();
  await setSubscription(kit().db, await userId('big@example.com'), { plan: 'pro', status: 'active', start: now, end: new Date(now.getTime() + 30 * 864e5) });
  await r('/api/projects', { method: 'POST', json: { name: 'Big' } });
  const pid = (await kit().db.query(`select p.id from projects p join users u on u.id = p.owner_id where u.email = 'big@example.com'`)).rows[0].id;
  // pretend 2 GB of exports already
  await kit().db.query(`insert into exports (project_id, stem, kind, key, bytes) values ($1, 'old', 'wav', 'k', $2)`, [pid, 2 * 1024 ** 3]);
  const up = await r('/api/projects/big/samples/kick/a.wav', { method: 'PUT', body: wav(), duplex: 'half' } as RequestInit);
  expect(up.status).toBe(413);
  expect((await up.json()).error).toMatch(/Delete old downloads or samples/);
  const exp = await r('/api/projects/big/exports/start', { method: 'POST', json: { name: 'x' } });
  expect(exp.status).toBe(413);
});

test('chat is rate limited per user with a clear message', async () => {
  app = mk({ rateRules: { chat: { limit: 1, windowSec: 600 } } });
  const { cookie } = await signIn(app, { email: 'fast@example.com' });
  const now = new Date();
  await setSubscription(kit().db, await userId('fast@example.com'), { plan: 'pro', status: 'active', start: now, end: new Date(now.getTime() + 30 * 864e5) });
  const r = req(cookie);
  await r('/api/projects', { method: 'POST', json: { name: 'S' } });
  await (await chat(r, 's')).text();
  const second = await chat(r, 's');
  expect(second.status).toBe(429);
  expect(second.headers.get('retry-after')).toMatch(/^\d+$/);
  expect((await second.json()).error).toMatch(/^Too many messages to Shawarma in a short time\. Wait \d+ (seconds|minutes) and try again\.$/);
});

test('saves and billing requests are rate limited per user', async () => {
  app = mk({ rateRules: { saves: { limit: 1, windowSec: 600 }, billing: { limit: 1, windowSec: 600 } } });
  const { cookie } = await signIn(app, { email: 'saver@example.com' });
  const r = req(cookie);
  await r('/api/projects', { method: 'POST', json: { name: 'S' } });
  expect((await r('/api/projects/s', { method: 'PUT', json: { code: 's("bd")' } })).status).toBe(200);
  const second = await r('/api/projects/s', { method: 'PUT', json: { code: 's("bd sd")' } });
  expect(second.status).toBe(429);
  expect((await second.json()).error).toMatch(/^Too many saves in a short time/);
  // accepting an AI change is a save too
  expect((await r('/api/projects/s/accept', { method: 'POST', json: { code: 's("hh")' } })).status).toBe(429);
  expect((await r('/api/billing/checkout', { method: 'POST', json: { interval: 'month' } })).status).toBe(200);
  const portal = await r('/api/billing/portal', { method: 'POST', json: {} });
  expect(portal.status).toBe(429);
  expect((await portal.json()).error).toMatch(/^Too many billing requests/);
});

test('GET /health answers without a session or Origin (Docker, deploy smoke check, uptime monitor)', async () => {
  const r = await app.request('/health', { headers: { host: new URL(PUBLIC_URL).host } });
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ ok: true });
});

test("exports count against the plan's storage while they upload, and one export has a size limit by plan", async () => {
  const { exportRoom } = await import('./hosted');
  const { cookie } = await signIn(app, { email: 'exporter@example.com' });
  const r = req(cookie);
  const uid = await userId('exporter@example.com');
  await r('/api/projects', { method: 'POST', json: { name: 'Song' } });
  const pid = (await kit().db.query(`select id from projects where owner_id = $1`, [uid])).rows[0].id;
  const MB = 1024 * 1024;

  // Free, nothing stored: one export may be 100 MB (of the 200 MB)
  expect(await exportRoom(kit().db, uid)).toMatchObject({ bytes: 100 * MB, code: 'export_too_large', canUpgrade: true,
    error: 'One download can be at most 100 MB on the Free plan. Download a shorter section, or start a 7-day free trial of Pro for downloads up to 1 GB.' });
  // 150 MB stored: 50 MB left, with the storage message; files the export replaces are room too
  await kit().db.query(`insert into exports (project_id, stem, kind, key, bytes) values ($1, 'old', 'wav', 'k', $2)`, [pid, 150 * MB]);
  expect(await exportRoom(kit().db, uid)).toMatchObject({ bytes: 50 * MB, code: 'storage_limit', canUpgrade: true });
  expect((await exportRoom(kit().db, uid, 30 * MB)).bytes).toBe(80 * MB);
  // Pro: 1 GB per export
  const now = new Date();
  await setSubscription(kit().db, uid, { plan: 'pro', status: 'active', start: now, end: new Date(now.getTime() + 30 * 864e5) });
  expect(await exportRoom(kit().db, uid)).toMatchObject({ bytes: 1024 * MB, code: 'export_too_large' });
  await setSubscription(kit().db, uid, { plan: 'free', status: 'canceled' });

  // an account from before song export moved to Pro, so Free's storage applies to its exports
  await kit().db.query('update users set keeps_free_export = true where id = $1', [uid]);
  // nearly full: the upload is refused while it arrives, with the reason
  await kit().db.query(`update exports set bytes = $2 where project_id = $1`, [pid, 200 * MB - 100_000]);
  const start = await r('/api/projects/song/exports/start', { method: 'POST', json: { name: 'x' } });
  expect(start.status).toBe(200);
  const { uploadId } = await start.json();
  const up = await r(`/api/projects/song/exports/${uploadId}/f32?offset=0`, { method: 'PUT', body: new Uint8Array(400_000), duplex: 'half' } as RequestInit);
  expect(up.status).toBe(413);
  expect(await up.json()).toMatchObject({ code: 'storage_limit', canUpgrade: true, error: expect.stringMatching(/^Your files use 200 MB of the 200 MB the Free plan gives each person/) });
  // and one export at a time per person
  await r('/api/projects/song/exports/start', { method: 'POST', json: { name: 'y' } });
  const second = await r('/api/projects/song/exports/start', { method: 'POST', json: { name: 'z' } });
  expect(second.status).toBe(429);
  expect((await second.json()).code).toBe('export_busy');
});

test('downloads: 3 MP3s a month on Free, then Pro and the trial; the video stays free; older accounts keep exporting', async () => {
  const { cookie } = await signIn(app, { email: 'newfree@example.com' });
  const r = req(cookie);
  const uid = await userId('newfree@example.com');
  await r('/api/projects', { method: 'POST', json: { name: 'Song' } });
  expect((await (await r('/api/me')).json()).limits.canExport).toBe(false);

  // the month's three are used (billing/entitlements.test.ts counts them one by one)
  await kit().db.query(`insert into free_downloads (email_hash, month, project_id, code_hash) select $1, date_trunc('month', now() at time zone 'utc')::date, gen_random_uuid(), n::text from generate_series(1, 3) n`, [personFingerprint('newfree@example.com')]);
  const refused = await r('/api/projects/song/exports/start', { method: 'POST', json: { name: 'x' } });
  expect(refused.status).toBe(402);
  expect(await refused.json()).toEqual({
    error: "You've used your 3 free MP3 downloads for this month. 3 more come next month. Start a 7-day free trial of Pro to download now. Sharing the track and its video for TikTok stay free.",
    code: 'free_mp3', canUpgrade: true,
  });

  // the video for TikTok: allowed, and its upload must end as a video, never as a WAV and MP3
  const clip = await r('/api/projects/song/exports/start', { method: 'POST', json: { name: 'v', clip: true } });
  expect(clip.status).toBe(200);
  const { uploadId } = await clip.json();
  expect((await r(`/api/projects/song/exports/${uploadId}/f32?offset=0`, { method: 'PUT', body: new Uint8Array(4800 * 8), duplex: 'half' } as RequestInit)).status).toBe(200);
  const noVideo = await r(`/api/projects/song/exports/${uploadId}/finish`, { method: 'POST', json: { format: 'f32', sampleRate: 48000, channels: 2 } });
  expect(noVideo.status).toBe(400);
  expect((await noVideo.json()).error).toMatch(/video/);
  await r(`/api/projects/song/exports/${uploadId}`, { method: 'DELETE' });

  // the trial exports
  const now = new Date();
  await setSubscription(kit().db, uid, { plan: 'pro', status: 'trialing', start: now, end: new Date(now.getTime() + 7 * 864e5), trialEnd: new Date(now.getTime() + 7 * 864e5) });
  expect((await (await r('/api/me')).json()).limits.canExport).toBe(true);
  const trial = await r('/api/projects/song/exports/start', { method: 'POST', json: { name: 'x' } });
  expect(trial.status).toBe(200);
  await r(`/api/projects/song/exports/${(await trial.json()).uploadId}`, { method: 'DELETE' });

  // back on Free, an account from before the change keeps exporting
  await setSubscription(kit().db, uid, { plan: 'free', status: 'canceled' });
  expect((await r('/api/projects/song/exports/start', { method: 'POST', json: { name: 'x' } })).status).toBe(402);
  await kit().db.query('update users set keeps_free_export = true where id = $1', [uid]);
  expect((await (await r('/api/me')).json()).limits.canExport).toBe(true);
  expect((await r('/api/projects/song/exports/start', { method: 'POST', json: { name: 'x' } })).status).toBe(200);
});

test('/api/me tells the app where the self-hosted sound packs are (absent: Strudel\'s CDNs)', async () => {
  const { cookie } = await signIn(app, { email: 'packs@example.com' });
  expect((await (await req(cookie)('/api/me')).json()).packsUrl).toBeUndefined();
  app = mk({ packsUrl: 'https://shawarma.example/packs' });
  const { cookie: c2 } = await signIn(app, { email: 'packs2@example.com' });
  expect((await (await req(c2)('/api/me')).json()).packsUrl).toBe('https://shawarma.example/packs');
});
