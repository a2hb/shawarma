// The hosted e2e runs with both ON, so this is the test of the setting production starts with: the app is built from
// the environment the way index.ts builds it, with nothing set, and then with every other value of the two features
// set but the switches themselves (a half-done setup must stay off too). For each: the hourly job sends no come-back
// mail and writes nothing; nobody is offered riyals anywhere; and every checkout tells the payment provider
// "dollars".
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, PUBLIC_URL, signIn, startTestOidc } from '../auth/testing';
import { sarAvailable } from '../billing/localPrice';
import { FakePolarApi } from '../billing/polar';
import { setSubscription } from '../billing/testing';
import { comebackConfig } from '../email/comeback';
import { dailyConfig } from '../daily/machine';
import { libraryConfig, loopConfig } from '../library/machine';
import { operatorHourlyHandler } from '../email/jobs';
import { runOnce } from '../jobs/queue';
import { MACHINES_JOB, machineRunsOn, machinesRunHandler, type MachineName } from '../machines/jobs';
import { weeklyConfig } from '../email/weekly';
import { pushConfig, pushOn } from '../push/config';
import { setting } from '../appSettings/store';
import { SETTING_KEYS, SETTINGS as REGISTRY, type SettingKey } from '../appSettings/registry';
import { Mailer, type MailClient } from '../email/mailer';
import { useKit } from '../testkit';
import { trackMailConfig } from '../trackMail/trackMail';
import { createApp } from './routes';

const kit = useKit();
let oidc: DevOidc;
let dist: string;
beforeAll(async () => {
  oidc = await startTestOidc();
  // the built site's two files that name the machines' pages (studio/app/src/seo: robots.txt's sitemaps, llms.txt's lines)
  dist = await fsp.mkdtemp(path.join(os.tmpdir(), 'switches-dist-'));
  await fsp.writeFile(path.join(dist, 'index.html'), '<!doctype html><html lang="en"><head><title>Shawarma</title></head><body><div id="root"></div></body></html>');
  await fsp.writeFile(path.join(dist, 'robots.txt'), `User-agent: *\nAllow: /daily\nDisallow: /\n\nSitemap: ${PUBLIC_URL}/sitemap.xml\nSitemap: ${PUBLIC_URL}/daily/sitemap.xml\nSitemap: ${PUBLIC_URL}/library/sitemap.xml\n`);
  await fsp.mkdir(path.join(dist, 'site', 'make'), { recursive: true });
  await fsp.writeFile(path.join(dist, 'site', 'make', 'index.html'), '<!doctype html><html><body><p class="ld-list-daily" data-machine="daily"><a href="/daily">Daily</a></p><p class="ld-list-daily" data-machine="library"><a href="/library">Library</a></p><p>rest</p></body></html>');
  await fsp.writeFile(path.join(dist, 'llms.txt'), `# Shawarma\n\n## Use it for\n- [Pricing](${PUBLIC_URL}/pricing.md): plans.\n- [Daily track](${PUBLIC_URL}/daily.md): one track a day.\n- [Library](${PUBLIC_URL}/library.md): pages.\n`);
});
afterAll(async () => { await oidc?.close(); });

const NAMES = ['SHAWARMA_COMEBACK_MAIL', 'SHAWARMA_COMEBACK_MAIL_SINCE', 'RESEND_WEBHOOK_SECRET', 'SHAWARMA_PRICE_SAR', 'SHAWARMA_COUNTRY_HEADER',
  'SHAWARMA_DAILY_TRACK', 'SHAWARMA_DAILY_TRACK_PER_DAY', 'SHAWARMA_DAILY_TRACK_USD',
  'SHAWARMA_LIBRARY', 'SHAWARMA_LIBRARY_PER_DAY', 'SHAWARMA_LIBRARY_USD', 'SHAWARMA_LOOP_PACK', 'SHAWARMA_LOOP_PACK_PER_DAY', 'SHAWARMA_LOOP_PACK_USD',
  'SHAWARMA_WEEKLY_MAIL', 'SHAWARMA_MADE_FOR_YOU', 'SHAWARMA_PUSH_PUBLIC_KEY', 'SHAWARMA_PUSH_PRIVATE_KEY'] as const;
