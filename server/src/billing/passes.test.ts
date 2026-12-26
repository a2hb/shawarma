// The Game pass and the Season pass (billing/passes.ts): off, nothing names them; on, what is shown is what is charged,
// the signed webhook alone opens them, once, and a refund closes them.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { exportRoom, projectLimit } from '../http/hosted';
import { createApp } from '../http/routes';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { appSettings } from '../appSettings/store';
import { useKit } from '../testkit';
import { checkAllowance } from './allowance';
import { loadBillingEnv } from './config';
import { fileRefusal, planGate, takeFile } from './entitlements';
import { FakePolarApi, type CheckoutInput } from './polar';
import { clearPassOfferStop, monthsLater, PASSES, passCredit, recordPass, refundPass } from './passes';
import { changesFor } from './plans';
import type { BillingStatus } from './routes';
import { signWebhook } from './signing';
import { setSubscription } from './testing';
import { chargeTopUps, topUpLeft } from './topups';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });

const products = { month: 'prod_month', year: 'prod_year', topup10: 'prod_t10', topup20: 'prod_t20', gamePass: 'prod_game', seasonPass: 'prod_season' };
const NOW = new Date('2026-12-23T10:00:00Z');
let polar: FakePolarApi;
let alerts: string[];
const honest = (i: CheckoutInput) => ({ currency: i.currency ?? 'usd', amount: i.productId === 'prod_game' ? 1900 : 2400, totalAmount: 0, taxBehavior: null });
function boot(p: Partial<typeof products> = products) {
  polar = new FakePolarApi();
  polar.checkoutMoney = honest;
  alerts = [];
  return createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, polar, products: { month: 'prod_month', year: 'prod_year', ...p } }, { alert: async (l: string) => { alerts.push(l); } }));
}
type App = ReturnType<typeof boot>;
const turn = (on: boolean) => appSettings.set({ passes: on }, 'boss@example.com');
beforeEach(async () => { appSettings.attach(kit().db); await appSettings.refresh(); await clearPassOfferStop(kit().db); });
afterEach(() => appSettings.detach());

const SECRET = () => hostedTestDeps(kit(), oidc.url).hosted!.webhookSecret;
let n = 0;
const deliver = async (app: App, type: string, data: object) => {
  const body = JSON.stringify({ type, timestamp: new Date().toISOString(), data });
  return (await app.request('/api/billing/polar/webhook', { method: 'POST', headers: { 'content-type': 'application/json', ...signWebhook(SECRET(), body, { id: `m${++n}_${Date.now()}` }) }, body })).status;
};
const order = (userId: string, id: string, product: string, cents: number, extra: object = {}) => ({
  id, status: 'paid', product_id: product, currency: 'usd', amount: cents, net_amount: cents, subtotal_amount: cents, tax_amount: 0, total_amount: cents,
  customer_id: `cus_${userId}`, customer: { id: `cus_${userId}`, external_id: userId }, ...extra,
});
async function person(app: App, email: string) {
  const { cookie } = await signIn(app, { email });
  const id = (await kit().db.query<{ id: string }>('select id from users where email = $1', [email])).rows[0].id;
  const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const status = async () => (await (await app.request('/api/billing/status', { headers: { cookie } })).json()) as BillingStatus;
  return { id, cookie, post, status };
}
const track = (owner: string, name: string) => kit().store.create(owner, name, 's("bd")').then(() => name);

describe('off (as it ships)', () => {
  test('nothing names a pass and nothing is sold, with the products set or the setting on alone', async () => {
    const all = boot();
    const u = await person(all, 'off@example.com');
    const said = async (app: App) => JSON.stringify([await (await app.request('/api/pricing')).json(), await (await app.request('/api/pricing', { headers: { 'x-ui-lang': 'ar' } })).json(), await u.status()]);
    expect(await said(all)).not.toMatch(/pass\b|Pass|باقة اللعبة|partsOpen|offers/);
    expect((await u.post('/api/billing/offer', { offer: 'game', amount: 19 })).status).toBe(503);
    expect(polar.checkouts).toEqual([]);
    // the setting on, no product: still nothing
    await turn(true);
    const none = boot({});
    expect(await said(none)).not.toMatch(/Pass|offers/);
    await turn(false);
  });
  test('the products are named by two settings of the environment', () => {
    const base = { POLAR_ACCESS_TOKEN: 'x', POLAR_WEBHOOK_SECRET: 'y', POLAR_PRODUCT_PRO_MONTHLY: 'm', POLAR_PRODUCT_PRO_YEARLY: 'yy', PUBLIC_URL: 'https://example.test' };
    expect(loadBillingEnv(base).products).toEqual({ month: 'm', year: 'yy' });
    expect(loadBillingEnv({ ...base, POLAR_PRODUCT_GAME_PASS: ' g ', POLAR_PRODUCT_SEASON_PASS: 's' }).products).toMatchObject({ gamePass: 'g', seasonPass: 's' });
  });
});

