// The Account page (hosted): export my data, delete my account, sign out everywhere, the Terms/Privacy
// notice; Pro's prices (public) and the billing fields the app's banners use; and the Trash.
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { LEGAL_VERSIONS } from '@shawarma/shared';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { PAST_DUE_GRACE_MS, PLAN_PRICES, PRICES } from '../billing/plans';
import { FakePolarApi } from '../billing/polar';
import { setSubscription } from '../billing/testing';
import { countTasteReply } from '../billing/allowance';
import { emailFingerprint, noteTrial } from '../operator/emailHistory';
import { useKit } from '../testkit';
import { exportRoom, storageBytes } from './hosted';
import { PLANS } from '../billing/plans';
import { createApp } from './routes';
import { accountData, deleteAccount } from '../accounts';
import { DEFAULT_PRICES as SITE_PRICES, PRO_CHANGES_PER_MONTH as SITE_CHANGES, STUDIO_CHANGES_PER_MONTH as SITE_STUDIO_CHANGES, STUDIO_PRICES as SITE_STUDIO_PRICES, TOP_UPS as SITE_TOP_UPS } from '../../../studio/app/src/landing/proPrices';
import { changesFor } from '../billing/plans';
import { creditFor, SOLD_PACKS, TOPUP_PACKS } from '../billing/topups';
import { FREE_EXPORT_DAYS as SITE_FREE_EXPORT_DAYS } from '../../../studio/app/src/landing/faq';

const kit = useKit();
let oidc: DevOidc;
// the owner named the edge's country header (billing/localPrice.ts countryHeader: none is trusted by default)
beforeAll(() => { process.env.SHAWARMA_COUNTRY_HEADER = 'cf-ipcountry'; });
afterAll(() => { delete process.env.SHAWARMA_COUNTRY_HEADER; });
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });

let app: ReturnType<typeof createApp>;
let polar: FakePolarApi;
beforeEach(() => { polar = new FakePolarApi(); app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, polar })); });

type Init = RequestInit & { json?: unknown };
const req = (cookie: string) => (url: string, init: Init = {}) => {
  const { json, ...rest } = init;
  const method = (rest.method ?? 'GET').toUpperCase();
  return app.request(url, {
    ...rest,
    headers: { cookie, ...(method === 'GET' ? {} : ORIGIN), ...(json !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
  });
};
const idOf = async (email: string) => (await kit().db.query('select id from users where email = $1', [email])).rows[0].id as string;
const DAY = 864e5;

test('export my data: one JSON download with projects, versions, chat and the file list', async () => {
  const { cookie } = await signIn(app, { email: 'ana@example.com' });
  const r = req(cookie);
  await r('/api/projects', { method: 'POST', json: { name: 'Beat', code: 's("bd")' } });
  const uid = await idOf('ana@example.com');
  const p = (await kit().db.query('select id from projects where owner_id = $1', [uid])).rows[0].id;
  await kit().db.query(`insert into exports (project_id, stem, kind, key, bytes) values ($1, 'song', 'mp3', 'k', 1234)`, [p]);
  const res = await r('/api/account/export');
  expect(res.status).toBe(200);
  expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="shawarma-data-\d{4}-\d{2}-\d{2}\.json"$/);
  const data = await res.json();
  expect(data.account.email).toBe('ana@example.com');
  expect(data.projects[0]).toMatchObject({ name: 'Beat', code: 's("bd")' });
  expect(data.projects[0].versions).toHaveLength(1);
  expect(data.files).toEqual([expect.objectContaining({ project: 'beat', kind: 'export mp3', name: 'song', bytes: 1234 })]);
});

test('export is rate limited', async () => {
  app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: { accountExport: { limit: 1, windowSec: 3600 } } }));
  const { cookie } = await signIn(app);
  expect((await req(cookie)('/api/account/export')).status).toBe(200);
  expect((await req(cookie)('/api/account/export')).status).toBe(429);
});