const before = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));
afterEach(() => { for (const n of NAMES) { if (before[n] === undefined) delete process.env[n]; else process.env[n] = before[n]; } });

type Sent = Parameters<MailClient['emails']['send']>[0];
let sent: Sent[];
const client: MailClient = { emails: { async send(p) { sent.push(p); return { data: { id: `em_${sent.length}` }, error: null }; } } };
const sarProduct = { prices: [{ currency: 'usd', amountCents: 1200, taxBehavior: null }, { currency: 'sar', amountCents: 4900, taxBehavior: 'inclusive' as const }], defaultTaxBehavior: null };
const HOUR = 3600e3;
const NOW = new Date('2026-12-05T10:00:00Z');

/** The app as index.ts makes it from the environment: the two features' settings are read from process.env, nothing is passed. */
function boot() {
  const polar = new FakePolarApi();
  // the riyal price exists on the product in Polar (added early, or left behind): the worst case for a switch that is off
  polar.pricing.set('prod_month', sarProduct);
  const mailer = new Mailer({ db: kit().db, client, publicUrl: PUBLIC_URL });
  const app = createApp(hostedTestDeps(kit(), oidc.url, {
    rateRules: null, polar, mailer, now: () => NOW, adminEmails: ['admin@example.com'],
    products: { month: 'prod_month', year: 'prod_year', studioMonth: 'prod_sm', studioYear: 'prod_sy', topup10: 'prod_t10', topup20: 'prod_t20' },
    priceSar: sarAvailable().on,
  }, { appDist: dist }));
  // as index.ts wires it: the hourly scan adds the runs of the machines that are on; the machines' worker runs them
  const machineRuns = machineRunsOn({ daily: app.dailyTrack, library: app.library?.library, loop: app.library?.loops });
  const scan = operatorHourlyHandler(kit().db, mailer, () => NOW, app.comebackMail ? (o) => app.comebackMail!.run(o) : undefined, undefined,
    () => Object.keys(machineRuns ?? {}) as MachineName[]);
  const hourly = async (p: object) => {
    await scan(p);
    // (index.ts starts the machines' worker only when one is on)
    if (machineRuns) while (await runOnce(kit().db, { [MACHINES_JOB]: machinesRunHandler(machineRuns) })) { /* every run the scan added */ }
  };
  return { app, polar, hourly, machineRuns };
}
/** People of every age the machine mails (day 1, 3 and 7), each with a yes and a track they asked a change in. */
async function duePeople() {
  const { db, store } = kit();
  for (const [i, hours] of [30, 80, 200].entries()) {
    const made = new Date(NOW.getTime() - hours * HOUR);
    const u = (await db.query<{ id: string }>(`insert into users (email, created_at, mail_consent, mail_consent_at) values ($1, $2, true, $2) returning id`, [`due${i}@example.com`, made])).rows[0];
    await store.create(u.id, 'Tavern night', 's("bd sd")');
    await db.query('update projects set created_at = $2, updated_at = $2 where owner_id = $1', [u.id, made]);
    await db.query('update versions set created_at = $2 where project_id in (select id from projects where owner_id = $1)', [u.id, made]);
    await db.query(`insert into chat_entries (project_id, role, body, created_at) select id, 'user', '{"text":"x"}'::jsonb, $2 from projects where owner_id = $1`, [u.id, made]);
  }
}

