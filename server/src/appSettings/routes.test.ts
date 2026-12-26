// The Settings page's API: admins only (401 signed out, 403 for everyone else, on GET and PUT), every setting with where
// its value comes from and never a secret, checked saves with their audit rows, changes that take effect at once, and
// the Team tab: the Admins setting decides who is an admin, the root admin always is, nobody locks themself out.
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { dailyConfig } from '../daily/machine';
import { createApp } from '../http/routes';
import { useKit } from '../testkit';
import { SETTING_KEYS, SETTINGS } from './registry';
import { appSettings } from './store';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });
beforeEach(async () => { appSettings.attach(kit().db); await appSettings.refresh(); });
afterEach(() => { appSettings.detach(); delete process.env.SHAWARMA_OWNER_EMAIL; delete process.env.SHAWARMA_ADMIN_EMAILS; });

const ADMIN = 'boss@example.com';
const boot = (adminEmails: string[] | null = [ADMIN]) =>
  createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, ...(adminEmails ? { adminEmails } : {}) }));
type App = ReturnType<typeof boot>;
const get = (app: App, cookie: string) => app.request('/api/admin/settings', { headers: { cookie } });
const put = (app: App, cookie: string, values: unknown) => app.request('/api/admin/settings', {
  method: 'PUT', headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ values }),
});

test('signed out: 401; signed in but not an admin: 403, and nothing is saved', async () => {
  const app = boot();
  expect((await get(app, '')).status).toBe(401);
  expect((await put(app, '', { dailyTrack: true })).status).toBe(401);
  const { cookie } = await signIn(app, { email: 'someone@example.com' });
  expect((await get(app, cookie)).status).toBe(403);
  const r = await put(app, cookie, { dailyTrack: true });
  expect(r.status).toBe(403);
  expect((await kit().db.query('select 1 from app_settings')).rowCount).toBe(0);
  expect((await kit().db.query(`select 1 from admin_audit where action = 'set_setting'`)).rowCount).toBe(0);
});

test('GET: every setting with its value, where it comes from and its words; never a secret value', async () => {
  const secrets = { SESSION_SECRET: 'sek-1234567890', RESEND_API_KEY: 're_zzzz9876', SHAWARMA_PUSH_PRIVATE_KEY: 'pk-abcdef' };
  const before = Object.fromEntries(Object.keys(secrets).map((k) => [k, process.env[k]]));
  Object.assign(process.env, secrets, { SHAWARMA_DAILY_TRACK_PER_DAY: '4' });
  try {
    const app = boot();
    const { cookie } = await signIn(app, { email: ADMIN });
    const r = await get(app, cookie);
    expect(r.status).toBe(200);
    const text = await r.text();
    for (const v of Object.values(secrets)) expect(text).not.toContain(v);
    const body = JSON.parse(text) as { tabs: string[]; owner: string | null; settings: { key: string; value: unknown; from: string; label: string; tab: string }[] };
    expect(body.tabs).toEqual(['features', 'budgets', 'messages', 'team']);
    expect(body.owner).toBeNull();
    expect(body.settings.map((s) => s.key)).toEqual(SETTING_KEYS);
    expect(body.settings.find((s) => s.key === 'dailyTrackPerDay')).toMatchObject({ value: 4, from: 'env', label: SETTINGS.dailyTrackPerDay.label, tab: 'features' });
    expect(body.settings.find((s) => s.key === 'dailyTrack')).toMatchObject({ value: false, from: 'default' });
  } finally {
    for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    delete process.env.SHAWARMA_DAILY_TRACK_PER_DAY;
  }
});

test('PUT: checked, saved with an audit row each, in effect at once; a bad value saves nothing', async () => {
  const app = boot();
  const { cookie } = await signIn(app, { email: ADMIN });
  const bad = await put(app, cookie, { dailyTrack: true, dailyTrackPerDay: 50 });
  expect(bad.status).toBe(400);
  expect((await bad.json()).error).toMatch(/between 1 and 5/);
  expect(dailyConfig().on).toBe(false);
  expect((await put(app, cookie, ['x'])).status).toBe(400);
  expect((await app.request('/api/admin/settings', { method: 'PUT', headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, body: 'nope' })).status).toBe(400);

  const ok = await put(app, cookie, { dailyTrack: true, dailyTrackPerDay: 3 });
  expect(ok.status).toBe(200);
  const body = await ok.json();
  expect(body.changed).toEqual(['dailyTrack', 'dailyTrackPerDay']);
  expect(body.settings.find((s: { key: string }) => s.key === 'dailyTrack')).toMatchObject({ value: true, from: 'settings' });
  expect(dailyConfig()).toMatchObject({ on: true, perDay: 3 });
  // the admin pages read it too: the daily track's own tab and the machines room
  expect(await (await app.request('/api/admin/daily', { headers: { cookie } })).json()).toMatchObject({ on: true, perDay: 3 });
  const room = await (await app.request('/api/admin/machines', { headers: { cookie } })).json();
  expect(room.rows.find((r: { id: string; sub?: string }) => r.id === 'M2' && !r.sub)).toMatchObject({ state: 'on', why: 'On (Daily track in Settings): up to 3 a day.' });
  const audit = (await kit().db.query(`select admin_email::text, detail from admin_audit where action = 'set_setting' order by id`)).rows;
  expect(audit).toEqual([
    { admin_email: ADMIN, detail: { key: 'dailyTrack', old: false, new: true, oldFrom: 'default' } },
    { admin_email: ADMIN, detail: { key: 'dailyTrackPerDay', old: 2, new: 3, oldFrom: 'default' } },
  ]);
});

test('Team: the Admins setting decides who is an admin, at once; the root admin always is; nobody takes themself out', async () => {
  process.env.SHAWARMA_OWNER_EMAIL = 'owner@example.com';
  // no list given: as in production, the Settings page's Admins (else SHAWARMA_ADMIN_EMAILS) and the root admin
  process.env.SHAWARMA_ADMIN_EMAILS = ADMIN;
  const app = boot(null);
  const owner = (await signIn(app, { email: 'owner@example.com' })).cookie;
  const boss = (await signIn(app, { email: ADMIN })).cookie;
  const newbie = (await signIn(app, { email: 'new@example.com' })).cookie;
  expect((await get(app, owner)).status).toBe(200);
  expect((await get(app, boss)).status).toBe(200);
  expect((await get(app, newbie)).status).toBe(403);
  expect((await get(app, owner)).ok && (await (await get(app, owner)).json()).owner).toBe('owner@example.com');

  // an admin cannot take themself out
  const self = await put(app, boss, { adminEmails: ['new@example.com'] });
  expect(self.status).toBe(400);
  expect((await self.json()).error).toMatch(/take yourself out/);
  // the root admin can change the list (and is never in it to remove)
  expect((await put(app, owner, { adminEmails: ['new@example.com'] })).status).toBe(200);
  expect((await get(app, newbie)).status).toBe(200);
  expect((await get(app, boss)).status).toBe(403);
  expect((await get(app, owner)).status).toBe(200);
  // /api/me says who is an admin, from the same list
  expect((await (await app.request('/api/me', { headers: { cookie: newbie } })).json()).admin).toBe(true);
  expect((await (await app.request('/api/me', { headers: { cookie: boss } })).json()).admin).toBeUndefined();
});

test('not attached to a database: GET works (the environment and defaults), saving answers 503', async () => {
  appSettings.detach();
  const app = boot();
  const { cookie } = await signIn(app, { email: ADMIN });
  expect((await (await get(app, cookie)).json()).saving).toBe(false);
  expect((await put(app, cookie, { dailyTrack: true })).status).toBe(503);
});