test('delete my account: typed email, refused while a subscription will charge, then everything goes', async () => {
  const { cookie } = await signIn(app, { email: 'del@example.com' });
  const r = req(cookie);
  await r('/api/projects', { method: 'POST', json: { name: 'Gone' } });
  const uid = await idOf('del@example.com');
  expect((await r('/api/account/delete', { method: 'POST', json: { confirm: 'someone@else' } })).status).toBe(400);

  const now = new Date();
  await setSubscription(kit().db, uid, { plan: 'pro', status: 'trialing', start: now, end: new Date(now.getTime() + 7 * DAY) });
  const refused = await r('/api/account/delete', { method: 'POST', json: { confirm: 'DEL@example.com' } });
  expect(refused.status).toBe(409);
  expect(await refused.json()).toMatchObject({ code: 'subscription_active', error: expect.stringContaining('Cancel it first') });

  // cancelled at the period's end: nothing more is charged, so it may go
  await setSubscription(kit().db, uid, { plan: 'pro', status: 'active', start: now, end: new Date(now.getTime() + 20 * DAY), cancelAtPeriodEnd: true });
  polar.setState(uid, { customerId: 'cus_1', subscriptions: [] });
  // Polar unreachable: nothing is deleted (the Polar customer would keep our id and block a comeback)
  polar.failNext = new Error('network down');
  const down = await r('/api/account/delete', { method: 'POST', json: { confirm: 'del@example.com' } });
  expect(down.status).toBe(502);
  expect((await kit().db.query('select 1 from users where id = $1', [uid])).rowCount).toBe(1);
  const ok = await r('/api/account/delete', { method: 'POST', json: { confirm: ' del@example.com ' } });
  expect(ok.status).toBe(200);
  expect(polar.deletedCustomers).toEqual([uid]);
  expect(ok.headers.get('set-cookie')).toMatch(/shawarma_session=;/);
  expect((await kit().db.query('select 1 from users where id = $1', [uid])).rowCount).toBe(0);
  expect((await kit().db.query('select 1 from projects where owner_id = $1', [uid])).rowCount).toBe(0);
  expect((await r('/api/me')).status).toBe(401);
});

test('the free replies are per person: deleting the account and signing up again with the same address does not bring them back in the same week', async () => {
  const freeLeft = async (cookie: string) => { const { total, left } = (await (await req(cookie)('/api/me')).json()).billing.freeReplies; return { total, left }; };
  const first = await signIn(app, { email: 'Again@example.com' });
  expect(await freeLeft(first.cookie)).toEqual({ total: 5, left: 5 });
  const uid = await idOf('Again@example.com');
  await countTasteReply(kit().db, uid);
  await countTasteReply(kit().db, uid);
  expect(await freeLeft(first.cookie)).toEqual({ total: 5, left: 3 });
  expect((await req(first.cookie)('/api/account/delete', { method: 'POST', json: { confirm: 'again@example.com' } })).status).toBe(200);

  // only the address's fingerprint is kept, with the count
  const kept = await kit().db.query('select * from email_history');
  expect(kept.rows).toEqual([expect.objectContaining({ email_hash: emailFingerprint('again@example.com'), taste_replies: 2 })]);
  expect(JSON.stringify(kept.rows)).not.toMatch(/again|example/i);

  const back = await signIn(app, { email: 'again@example.com' });
  expect(await idOf('again@example.com')).not.toBe(uid);
  expect(await freeLeft(back.cookie)).toEqual({ total: 5, left: 3 });
  for (let i = 0; i < 3; i++) await countTasteReply(kit().db, await idOf('again@example.com'));
  expect(await freeLeft(back.cookie)).toEqual({ total: 5, left: 0 });
  expect((await req(back.cookie)('/api/projects', { method: 'POST', json: { name: 'Song' } })).status).toBe(200);
  expect((await req(back.cookie)('/api/projects/song/chat', { method: 'POST', json: { code: 's("bd")', message: 'x' } })).status).toBe(402);

  // someone else is unaffected
  const other = await signIn(app, { email: 'other@example.com' });
  expect(await freeLeft(other.cookie)).toEqual({ total: 5, left: 5 });
});

test('accounts from before migration 010 count on the user row; the address catches up on the next free reply', async () => {
  const { cookie } = await signIn(app, { email: 'early@example.com' });
  const uid = await idOf('early@example.com');
  // the release before 010 counted two replies on the account only
  await kit().db.query('update users set free_taste_replies = 2 where id = $1', [uid]);
  expect((await (await req(cookie)('/api/me')).json()).billing.freeReplies).toMatchObject({ total: 5, left: 3 });
  await countTasteReply(kit().db, uid);
  const h = await kit().db.query('select taste_replies from email_history where email_hash = $1', [emailFingerprint('early@example.com')]);
  expect(h.rows[0].taste_replies).toBe(3);
});