const SETTINGS: [string, Record<string, string>][] = [
  ['nothing set (the release as it ships)', {}],
  ['everything set but the two switches', { SHAWARMA_COMEBACK_MAIL_SINCE: '2020-01-01T00:00:00Z', RESEND_WEBHOOK_SECRET: 'whsec_' + Buffer.from('x').toString('base64'), SHAWARMA_COUNTRY_HEADER: 'CF-IPCountry', SHAWARMA_DAILY_TRACK_PER_DAY: '3', SHAWARMA_DAILY_TRACK_USD: '1', SHAWARMA_LIBRARY_PER_DAY: '4', SHAWARMA_LIBRARY_USD: '1', SHAWARMA_LOOP_PACK_PER_DAY: '8', SHAWARMA_LOOP_PACK_USD: '1' }],
  ['the switches say something that is not "on"', { SHAWARMA_COMEBACK_MAIL: 'off', SHAWARMA_PRICE_SAR: 'yes', SHAWARMA_COUNTRY_HEADER: 'CF-IPCountry', RESEND_WEBHOOK_SECRET: 'whsec_' + Buffer.from('x').toString('base64'), SHAWARMA_DAILY_TRACK: 'true', SHAWARMA_LIBRARY: '1', SHAWARMA_LOOP_PACK: 'yes' }],
];

/**
 * Every switch on this base, in one table: its environment name, its setting on the Settings page
 * (appSettings/registry.ts), how the server reads it, what it must never write while off, and the public addresses
 * that must not exist while off. The first test below fails when a new on/off setting (or a raw `SHAWARMA_*=on`
 * read) appears in the server without a line here.
 */
const SWITCHES: { name: string; setting: SettingKey | null; on: () => boolean; empty: string[]; gone: string[]; room?: string }[] = [
  { name: 'SHAWARMA_COMEBACK_MAIL', setting: 'comebackMail', on: () => comebackConfig().on, empty: ["comeback_mail where kind not like 'weekly:%' and kind <> 'test_end'", 'laptop_links'], gone: [], room: 'M1' },
  { name: 'SHAWARMA_WEEKLY_MAIL', setting: 'weeklyMail', on: () => weeklyConfig().on, empty: ["comeback_mail where kind like 'weekly:%'"], gone: [], room: 'M1:weekly' },
  // one track a week by email (trackMail/): on by default, and the mail keys decide; the asks and the mails both stop
  { name: 'trackMail', setting: 'trackMail', on: () => trackMailConfig().on && Boolean(process.env.RESEND_API_KEY?.trim()), empty: ['mail_subscribers', 'mail_subscriber_sends'], gone: [] },
  { name: 'SHAWARMA_PRICE_SAR', setting: 'priceSar', on: () => sarAvailable().on, empty: [], gone: [] },
  { name: 'SHAWARMA_DAILY_TRACK', setting: 'dailyTrack', on: () => dailyConfig().on, empty: ['daily_tracks', 'daily_track_runs'], gone: ['/daily', '/api/daily', '/ar/daily'], room: 'M2' },
  { name: 'SHAWARMA_LIBRARY', setting: 'library', on: () => libraryConfig().on, empty: ["machine_tracks where kind = 'library'", "machine_runs where machine = 'library'", 'library_pages'], gone: ['/library/oud-hand-drums-wedding-video', '/ar/library/oud-hand-drums-wedding-video'], room: 'M4' },
  { name: 'SHAWARMA_MADE_FOR_YOU', setting: 'madeForYou', on: () => setting('madeForYou'), empty: [], gone: ['/made-for-you'] },
  // push: the key pair and the Settings switch (on by default: the keys decide, as before)
  { name: 'SHAWARMA_PUSH_PUBLIC_KEY', setting: 'pushMessages', on: () => pushOn(pushConfig()) && setting('pushMessages'), empty: ['push_events', 'push_subscriptions'], gone: [], room: 'M1:push' },
  { name: 'SHAWARMA_LOOP_PACK', setting: 'loopPack', on: () => loopConfig().on, empty: ["machine_tracks where kind = 'loop'", "machine_runs where machine = 'loop'", 'loop_packs'], gone: ['/loops/2026-12', '/loops/2026-12.zip'], room: 'M5' },
  // "Take this track": its Polar product and the Settings switch (on by default: the product decides, as before)
  { name: 'POLAR_PRODUCT_TRACK', setting: 'buyTrack', on: () => Boolean(process.env.POLAR_PRODUCT_TRACK?.trim()) && setting('buyTrack'), empty: ['track_purchases'], gone: [] },
  // the Game pass and the Season pass: the Settings switch (off by default) and their Polar products
  { name: 'POLAR_PRODUCT_GAME_PASS', setting: 'passes', on: () => setting('passes'), empty: ['pass_purchases', 'pass_tracks'], gone: [] },
];