describe('on', () => {
  beforeEach(() => turn(true));
  afterEach(async () => { await turn(false); });

  test('/api/pricing has a card for each pass that has its product, in the reader\'s language; the changes it says are the ones it gives', async () => {
    const cards = async (app: App, l = 'en') => (await (await app.request('/api/pricing', { headers: { 'x-ui-lang': l } })).json()).offers;
    const app = boot();
    const en = await cards(app);
    expect(en.map((c: any) => [c.id, c.title, c.priceUsd])).toEqual([['game', 'Game pass', 19], ['season', 'Season pass', 24]]);
    expect(en[0].lines).toContain('60 changes in the chat');
    expect(en[0].lines[0]).toBe('Up to 12 tracks for one game');
    expect((await cards(app, 'ar'))[0].title).toBe('باقة اللعبة');
    expect(changesFor(passCredit('game'))).toBe(PASSES.game.changes);
    expect(changesFor(passCredit('season'))).toBe(PASSES.season.changes);
    expect((await cards(boot({ gamePass: 'prod_game' }))).map((c: any) => c.id)).toEqual(['game']);
  });

  test('the checkout charges the price on the card, in dollars; anything else is refused and stops the offer with one alert', async () => {
    const app = boot();
    const u = await person(app, 'buy@example.com');
    const ok = await u.post('/api/billing/offer', { offer: 'game', amount: 19 });
    expect(ok.status).toBe(200);
    expect(polar.checkouts.at(-1)).toMatchObject({ productId: 'prod_game', currency: 'usd', externalCustomerId: u.id, allowDiscountCodes: false });
    expect((await u.post('/api/billing/offer', { offer: 'game', amount: 9 })).status).toBe(409);
    expect((await u.post('/api/billing/offer', { offer: 'gold', amount: 19 })).status).toBe(503);
    polar.checkoutMoney = () => ({ currency: 'usd', amount: 2500 });
    expect((await u.post('/api/billing/offer', { offer: 'game', amount: 19 })).status).toBe(409);
    expect((await u.post('/api/billing/offer', { offer: 'game', amount: 19 })).status).toBe(503);
    expect(alerts.filter((a) => a.includes('pass-offer on'))).toHaveLength(1);
    expect((await (await app.request('/api/pricing')).json()).offers).toBeUndefined();
  });

  test('a paid Game pass: once per order, 60 changes and every file of its tracks; a refund closes it', async () => {
    const app = boot();
    const u = await person(app, 'game@example.com');
    await track(u.id, 'one');
    expect(await fileRefusal(kit().db, u.id, 'layers', { slug: 'one' })).not.toBeNull();
    expect(await deliver(app, 'order.paid', order(u.id, 'o1', 'prod_game', 1900))).toBe(200);
    expect(await deliver(app, 'order.paid', order(u.id, 'o1', 'prod_game', 1900))).toBe(200);
    expect((await kit().db.query('select 1 from pass_purchases where user_id = $1', [u.id])).rowCount).toBe(1);
    expect(await topUpLeft(kit().db, u.id)).toBeCloseTo(7.2);
    expect(await u.status()).toMatchObject({ plan: 'free', topUpLeftChanges: 60, partsOpen: ['one'], tracksTaken: ['one'] });
    const gate = await planGate(kit().db, u.id, { slug: 'one' });
    expect(gate).toMatchObject({ plan: 'free', via: 'pass', use: 'track', credit: 'optional', mp3: null, files: { mp3: true, wav: true, ogg: true, layers: true, parts: true } });
    // with no track named it opens nothing by itself, and another person's track is not covered
    expect((await planGate(kit().db, u.id)).via).toBe('free');
    expect(alerts).toEqual([]);

    expect(await deliver(app, 'order.refunded', order(u.id, 'o1', 'prod_game', 1900, { status: 'refunded', refunded_amount: 1900 }))).toBe(200);
    expect(await topUpLeft(kit().db, u.id)).toBe(0);
    expect((await planGate(kit().db, u.id, { slug: 'one' })).via).toBe('free');
    expect((await u.status()).partsOpen).toBeUndefined();
    expect((await exportRoom(kit().db, u.id)).bytes).toBeLessThan(200 * 1024 ** 2);
  });

  test('a refund that arrives before its paid order: nothing opens after it', async () => {
    const app = boot();
    const u = await person(app, 'early@example.com');
    await refundPass(kit().db, { userId: u.id, orderId: 'e1', kind: 'game', order: order(u.id, 'e1', 'prod_game', 1900, { status: 'refunded' }) });
    expect(await recordPass(kit().db, { userId: u.id, orderId: 'e1', kind: 'game', order: order(u.id, 'e1', 'prod_game', 1900) })).toBe(false);
    expect(await topUpLeft(kit().db, u.id)).toBe(0);
  });

  test('12 tracks and no more: a track takes its place with its first file and keeps it; downloads at once never pass 12', async () => {
    const { db } = kit();
    const u = await person(boot(), 'twelve@example.com');
    await recordPass(db, { userId: u.id, orderId: 't1', kind: 'game', order: order(u.id, 't1', 'prod_game', 1900) });
    // room for them on Free: its 3 tracks and the pass's 12, and Pro's storage for their files
    expect((await exportRoom(db, u.id)).bytes).toBe(1024 ** 3);
    for (let i = 1; i <= 14; i++) await track(u.id, `t-${i}`);
    expect(await projectLimit(db, u.id)).toBeNull();
    await track(u.id, 't-15');
    expect((await projectLimit(db, u.id))?.error).toContain('You have 15 projects');
    const got = await Promise.all(Array.from({ length: 14 }, (_, i) => takeFile(db, u.id, 'wav', { slug: `t-${i + 1}` })));
    expect(got.filter((g) => g.ok)).toHaveLength(12);
    expect((await db.query('select 1 from pass_tracks')).rowCount).toBeGreaterThanOrEqual(12);
    const out = got.findIndex((g) => !g.ok);
    const inn = got.findIndex((g) => g.ok);
    expect((await planGate(db, u.id, { slug: `t-${out + 1}` })).via).toBe('free');
    // the same track again takes no second place, and a deleted track's place stays used
    expect((await takeFile(db, u.id, 'parts', { slug: `t-${inn + 1}` })).ok).toBe(true);
    await db.query('delete from projects where owner_id = $1 and slug = $2', [u.id, `t-${inn + 1}`]);
    expect((await takeFile(db, u.id, 'wav', { slug: `t-${out + 1}` })).ok).toBe(false);
    // a file that did not land after all gives the place back
    const second = await person(boot(), 'undo@example.com');
    await recordPass(db, { userId: second.id, orderId: 't2', kind: 'game', order: order(second.id, 't2', 'prod_game', 1900) });
    await track(second.id, 'undo');
    const taken = await takeFile(db, second.id, 'wav', { slug: 'undo' });
    if (taken.ok) await taken.undo();
    expect((await db.query('select 1 from pass_tracks t join pass_purchases p on p.id = t.pass_id where p.user_id = $1', [second.id])).rowCount).toBe(0);
  });

  test('the Season pass: 80 changes that end after 6 months, spent before a top-up; no files', async () => {
    const { db } = kit();
    const u = await person(boot(), 'season@example.com');
    await db.query(`insert into topups (user_id, polar_order_id, pack, price_usd, credit_usd, created_at) values ($1, 'tu1', '10', 10, 5, $2)`, [u.id, new Date(NOW.getTime() - 1000)]);
    await recordPass(db, { userId: u.id, orderId: 's1', kind: 'season', order: order(u.id, 's1', 'prod_season', 2400), now: NOW });
    await track(u.id, 'one');
    expect((await planGate(db, u.id, { slug: 'one' })).via).toBe('free');
    expect(await topUpLeft(db, u.id, NOW)).toBeCloseTo(14.6);
    await chargeTopUps(db, u.id, 1, NOW, { bought: true });
    expect((await db.query('select pack, used_usd::float8 as used from topups where user_id = $1 order by pack', [u.id])).rows).toEqual([{ pack: '10', used: 0 }, { pack: 'season', used: 1 }]);
    const after = new Date('2027-06-23T10:00:01Z');
    expect(await topUpLeft(db, u.id, new Date('2027-06-23T09:59:59Z'))).toBeCloseTo(13.6);
    expect(await topUpLeft(db, u.id, after)).toBeCloseTo(5);
    expect((await checkAllowance(db, u.id, after)).topUpLeftUsd).toBeCloseTo(5);
    expect(monthsLater(new Date('2026-08-31T00:00:00Z'), 6).toISOString()).toBe('2027-02-28T00:00:00.000Z');
  });

  test('someone on Pro keeps Pro\'s own rule and allowance beside a pass', async () => {
    const { db } = kit();
    const u = await person(boot(), 'pro@example.com');
    const t = new Date();
    await setSubscription(db, u.id, { plan: 'pro', status: 'active', start: t, end: new Date(t.getTime() + 30 * 864e5) });
    await recordPass(db, { userId: u.id, orderId: 'p1', kind: 'game', order: order(u.id, 'p1', 'prod_game', 1900) });
    await track(u.id, 'one');
    expect(await planGate(db, u.id, { slug: 'one' })).toMatchObject({ via: 'plan', use: 'pro' });
    expect((await db.query('select 1 from pass_tracks t join pass_purchases p on p.id = t.pass_id where p.user_id = $1', [u.id])).rowCount).toBe(0);
    const a = await checkAllowance(db, u.id, t);
    expect(a).toMatchObject({ plan: 'pro', allowanceUsd: 6, bought: false });
  });
});