test('refusals on Free offer the trial, or Pro plainly to someone whose address has had the trial', async () => {
  const { cookie } = await signIn(app, { email: 'had-trial@example.com' });
  const r = req(cookie);
  const uid = await idOf('had-trial@example.com');
  for (let i = 0; i < 3; i++) await r('/api/projects', { method: 'POST', json: { name: `p${i}` } });
  const before = await r('/api/projects', { method: 'POST', json: { name: 'p3' } });
  expect((await before.json()).error).toBe('You have 3 projects, the most on the Free plan. Delete one to make room, or start a 7-day free trial of Pro for up to 200.');
  const deep = await r('/api/projects/p0/chat', { method: 'POST', json: { code: 's("bd")', message: 'x', deep: true } });
  expect(await deep.json()).toMatchObject({ code: 'upgrade_required', canUpgrade: true, error: 'Careful mode is part of Pro. Turn it off to send this message, or start a 7-day free trial of Pro.' });
  // /deep is the same gate, said for the command; the list marks it
  const slashDeep = await r('/api/projects/p0/chat', { method: 'POST', json: { code: 's("bd")', message: '/deep rewrite it', deep: false } });
  expect(await slashDeep.json()).toMatchObject({ code: 'upgrade_required', canUpgrade: true, error: '/deep is part of Pro. Send it without /deep, or start a 7-day free trial of Pro.' });
  expect((await (await r('/api/commands')).json()).find((c: { name: string }) => c.name === 'deep').locked).toBe('Pro');
  // the docs page reads the list signed out: plan-gated commands show their plan
  const open = await app.request('/api/commands');
  expect(open.status).toBe(200);
  expect((await open.json()).find((c: { name: string }) => c.name === 'deep').locked).toBe('Pro');

  await noteTrial(kit().db, uid, new Date());
  expect((await (await r('/api/me')).json()).billing.trialUsed).toBe(true);
  const after = await r('/api/projects', { method: 'POST', json: { name: 'p3' } });
  expect(after.status).toBe(402);
  expect(await after.json()).toEqual({ error: 'You have 3 projects, the most on the Free plan. Delete one to make room, or upgrade to Pro for up to 200.', code: 'project_limit', canUpgrade: true });
  const deep2 = await r('/api/projects/p0/chat', { method: 'POST', json: { code: 's("bd")', message: 'x', deep: true } });
  expect(await deep2.json()).toMatchObject({ code: 'upgrade_required', canUpgrade: true, error: 'Careful mode is part of Pro. Turn it off to send this message, or upgrade to Pro.' });
  expect(await exportRoom(kit().db, uid)).toMatchObject({ code: 'export_too_large', canUpgrade: true,
    error: 'One download can be at most 100 MB on the Free plan. Download a shorter section, or upgrade to Pro for downloads up to 1 GB.' });
  const pid = (await kit().db.query('select id from projects where owner_id = $1 limit 1', [uid])).rows[0].id;
  await kit().db.query(`insert into exports (project_id, stem, kind, key, bytes) values ($1, 'old', 'wav', 'k', $2)`, [pid, 150 * 1024 * 1024]);
  expect(await exportRoom(kit().db, uid)).toMatchObject({ code: 'storage_limit', canUpgrade: true,
    error: 'Your files use 150 MB of the 200 MB the Free plan gives each person. Delete old downloads or samples to make room, or upgrade to Pro for 2 GB.' });
});