test('the table names every switch the server reads as "on" (a new switch must be added to it)', () => {
  // every on/off setting of the Settings page has its line
  // (but a behaviour switch that makes, sends and shows nothing: "Keep the model per chat" only picks the reply's model)
  const BEHAVIOUR_ONLY = new Set(['routePin']);
  expect(SETTING_KEYS.filter((k) => REGISTRY[k].type === 'bool' && !BEHAVIOUR_ONLY.has(k)).sort()).toEqual(SWITCHES.map((x) => x.setting).filter(Boolean).sort());
  // and nothing reads an "on" switch straight from the environment any more (the registry reads them all), but the key pair
  const found = new Set<string>();
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const f = path.join(dir, e.name);
      if (e.isDirectory()) walk(f);
      else if (/\.ts$/.test(e.name) && !/\.test\.ts$/.test(e.name)) {
        const text = fs.readFileSync(f, 'utf8');
        for (const m of text.matchAll(/(SHAWARMA_[A-Z_]+)\?\.trim\(\)\.toLowerCase\(\) === 'on'/g)) found.add(m[1]);
        for (const m of text.matchAll(/configFrom\(env, '(SHAWARMA_[A-Z_]+)'/g)) found.add(m[1]);
        for (const m of text.matchAll(/env\.(SHAWARMA_[A-Z_]+_PUBLIC_KEY)\b/g)) found.add(m[1]);
      }
    }
  };
  walk(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
  expect([...found].sort()).toEqual(['SHAWARMA_PUSH_PUBLIC_KEY']);
  // the registry names each switch's old variable (the push switch and "Take this track" are new: the keys decide)
  for (const sw of SWITCHES) if (sw.setting && REGISTRY[sw.setting].env) expect(REGISTRY[sw.setting].env, sw.setting).toBe(sw.name);
});

