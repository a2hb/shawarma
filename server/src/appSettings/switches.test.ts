// Every switch and limit moved to the Settings page behaves as before when nothing is saved (the old defaults, and the
// old environment values read the same way), and a saved value wins over the environment, at once, on and off.
import { afterEach, beforeAll, afterAll, beforeEach, describe, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { billingStatus } from '../billing/routes';
import { sarSwitchOn } from '../billing/localPrice';
import { FakePolarApi } from '../billing/polar';
import { resolveCompDailyCap, resolveTestDailyCap } from '../billing/plans';
import { dailyConfig } from '../daily/machine';
import { comebackConfig } from '../email/comeback';
import { weeklyConfig } from '../email/weekly';
import { pageFileFor } from '../http/appStatic';
import { createApp } from '../http/routes';
import { libraryConfig, loopConfig } from '../library/machine';
import { machinesMonthCap } from '../machines/budget';
import { anthropicLimitUsd, parseAdminEmails } from '../operator/admin';
import { houseEmails } from '../operator/funnel';
import { pushConfig } from '../push/config';
import { PushService } from '../push/service';
import { generateVapidKeys } from '../push/webpush';
import { renderConfigFromEnv } from '../render';
import { packConfigFromEnv } from '../render/partsPack';
import { useKit } from '../testkit';
import { SETTING_KEYS, SETTINGS, type SettingKey } from './registry';
import { appSettings, setting } from './store';

const kit = useKit();
const MOVED = SETTING_KEYS.map((k) => SETTINGS[k].env).filter(Boolean) as string[];
const OTHER = ['SHAWARMA_OWNER_EMAIL', 'POLAR_PRODUCT_TRACK', 'SHAWARMA_PUSH_PUBLIC_KEY', 'SHAWARMA_PUSH_PRIVATE_KEY'];
const before = Object.fromEntries([...MOVED, ...OTHER].map((n) => [n, process.env[n]]));
beforeEach(async () => {
  for (const n of [...MOVED, ...OTHER]) delete process.env[n];
  appSettings.attach(kit().db);
  await appSettings.refresh();
});
afterEach(() => {
  appSettings.detach();
  for (const [n, v] of Object.entries(before)) { if (v === undefined) delete process.env[n]; else process.env[n] = v; }
});
const save = (values: Partial<Record<SettingKey, unknown>>) => appSettings.set(values, 'boss@example.com');
const pack = () => packConfigFromEnv(renderConfigFromEnv()).dailyCap;

/** What the code reads, for every moved setting. */
const read = () => ({
  priceSar: sarSwitchOn(),
  madeForYou: pageFileFor('/made-for-you', false) !== '/site/404-switched-off',
  daily: dailyConfig(), library: libraryConfig(), loop: loopConfig(), machinesMonth: machinesMonthCap(),
  comeback: comebackConfig(), weekly: weeklyConfig().on,
  comp: resolveCompDailyCap(), test: resolveTestDailyCap(), anthropic: anthropicLimitUsd(), pack: pack(), dailyCap: setting('dailyCapUsd'),
  admins: [...parseAdminEmails()], house: [...houseEmails()],
});

test('nothing saved, nothing set: the old defaults, every one', () => {
  expect(read()).toEqual({
    priceSar: false, madeForYou: false,
    daily: { on: false, perDay: 2, capUsd: 0.15 }, library: { on: false, perDay: 2, capUsd: 0.15 }, loop: { on: false, perDay: 3, capUsd: 0.15 }, machinesMonth: 50,
    comeback: { on: false, since: new Date('2026-11-11T00:00:00Z'), versionDailyCapUsd: 0.25, resumeAfter: null }, weekly: false,
    comp: 2, test: 10, anthropic: 200, pack: 10, dailyCap: 5, admins: [], house: [],
  });
});

const ENV_ON: Record<string, string> = {
  SHAWARMA_PRICE_SAR: 'on', SHAWARMA_MADE_FOR_YOU: ' On ',
  SHAWARMA_DAILY_TRACK: 'on', SHAWARMA_DAILY_TRACK_PER_DAY: '9', SHAWARMA_DAILY_TRACK_USD: '0.5',
  SHAWARMA_LIBRARY: 'on', SHAWARMA_LIBRARY_PER_DAY: '4', SHAWARMA_LIBRARY_USD: '7',
  SHAWARMA_LOOP_PACK: 'on', SHAWARMA_LOOP_PACK_PER_DAY: '8', SHAWARMA_LOOP_PACK_USD: '1',
  SHAWARMA_MACHINES_MONTH_USD: '80', SHAWARMA_COMEBACK_MAIL: 'on', SHAWARMA_COMEBACK_MAIL_SINCE: '2026-11-15T06:00:00Z',
  SHAWARMA_COMEBACK_MAIL_RESUME_AFTER: '2026-11-20T00:00:00Z', SHAWARMA_COMEBACK_VERSION_DAILY_USD: '0.5', SHAWARMA_WEEKLY_MAIL: 'on',
  COMP_DAILY_CAP_USD: '3', TEST_DAILY_CAP_USD: '12', SHAWARMA_ANTHROPIC_LIMIT_USD: '300', SHAWARMA_PACK_DAILY: '4', SHAWARMA_DAILY_CAP_USD: '7',
  SHAWARMA_ADMIN_EMAILS: 'Boss@Example.com', SHAWARMA_HOUSE_EMAILS: 'test@example.com',
};
const ON_FROM_ENV = {
  priceSar: true, madeForYou: true,
  daily: { on: true, perDay: 5, capUsd: 0.5 }, library: { on: true, perDay: 4, capUsd: 2 }, loop: { on: true, perDay: 8, capUsd: 1 }, machinesMonth: 80,
  comeback: { on: true, since: new Date('2026-11-15T06:00:00Z'), versionDailyCapUsd: 0.5, resumeAfter: new Date('2026-11-20T00:00:00Z') }, weekly: true,
  comp: 3, test: 12, anthropic: 300, pack: 4, dailyCap: 7, admins: ['boss@example.com'], house: ['boss@example.com', 'test@example.com'],
};

test('nothing saved: the environment, read as before (only "on", numbers cut and rounded as the old code did)', () => {
  Object.assign(process.env, ENV_ON);
  expect(read()).toEqual(ON_FROM_ENV);
  // a word that is not "on" is off, as before
  Object.assign(process.env, { SHAWARMA_DAILY_TRACK: 'true', SHAWARMA_PRICE_SAR: 'yes', SHAWARMA_COMEBACK_MAIL: 'off', SHAWARMA_MADE_FOR_YOU: '1' });
  expect(read()).toMatchObject({ priceSar: false, madeForYou: false, daily: { on: false }, comeback: { on: false } });
});

test('saved values win over the environment, at once: everything off while the environment says on', async () => {
  Object.assign(process.env, ENV_ON);
  await save({ priceSar: false, madeForYou: false, dailyTrack: false, library: false, loopPack: false, comebackMail: false, weeklyMail: false });
  expect(read()).toMatchObject({ priceSar: false, madeForYou: false, daily: { on: false }, library: { on: false }, loop: { on: false }, comeback: { on: false }, weekly: false });
});

test('saved values win over the environment, at once: everything on and every limit changed with nothing in the environment', async () => {
  await save({
    priceSar: true, madeForYou: true, dailyTrack: true, dailyTrackPerDay: 4, dailyTrackUsd: 1, library: true, libraryPerDay: 6, libraryUsd: 0.3,
    loopPack: true, loopPackPerDay: 5, loopPackUsd: 0.2, machinesMonthUsd: 20, comebackMail: true, comebackMailSince: '2026-12-01',
    comebackMailResumeAfter: '2026-12-10', comebackVersionDailyUsd: 1, weeklyMail: true, compDailyCapUsd: 4, testDailyCapUsd: 15,
    anthropicLimitUsd: 250, partsPackPerDay: 3, dailyCapUsd: 9, adminEmails: ['a@x.io'], houseEmails: ['t@x.io'],
  });
  expect(read()).toEqual({
    priceSar: true, madeForYou: true,
    daily: { on: true, perDay: 4, capUsd: 1 }, library: { on: true, perDay: 6, capUsd: 0.3 }, loop: { on: true, perDay: 5, capUsd: 0.2 }, machinesMonth: 20,
    comeback: { on: true, since: new Date('2026-12-01T00:00:00Z'), versionDailyCapUsd: 1, resumeAfter: new Date('2026-12-10T00:00:00Z') }, weekly: true,
    comp: 4, test: 15, anthropic: 250, pack: 3, dailyCap: 9, admins: ['a@x.io'], house: ['a@x.io', 't@x.io'],
  });
});

describe('the two new switches, whose feature was on whenever its keys were set', () => {
  let oidc: DevOidc;
  beforeAll(async () => { oidc = await startTestOidc(); });
  afterAll(async () => { await oidc?.close(); });

  test('Push messages: on by default with the keys (as before), off when saved off: nothing would be sent', async () => {
    const k = generateVapidKeys();
    const config = pushConfig({ SHAWARMA_PUSH_PUBLIC_KEY: k.publicKey, SHAWARMA_PUSH_PRIVATE_KEY: k.privateKey }, 'https://shawarma.test');
    const push = new PushService({ db: kit().db, config, now: () => new Date() });
    expect(push.on).toBe(true);
    expect((await push.report()).why).toBeNull();
    await save({ pushMessages: false });
    expect(push.on).toBe(false);
    expect(push.publicKey).toBeNull();
    expect(await push.friendChanged({ ownerId: kit().owner.id, versionId: '00000000-0000-4000-8000-000000000001' })).toEqual({ claimed: false, why: 'off' });
    expect(await push.report()).toMatchObject({ on: false, why: 'switch-off' });
    // without the keys it stays off whatever the switch says
    await save({ pushMessages: true });
    expect(new PushService({ db: kit().db, config: pushConfig({}, ''), now: () => new Date() }).on).toBe(false);
  });

  test('Buy one track: offered with its product (as before), not offered and refused when saved off', async () => {
    const products = { month: 'prod_month', year: 'prod_year', track: 'prod_track' };
    const app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, products, polar: new FakePolarApi() }));
    const { cookie } = await signIn(app, { email: 'buyer@example.com' });
    const uid = (await kit().db.query<{ id: string }>('select id from users where email = $1', ['buyer@example.com'])).rows[0].id;
    expect((await billingStatus(kit().db, uid, new Date(), undefined, undefined, products)).trackOffer).toEqual({ priceUsd: 5 });
    await save({ buyTrack: false });
    expect((await billingStatus(kit().db, uid, new Date(), undefined, undefined, products)).trackOffer).toBeUndefined();
    const r = await app.request('/api/billing/track', { method: 'POST', headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ project: 'x' }) });
    expect(r.status).toBe(503);
    expect((await r.json()).code).toBe('track_off');
    // no product: never offered, whatever the switch says
    await save({ buyTrack: true });
    expect((await billingStatus(kit().db, uid, new Date(), undefined, undefined, { month: 'm', year: 'y' })).trackOffer).toBeUndefined();
  });

  test('Prices in riyals: saved on, the running server offers riyals to Saudi Arabia (Polar agreeing); saved off, dollars again', async () => {
    process.env.SHAWARMA_COUNTRY_HEADER = 'cf-ipcountry';
    try {
      const polar = new FakePolarApi();
      polar.pricing.set('prod_month', { prices: [{ currency: 'usd', amountCents: 1200, taxBehavior: null }, { currency: 'sar', amountCents: 4900, taxBehavior: 'inclusive' }], defaultTaxBehavior: null });
      const app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, polar }));
      const pricing = async () => JSON.stringify(await (await app.request('/api/pricing', { headers: { 'cf-ipcountry': 'SA' } })).json());
      expect(await pricing()).not.toMatch(/SAR/);
      expect(polar.pricingReads).toEqual([]);
      await save({ priceSar: true });
      await expect.poll(pricing).toMatch(/SAR/);
      await save({ priceSar: false });
      expect(await pricing()).not.toMatch(/SAR/);
    } finally { delete process.env.SHAWARMA_COUNTRY_HEADER; }
  });
});