test('comped Pro does not block deleting; a suspended account can be deleted by the operator; export has comp, suspension, sessions, events', async () => {
  const { cookie } = await signIn(app, { email: 'comp@example.com' });
  const r = req(cookie);
  const uid = await idOf('comp@example.com');
  const until = new Date(Date.now() + 30 * DAY);
  await kit().db.query(`insert into plan_overrides (user_id, until, created_by) values ($1, $2, 'admin@example.com')`, [uid, until]);
  await kit().db.query(`insert into admin_audit (admin_email, action, target_user_id) values ('admin@example.com', 'comp', $1)`, [uid]);
  expect((await (await r('/api/me')).json()).plan).toBe('pro');
  await kit().db.query(`insert into funnel_events (user_id, kind) values ($1, 'first_project') on conflict do nothing`, [uid]);
  const data = await (await r('/api/account/export')).json();
  expect(data.subscription).toMatchObject({ comp_until: until.toISOString() });
  expect(data.sessions).toHaveLength(1);
  expect(Object.keys(data.sessions[0]).sort()).toEqual(['created_at', 'expires_at', 'ip', 'last_seen_at', 'user_agent']);
  expect(JSON.stringify(data.sessions)).not.toMatch(/id_hash/);
  expect(data.accountEvents.map((e: { kind: string }) => e.kind)).toContain('first_project');
  expect(Array.isArray(data.emailsSent)).toBe(true);
  const ok = await r('/api/account/delete', { method: 'POST', json: { confirm: 'comp@example.com' } });
  expect(ok.status).toBe(200);
  expect((await kit().db.query('select 1 from plan_overrides where user_id = $1', [uid])).rowCount).toBe(0);
  // the audit record stays, without the account
  expect((await kit().db.query(`select target_user_id from admin_audit where action = 'comp'`)).rows).toEqual([{ target_user_id: null }]);

  // suspended (cannot sign in): the operator's delete works, and its data export says it was suspended
  await signIn(app, { email: 'sus@example.com' });
  const sid = await idOf('sus@example.com');
  await kit().db.query(`update users set suspended_at = now(), suspended_reason = 'abuse' where id = $1`, [sid]);
  expect((await accountData(kit().db, sid)).account).toMatchObject({ suspended_reason: 'abuse' });
  await deleteAccount(kit().db, kit().files, 'sus@example.com');
  expect((await kit().db.query('select 1 from users where id = $1', [sid])).rowCount).toBe(0);
});

test('sign out everywhere ends every session of that person only', async () => {
  const a = await signIn(app, { email: 'two@example.com' });
  const b = await signIn(app, { email: 'two@example.com' });
  const other = await signIn(app, { email: 'other@example.com' });
  const res = await req(a.cookie)('/api/account/sign-out-everywhere', { method: 'POST', json: {} });
  expect(await res.json()).toMatchObject({ ok: true, sessions: 2 });
  expect((await req(a.cookie)('/api/me')).status).toBe(401);
  expect((await req(b.cookie)('/api/me')).status).toBe(401);
  expect((await req(other.cookie)('/api/me')).status).toBe(200);
});

test('Terms/Privacy notice: new accounts accept the current versions; older ones see it until dismissed', async () => {
  const { cookie } = await signIn(app, { email: 'new@example.com' });
  const r = req(cookie);
  expect((await (await r('/api/me')).json()).legalUpdated).toEqual([]);
  await kit().db.query(`update users set terms_version = '2000-01-01', privacy_version = null where email = 'new@example.com'`);
  expect((await (await r('/api/me')).json()).legalUpdated).toEqual(['terms', 'privacy']);
  expect((await r('/api/account/legal', { method: 'POST', json: {} })).status).toBe(200);
  expect((await (await r('/api/me')).json()).legalUpdated).toEqual([]);
  const row = (await kit().db.query(`select terms_version, privacy_version from users where email = 'new@example.com'`)).rows[0];
  expect(row).toEqual({ terms_version: LEGAL_VERSIONS.terms, privacy_version: LEGAL_VERSIONS.privacy });
});