for (const [name, env] of SETTINGS) describe(`both switches off: ${name}`, () => {
  beforeEach(() => { sent = []; for (const n of NAMES) delete process.env[n]; Object.assign(process.env, env); });

  test('every switch on this base, in one table: off reads as off; nothing is made, sent, spent or public, run after run', async () => {
    await duePeople();
    const { app, hourly, machineRuns } = boot();
    // no machine is on: no machines' worker is started at all (index.ts), so the switches off cost nothing
    expect(machineRuns).toBeNull();
    for (let i = 0; i < 3; i++) await hourly({});
    const admin = await signIn(app, { email: 'admin@example.com' });
    const room = await (await app.request('/api/admin/machines', { headers: { cookie: admin.cookie } })).json() as { rows: { id: string; sub?: string; state: string }[] };
    for (const sw of SWITCHES) {
      expect(sw.on(), sw.name).toBe(false);
      for (const t of sw.empty) expect((await kit().db.query(`select 1 from ${t}`)).rowCount, `${sw.name}: ${t}`).toBe(0);
      for (const url of sw.gone) expect((await app.request(url)).status, `${sw.name}: ${url}`).toBe(404);
      if (sw.room) {
        const [id, sub] = sw.room.split(':');
        expect(room.rows.find((r) => r.id === id && (r.sub ?? undefined) === sub)?.state, `${sw.name}: the room`).not.toBe('on');
      }
    }
    // nowhere links to them: the site's answer for its links, robots.txt's sitemaps, llms.txt, the empty library index
    // (no link to the daily page) and the daily page's own 404 (it points home, not to itself)
    expect(await (await app.request('/api/site/machines')).json()).toEqual({ daily: false, library: false });
    const robots = await (await app.request('/robots.txt')).text();
    expect(robots).toContain('/sitemap.xml');
    expect(robots).not.toMatch(/daily\/sitemap|library\/sitemap/);
    const llms = await (await app.request('/llms.txt')).text();
    expect(llms).toContain('/pricing.md');
    expect(llms).not.toMatch(/daily\.md|library\.md/);
    const make = await app.request('/make');
    expect(make.status).toBe(200);
    const makeHtml = await make.text();
    expect(makeHtml).toContain('<p>rest</p>');
    expect(makeHtml).not.toMatch(/href="\/(daily|library)"/);
    expect(make.headers.get('content-length')).toBe(String(Buffer.byteLength(makeHtml)));
    const index = await (await app.request('/library')).text();
    expect(index).not.toContain('/daily"');
    const missing = await app.request('/daily');
    expect(missing.status).toBe(404);
    expect(await missing.text()).not.toMatch(/href="[^"]*\/daily"/);
    // no machine run was even added (a switch off writes nothing, not even a job)
    expect((await kit().db.query(`select 1 from jobs where kind = '${MACHINES_JOB}'`)).rowCount).toBe(0);
    // together: no mail, no AI money, no alert, and the riyal price nowhere
    expect(sent).toEqual([]);
    expect((await kit().db.query('select 1 from usage_events')).rowCount).toBe(0);
    expect((await kit().db.query('select 1 from comeback_mail_alerts')).rowCount).toBe(0);
    expect(JSON.stringify(await (await app.request('/api/pricing', { headers: { 'cf-ipcountry': 'SA' } })).json())).not.toMatch(/SAR/i);
    expect(room.rows.filter((r) => r.state === 'on')).toEqual([]);
  });

  test('the environment reads as off', () => {
    expect(comebackConfig().on).toBe(false);
    expect(sarAvailable().on).toBe(false);
    expect(dailyConfig().on).toBe(false);
    expect(libraryConfig().on).toBe(false);
    expect(loopConfig().on).toBe(false);
  });

  test('the library and loop pack machines make nothing, spend nothing and publish nothing, run after run; nothing is public', async () => {
    const { app, hourly } = boot();
    for (let i = 0; i < 3; i++) await hourly({});
    for (const t of ['machine_tracks', 'machine_runs', 'library_pages', 'loop_packs', 'usage_events']) expect((await kit().db.query(`select 1 from ${t}`)).rowCount, t).toBe(0);
    expect((await kit().db.query(`select 1 from comeback_mail_alerts where key like 'library:%' or key like 'loop:%'`)).rowCount).toBe(0);
    expect((await app.request('/api/library')).status).toBe(200);
    expect((await (await app.request('/api/library')).json())).toEqual({ pages: [], packs: [] });
    expect((await app.request('/library/oud-hand-drums-wedding-video')).status).toBe(404);
    expect((await app.request('/loops/2026-11.zip')).status).toBe(404);
    const admin = await signIn(app, { email: 'admin@example.com' });
    expect(await (await app.request('/api/admin/library', { headers: { cookie: admin.cookie } })).json()).toMatchObject({ library: { on: false }, loops: { on: false } });
    const room = await (await app.request('/api/admin/machines', { headers: { cookie: admin.cookie } })).json();
    expect(room.rows.filter((r: { state: string }) => r.state === 'on').map((r: { id: string }) => r.id)).toEqual([]);
  });

  test('the daily track machine makes nothing, spends nothing and publishes nothing, run after run; the admin sees it off', async () => {
    const { app, hourly } = boot();
    for (let i = 0; i < 3; i++) await hourly({});
    for (const t of ['daily_tracks', 'daily_track_runs', 'usage_events']) expect((await kit().db.query(`select 1 from ${t}`)).rowCount, t).toBe(0);
    expect((await kit().db.query(`select 1 from comeback_mail_alerts where key like 'daily:%'`)).rowCount).toBe(0);
    expect((await app.request('/api/daily')).status).toBe(404);
    const admin = await signIn(app, { email: 'admin@example.com' });
    expect(await (await app.request('/api/admin/daily', { headers: { cookie: admin.cookie } })).json()).toMatchObject({ on: false });
  });

  test('the hourly job sends no come-back mail and writes nothing, run after run; the admin sees the machine off', async () => {
    await duePeople();
    const { app, hourly } = boot();
    for (let i = 0; i < 3; i++) await hourly({});
    expect(sent).toEqual([]);
    expect((await kit().db.query('select 1 from comeback_mail')).rowCount).toBe(0);
    expect((await kit().db.query('select 1 from comeback_mail_alerts')).rowCount).toBe(0);
    expect((await kit().db.query(`select 1 from email_log where kind like 'comeback%'`)).rowCount).toBe(0);
    expect((await kit().db.query(`select 1 from chat_entries where body ? 'offer'`)).rowCount).toBe(0);
    expect((await kit().db.query(`select 1 from laptop_links`)).rowCount).toBe(0);
    expect((await kit().db.query(`select 1 from usage_events`)).rowCount).toBe(0);
    // (the job still schedules itself for the next hour: the other emails of the scan go on)
    expect((await kit().db.query(`select 1 from jobs where kind = 'operator_hourly'`)).rowCount).toBeGreaterThan(0);
    const admin = await signIn(app, { email: 'admin@example.com' });
    const report = await (await app.request('/api/admin/comeback-mail', { headers: { cookie: admin.cookie } })).json();
    expect(report).toMatchObject({ on: false });
    expect(report.blocked).toBeUndefined();
    expect(report.kinds.every((k: { sent: number }) => k.sent === 0)).toBe(true);
  });

  test('nobody is offered riyals: not signed out, not signed in, not with any country header, and the payment provider\'s products are never read', async () => {
    const { app, polar } = boot();
    const headers = [{ 'cf-ipcountry': 'SA' }, { 'x-country': 'SA' }, { 'x-vercel-ip-country': 'SA' }, { 'accept-language': 'ar-SA' }, {}] as Record<string, string>[];
    for (const h of headers) {
      const pricing = await (await app.request('/api/pricing', { headers: h })).json();
      expect(pricing.local).toBeUndefined();
      expect(pricing.prices).toEqual({ month: 12, year: 120, currency: 'USD' });
      expect(JSON.stringify(pricing)).not.toMatch(/SAR/i);
    }
    const { cookie } = await signIn(app);
    for (const h of headers) {
      const me = await (await app.request('/api/me', { headers: { cookie, ...h } })).json();
      expect(me.billing.local).toBeUndefined();
      expect(me.billing.chargeUnknown).toBeUndefined();
      const status = await (await app.request('/api/billing/status', { headers: { cookie, ...h } })).json();
      expect(JSON.stringify(status)).not.toMatch(/SAR/i);
    }
    expect(polar.pricingReads).toEqual([]);
  });

  test('every checkout tells the payment provider "dollars", for a buyer in Saudi Arabia too; a page that asks for riyals gets none', async () => {
    const { app, polar } = boot();
    const { cookie } = await signIn(app, { email: 'buyer@example.com' });
    const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: { cookie, ...ORIGIN, 'content-type': 'application/json', 'cf-ipcountry': 'SA' }, body: JSON.stringify(body) });
    for (const body of [{ interval: 'month' }, { interval: 'year' }, { interval: 'month', plan: 'studio' }, { interval: 'year', plan: 'studio' }]) {
      const r = await post('/api/billing/checkout', body);
      expect(r.status, JSON.stringify(body)).toBe(200);
      expect(polar.checkouts.at(-1)).toMatchObject({ currency: 'usd' });
      expect(polar.checkouts.at(-1)).not.toHaveProperty('billingCountry');
    }
    const n = polar.checkouts.length;
    expect((await post('/api/billing/checkout', { interval: 'month', currency: 'SAR' })).status).toBe(409);
    expect(polar.checkouts).toHaveLength(n);
    // a top-up (paid Pro)
    const uid = (await kit().db.query<{ id: string }>('select id from users where email = $1', ['buyer@example.com'])).rows[0].id;
    await setSubscription(kit().db, uid, { plan: 'pro', status: 'active', start: new Date('2026-12-01T00:00:00Z'), end: new Date('2027-01-01T00:00:00Z') });
    for (const pack of ['10', '20']) {
      expect((await post('/api/billing/topup', { pack })).status).toBe(200);
      expect(polar.checkouts.at(-1)).toMatchObject({ currency: 'usd' });
    }
    expect((await post('/api/billing/topup', { pack: '10', currency: 'SAR' })).status).toBe(409);
  });
});