test('prices: public /api/pricing (no session), the same numbers in the billing status; the site page agrees', async () => {
  const pub = await app.request('/api/pricing');
  expect(pub.status).toBe(200);
  expect(await pub.json()).toMatchObject({ prices: { month: 12, year: 120, currency: 'USD' }, trialDays: 7, free: { maxProjects: 3, freeReplies: 5, exportRetentionDays: 30 } });
  expect(SITE_FREE_EXPORT_DAYS).toBe(PLANS.free.exportRetentionDays);
  expect(SITE_PRICES).toEqual({ month: PRICES.month, year: PRICES.year });
  // Studio: its prices and changes a month, on the site and at /api/pricing
  expect(SITE_STUDIO_PRICES).toEqual({ month: PLAN_PRICES.studio.month, year: PLAN_PRICES.studio.year });
  expect(SITE_STUDIO_CHANGES).toBe(changesFor(PLANS.studio.monthlyAllowanceUsd));
  expect(await (await app.request('/api/pricing')).json()).toMatchObject({
    pro: { prices: PRICES, changesPerMonth: 50, maxProjects: 200 },
    studio: { prices: { month: 29, year: 290, currency: 'USD' }, changesPerMonth: 150, maxProjects: 1000, storageBytes: 20 * 1024 ** 3 },
  });
  // /pricing's "about 50 changes a month" and the top-up packs it and the app offer
  expect(SITE_CHANGES).toBe(changesFor(PLANS.pro.monthlyAllowanceUsd));
  expect(SITE_TOP_UPS).toEqual(SOLD_PACKS.map((pack) => ({ pack, price: TOPUP_PACKS[pack].priceUsd, changes: changesFor(creditFor(pack)) })));
  const { cookie } = await signIn(app);
  expect((await (await req(cookie)('/api/billing/status')).json()).prices).toEqual(PRICES);
});

test('/api/pricing says whether this request is signed in, and no shared cache may keep that', async () => {
  const out = await app.request('/api/pricing');
  expect((await out.json()).signedIn).toBe(false);
  const { cookie } = await signIn(app);
  const inn = await req(cookie)('/api/pricing');
  expect((await inn.json()).signedIn).toBe(true);
  expect(inn.headers.get('cache-control')).toBe('private, no-store');
  const bad = await app.request('/api/pricing', { headers: { cookie: 'shawarma_session=nothing' } });
  expect((await bad.json()).signedIn).toBe(false);
});

test('billing status says what the banners need: interval, past_due grace, cancel at period end', async () => {
  const { cookie } = await signIn(app, { email: 'pay@example.com' });
  const uid = await idOf('pay@example.com');
  const now = new Date();
  const end = new Date(now.getTime() - DAY);
  await setSubscription(kit().db, uid, { plan: 'pro', status: 'past_due', start: new Date(end.getTime() - 30 * DAY), end });
  await kit().db.query(`update subscriptions set billing_interval = 'year' where user_id = $1`, [uid]);
  const s = await (await req(cookie)('/api/billing/status')).json();
  expect(s).toMatchObject({ plan: 'pro', status: 'past_due', interval: 'year', paymentIssue: 'past_due', paymentGraceEndsAt: new Date(end.getTime() + PAST_DUE_GRACE_MS).toISOString() });
  await setSubscription(kit().db, uid, { plan: 'pro', status: 'active', start: now, end: new Date(now.getTime() + 9 * DAY), cancelAtPeriodEnd: true });
  expect(await (await req(cookie)('/api/billing/status')).json()).toMatchObject({ cancelAtPeriodEnd: true, paymentGraceEndsAt: null });
});

test('trash: list with days left, restore (renamed when the name is taken), delete forever frees storage', async () => {
  const { cookie } = await signIn(app, { email: 'tr@example.com' });
  const r = req(cookie);
  const uid = await idOf('tr@example.com');
  await r('/api/projects', { method: 'POST', json: { name: 'Song' } });
  const uuid = (await kit().db.query('select id from projects where owner_id = $1', [uid])).rows[0].id;
  await kit().db.query(`insert into samples (project_id, sound_name, file_name, key, bytes, mime) values ($1, 'kick', 'k.wav', 'k', 5000, 'audio/wav')`, [uuid]);
  await kit().files.put(`users/${uid}/projects/${uuid}/samples/kick/k.wav`, 'x');
  expect((await r('/api/projects/song', { method: 'DELETE' })).status).toBe(200);

  const list = await (await r('/api/trash')).json();
  expect(list).toMatchObject({ purgeDays: 30, projects: [{ uuid, name: 'Song', bytes: 5000, daysLeft: 30 }] });
  // the trashed project's files still count toward storage, also for the room an export gets
  expect(await storageBytes(kit().db, uid)).toBe(5000);
  const big = PLANS.free.storageBytes - PLANS.free.maxExportBytes + 1000;
  await kit().db.query('update samples set bytes = $2 where project_id = $1', [uuid, big]);
  expect((await exportRoom(kit().db, uid)).bytes).toBe(PLANS.free.storageBytes - big);
  await kit().db.query('update samples set bytes = 5000 where project_id = $1', [uuid]);

  await r('/api/projects', { method: 'POST', json: { name: 'Song' } });
  const back = await r(`/api/trash/${uuid}/restore`, { method: 'POST', json: {} });
  expect(await back.json()).toMatchObject({ id: 'song-2', name: 'Song 2' });
  expect((await (await r('/api/trash')).json()).projects).toEqual([]);

  await r('/api/projects/song-2', { method: 'DELETE' });
  expect((await r(`/api/trash/${uuid}`, { method: 'DELETE' })).status).toBe(200);
  expect(await storageBytes(kit().db, uid)).toBe(0);
  expect(await kit().files.stat(`users/${uid}/projects/${uuid}/samples/kick/k.wav`)).toBeNull();
  expect((await r(`/api/trash/${uuid}`, { method: 'DELETE' })).status).toBe(404);
  expect((await r('/api/trash/not-a-uuid/restore', { method: 'POST', json: {} })).status).toBe(400);
});

test('trash: restore is refused at the plan project limit; other people cannot touch my trash', async () => {
  const { cookie } = await signIn(app, { email: 'lim@example.com' });
  const r = req(cookie);
  const uid = await idOf('lim@example.com');
  await r('/api/projects', { method: 'POST', json: { name: 'Old' } });
  const uuid = (await kit().db.query('select id from projects where owner_id = $1', [uid])).rows[0].id;
  await r('/api/projects/old', { method: 'DELETE' });
  for (const n of ['a', 'b', 'c']) expect((await r('/api/projects', { method: 'POST', json: { name: n } })).status).toBe(200);
  const refused = await r(`/api/trash/${uuid}/restore`, { method: 'POST', json: {} });
  expect(refused.status).toBe(402);
  expect(await refused.json()).toMatchObject({ code: 'project_limit' });

  const stranger = await signIn(app, { email: 'stranger@example.com' });
  expect((await req(stranger.cookie)(`/api/trash/${uuid}/restore`, { method: 'POST', json: {} })).status).toBe(404);
  expect((await req(stranger.cookie)(`/api/trash/${uuid}`, { method: 'DELETE' })).status).toBe(404);
  expect((await (await req(stranger.cookie)('/api/trash')).json()).projects).toEqual([]);
});


test('Polar is asked before deleting; a live subscription there refuses, and so does any Polar failure', async () => {
  const { cookie } = await signIn(app, { email: 'person01@example.com' });
  const r = req(cookie);
  const uid = await idOf('person01@example.com');
  // no local subscriptions row (the checkout webhook has not arrived), but Polar has a trial that will charge
  const now = new Date();
  polar.setState(uid, { customerId: 'cus_b101', subscriptions: [{ id: 'sub_1', productId: 'prod_month', status: 'trialing', currentPeriodStart: now, currentPeriodEnd: new Date(now.getTime() + 7 * DAY), cancelAtPeriodEnd: false, trialEnd: new Date(now.getTime() + 7 * DAY) }] });
  const live = await r('/api/account/delete', { method: 'POST', json: { confirm: 'person01@example.com' } });
  expect(live.status).toBe(409);
  expect(await live.json()).toMatchObject({ code: 'subscription_active' });
  expect((await kit().db.query('select 1 from users where id = $1', [uid])).rowCount).toBe(1);
  // Polar can't be read: refused, nothing deleted
  polar.setState(uid, { customerId: 'cus_b101', subscriptions: [] });
  polar.failNext = new Error('timeout');
  expect((await r('/api/account/delete', { method: 'POST', json: { confirm: 'person01@example.com' } })).status).toBe(502);
  expect((await kit().db.query('select 1 from users where id = $1', [uid])).rowCount).toBe(1);
  // Polar's delete fails (after a good read): refused too, even with no plan here
  const del = polar.deleteCustomerByExternalId.bind(polar);
  polar.deleteCustomerByExternalId = async () => { throw new Error('502 from Polar'); };
  expect((await r('/api/account/delete', { method: 'POST', json: { confirm: 'person01@example.com' } })).status).toBe(502);
  expect((await kit().db.query('select 1 from users where id = $1', [uid])).rowCount).toBe(1);
  polar.deleteCustomerByExternalId = del;
  expect((await r('/api/account/delete', { method: 'POST', json: { confirm: 'person01@example.com' } })).status).toBe(200);
});

test('sign out everywhere also ends API keys, app connections, unused laptop links and sign-in codes', async () => {
  const db = kit().db;
  const a = await signIn(app, { email: 'person96@example.com' });
  const other = await signIn(app, { email: 'keep096@example.com' });
  const uid = await idOf('person96@example.com');
  const otherId = await idOf('keep096@example.com');
  const { createKey } = await import('../agentApi/credentials');
  await createKey(db, uid, 'agent', ['songs:read'], 20);
  await createKey(db, otherId, 'theirs', ['songs:read'], 20);
  await db.query(`insert into oauth_clients (client_id, kind, client_name, redirect_uris) values ('c1', 'registered', 'App', '{https://app.example/cb}')`);
  const conn = (await db.query(`insert into oauth_connections (user_id, client_id, client_name, scopes, resource) values ($1, 'c1', 'App', '{songs:read}', 'r') returning id`, [uid])).rows[0].id;
  await db.query(`insert into oauth_tokens (token_hash, connection_id, kind, scopes, resource, expires_at) values ('\\x01', $1, 'refresh', '{songs:read}', 'r', now() + interval '30 days')`, [conn]);
  const { issueLink } = await import('../auth/laptopLink');
  const { issueCode } = await import('../auth/emailCode');
  const { TEST_SECRET } = await import('../auth/testing');
  await issueLink(db, TEST_SECRET, 'Person96@example.com', { projectId: 'p1' }, 't');
  await issueLink(db, TEST_SECRET, 'keep096@example.com', { projectId: 'p2' }, 't');
  await issueCode(db, TEST_SECRET, 'person96@example.com');
  const res = await req(a.cookie)('/api/account/sign-out-everywhere', { method: 'POST', json: {} });
  expect(await res.json()).toMatchObject({ ok: true, sessions: 1, apiKeys: 1, connections: 1, links: 1 });
  expect((await db.query('select count(*)::int as n from api_keys where user_id = $1 and revoked_at is null', [uid])).rows[0].n).toBe(0);
  expect((await db.query('select count(*)::int as n from api_keys where user_id = $1 and revoked_at is null', [otherId])).rows[0].n).toBe(1);
  expect((await db.query('select revoked_at is not null as r from oauth_connections where id = $1', [conn])).rows[0].r).toBe(true);
  expect((await db.query('select count(*)::int as n from oauth_tokens where connection_id = $1', [conn])).rows[0].n).toBe(0);
  expect((await db.query(`select email from laptop_links where used_at is null`)).rows.map((x) => x.email)).toEqual(['keep096@example.com']);
  expect((await db.query(`select count(*)::int as n from sign_in_codes where used_at is null and expires_at > now()`)).rows[0].n).toBe(0);
  expect((await req(other.cookie)('/api/me')).status).toBe(200);
});

test('deleting the account also deletes its laptop links and sign-in codes', async () => {
  const db = kit().db;
  const { cookie } = await signIn(app, { email: 'gone096@example.com' });
  const { issueLink } = await import('../auth/laptopLink');
  const { issueCode } = await import('../auth/emailCode');
  const { TEST_SECRET } = await import('../auth/testing');
  await issueLink(db, TEST_SECRET, 'gone096@example.com', { tryId: 'abcdefghij' }, 't');
  await issueCode(db, TEST_SECRET, 'gone096@example.com');
  expect((await req(cookie)('/api/account/delete', { method: 'POST', json: { confirm: 'gone096@example.com' } })).status).toBe(200);
  expect((await db.query('select count(*)::int as n from laptop_links')).rows[0].n).toBe(0);
  expect((await db.query('select count(*)::int as n from sign_in_codes')).rows[0].n).toBe(0);
});

test('the data export has version names, the nickname and the public shares', async () => {
  const db = kit().db;
  const { cookie } = await signIn(app, { email: 'person93@example.com' });
  await req(cookie)('/api/projects', { method: 'POST', json: { name: 'Named', code: 's("bd")' } });
  const uid = await idOf('person93@example.com');
  const p = (await db.query('select id from projects where owner_id = $1', [uid])).rows[0].id;
  await db.query(`update versions set name = 'First take' where project_id = $1`, [p]);
  await db.query(`update users set nickname = 'Beatmaker' where id = $1`, [uid]);
  await db.query(`insert into shares (id, project_id, owner_id, name, code, plays) values ('sh093', $1, $2, 'Named', 's("bd")', 7)`, [p, uid]);
  const data = await accountData(db, uid);
  expect(data.account).toMatchObject({ nickname: 'Beatmaker' });
  expect(data.projects[0].versions[0]).toMatchObject({ name: 'First take' });
  expect(data.shares).toEqual([expect.objectContaining({ id: 'sh093', name: 'Named', code: 's("bd")', plays: 7, remix: true })]);
});

// Riyal prices (billing/localPrice.ts)
const sarProduct = { prices: [{ currency: 'usd', amountCents: 1200, taxBehavior: null }, { currency: 'sar', amountCents: 4900, taxBehavior: 'inclusive' as const }], defaultTaxBehavior: null };
test('riyal prices off (the default): /api/pricing and /api/me are as before for a visitor in Saudi Arabia, and Polar is not read', async () => {
  polar.pricing.set('dev_pro_monthly', sarProduct);
  const body = await (await app.request('/api/pricing', { headers: { 'cf-ipcountry': 'SA' } })).json();
  expect(body.local).toBeUndefined();
  expect(Object.keys(body).sort()).toEqual(['free', 'prices', 'pro', 'signedIn', 'studio', 'trialDays']);
  const { cookie } = await signIn(app);
  const me = await (await app.request('/api/me', { headers: { cookie, 'cf-ipcountry': 'SA' } })).json();
  expect(me.billing.local).toBeUndefined();
  expect(polar.pricingReads).toEqual([]);
});

test('riyal prices on: /api/pricing and /api/me offer SAR 49 with VAT inside to Saudi Arabia only, never stored by a shared cache', async () => {
  polar = new FakePolarApi();
  const deps = hostedTestDeps(kit(), oidc.url, { rateRules: null, polar });
  polar.pricing.set(deps.hosted!.products.month, sarProduct);
  app = createApp({ ...deps, hosted: { ...deps.hosted!, priceSar: true } });
  const local = { currency: 'SAR', vatIncluded: true, amounts: { 'pro-month': 49 } };
  // the server reads Polar when it starts; until it answered, dollars
  await expect.poll(async () => (await (await app.request('/api/pricing', { headers: { 'cf-ipcountry': 'SA' } })).json()).local).toEqual(local);
  const sa = await app.request('/api/pricing', { headers: { 'cf-ipcountry': 'SA' } });
  expect(sa.headers.get('cache-control')).toBe('private, no-store');
  // the dollar prices are still there: an older page reads only those
  expect(await sa.json()).toMatchObject({ prices: { month: 12, year: 120, currency: 'USD' }, studio: { prices: { month: 29, year: 290 } } });
  for (const headers of [{ 'cf-ipcountry': 'AE' }, { 'cf-ipcountry': 'US' }, { 'accept-language': 'ar-SA' }, {}] as Record<string, string>[]) {
    expect((await (await app.request('/api/pricing', { headers })).json()).local).toBeUndefined();
  }
  expect((await (await app.request('/ar/api/pricing', { headers: { 'x-ui-lang': 'ar' } })).json().catch(() => ({}))).local).toBeUndefined();
  const { cookie } = await signIn(app);
  expect((await (await app.request('/api/me', { headers: { cookie, 'cf-ipcountry': 'SA' } })).json()).billing.local).toEqual(local);
  expect((await (await app.request('/api/me', { headers: { cookie } })).json()).billing.local).toBeUndefined();
});

test('/api/pricing names the price of one track only while one track is on sale', async () => {
  const withTrack = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, polar, products: { month: 'prod_month', year: 'prod_year', track: 'prod_track' } }));
  const track = async (a: typeof app) => (await (await a.request('/api/pricing')).json()).track;
  expect(await track(app)).toBeUndefined();
  expect(await track(withTrack)).toEqual({ priceUsd: 5 });
  // the offer stopped (a checkout charged something else): the page says nothing of it either
  await kit().db.query(`insert into offer_stops (offer, why) values ('track', 'test')`);
  expect(await track(withTrack)).toBeUndefined();
  await kit().db.query('delete from offer_stops');
});
