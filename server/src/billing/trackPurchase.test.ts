// "Take this track with you": one payment unlocks the WAV and MP3 download of ONE track of ONE account. The config
// and the two prices, who is offered which currency, the checkout (the track's id rides along, and the price shown
// is the price charged or nobody is sent to pay), and the webhook: unlock, replay, refund, a second order, the
// receipts, the data export, the admin report. Nothing but the signed webhook unlocks.
import { Hono } from 'hono';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { accountData } from '../accounts';
import type { AppEnv, SessionUser } from '../auth/context';
import { createTestDb, type TestDb } from '../db/testing';
import { canExportSong, songExportLimit } from '../http/hosted';
import { spendReport, userDetail } from '../operator/admin';
import { loadBillingEnv } from './config';
import { createSarGuard, SAR_PRICES, type SarGuard } from './localPrice';
import { FakePolarApi, type CheckoutInput, type ProductPricing } from './polar';
import { registerBilling, type BillingStatus } from './routes';
import { signWebhook } from './signing';
import { createUser, setSubscription } from './testing';
import { clearTrackOfferStop, orderMatchesShown, orderMoney, ownsTrack, purgeUnpaidTrackCheckouts, TRACK_PRICE_USD, trackReceipts, usdCheckoutMatches } from './trackPurchase';
import { handlePolarWebhook } from './webhook';

const SECRET = 'whsec_' + Buffer.from('test-webhook-secret-0123456789').toString('base64');
const products = { month: 'prod_month', year: 'prod_year', topup10: 'prod_t10', topup20: 'prod_t20', track: 'prod_track' };
const NOW = new Date('2026-11-10T12:00:00Z');
const withSar = (usd: number, sar: number): ProductPricing =>
  ({ prices: [{ currency: 'usd', amountCents: usd, taxBehavior: null }, { currency: 'sar', amountCents: sar * 100, taxBehavior: 'inclusive' }], defaultTaxBehavior: null });
/** A Polar that charges what a real one would for the track product: SAR 19 with tax inside when asked for riyals, else $5 before tax. */
const honest = (i: CheckoutInput) => (i.currency === 'sar'
  ? { currency: 'sar', amount: 1900, netAmount: 1652, taxAmount: 248, totalAmount: 1900, taxBehavior: 'inclusive' }
  : { currency: 'usd', amount: 500, totalAmount: 500, taxBehavior: null });

let t: TestDb;
let polar: FakePolarApi;
let user: SessionUser;
let app: Hono<AppEnv>;
let guard: SarGuard | undefined;
let alerts: string[];
const HEADER_BEFORE = process.env.SHAWARMA_COUNTRY_HEADER;
beforeAll(async () => { process.env.SHAWARMA_COUNTRY_HEADER = 'cf-ipcountry'; t = await createTestDb(); });
afterAll(async () => { if (HEADER_BEFORE === undefined) delete process.env.SHAWARMA_COUNTRY_HEADER; else process.env.SHAWARMA_COUNTRY_HEADER = HEADER_BEFORE; await t?.drop(); });

beforeEach(async () => { await t.db.query('truncate users cascade'); await t.db.query('delete from offer_stops'); });

async function start(o: { sar?: boolean; track?: boolean } = {}) {
  polar = new FakePolarApi();
  polar.pricing.set('prod_track', withSar(500, 19));
  polar.pricing.set('prod_month', withSar(1200, 49));
  polar.checkoutMoney = honest;
  alerts = [];
  const email = `u${Math.random().toString(36).slice(2)}@example.com`;
  user = { id: await createUser(t.db, email), email, name: 'Test', avatarUrl: null };
  app = new Hono<AppEnv>();
  app.use('/api/*', async (c, next) => { if (c.req.path !== '/api/billing/polar/webhook') c.set('user', user); await next(); });
  const p = o.track === false ? { month: products.month, year: products.year } : products;
  guard = o.sar ? createSarGuard({ on: true, polar, products: p, prices: SAR_PRICES, alert: (m) => alerts.push(m) }) : undefined;
  await guard?.refresh();
  registerBilling(app, { db: t.db, polar, webhookSecret: SECRET, products: p, publicUrl: 'http://localhost:5173', now: () => NOW, alert: (m) => alerts.push(m), ...(guard ? { sar: guard } : {}) });
}
/** A live track of `owner` (default: the signed-in person): its id and its address in the app. */
async function track(name = 'Tavern night', owner = user.id) {
  const slug = name.toLowerCase().replace(/\s+/g, '-');
  const r = await t.db.query<{ id: string }>('insert into projects (owner_id, slug, name, code) values ($1, $2, $3, $4) returning id', [owner, slug, name, 's("bd")']);
  return { id: r.rows[0].id, slug };
}
const post = (path: string, body: unknown, country?: string) => app.request(path, {
  method: 'POST', headers: { 'content-type': 'application/json', ...(country ? { 'cf-ipcountry': country } : {}) }, body: JSON.stringify(body),
});
const status = async (country?: string) => (await (await app.request('/api/billing/status', { headers: country ? { 'cf-ipcountry': country } : {} })).json()) as BillingStatus;
let n = 0;
/** One webhook delivery through the real route: signed, with its own delivery id unless `id` repeats one. */
async function deliver(type: string, data: Record<string, unknown>, id = `msg_${++n}_${Date.now()}`) {
  const body = JSON.stringify({ type, timestamp: new Date().toISOString(), data });
  const res = await app.request('/api/billing/polar/webhook', { method: 'POST', headers: { 'content-type': 'application/json', ...signWebhook(SECRET, body, { id }) }, body });
  return res.status;
}
/** The order Polar sends for a paid checkout: its metadata and checkout id as the checkout had them. */
const orderFor = (co: CheckoutInput & { id: string }, id: string, extra: Record<string, unknown> = {}) => ({
  id, status: 'paid', product_id: co.productId, checkout_id: co.id, metadata: co.metadata ?? {},
  currency: co.currency ?? 'usd', amount: co.currency === 'sar' ? 1900 : 500, net_amount: co.currency === 'sar' ? 1652 : 500, tax_amount: co.currency === 'sar' ? 248 : 0, total_amount: co.currency === 'sar' ? 1900 : 500,
  customer_id: 'cus_t', customer: { id: 'cus_t', external_id: co.externalCustomerId }, ...extra,
});
/** Opens a checkout for the track as the app does, then delivers its paid order. */
async function buy(slug: string, orderId: string, o: { currency?: 'SAR'; country?: string } = {}) {
  const res = await post('/api/billing/track', { project: slug, ...(o.currency ? { currency: o.currency } : {}) }, o.country);
  expect(res.status).toBe(200);
  const co = polar.checkouts.at(-1)!;
  expect(await deliver('order.paid', orderFor(co, orderId))).toBe(200);
  return co;
}

describe('the config and the two prices', () => {
  const base = { POLAR_ACCESS_TOKEN: 'x', POLAR_WEBHOOK_SECRET: 'y', POLAR_PRODUCT_PRO_MONTHLY: 'm', POLAR_PRODUCT_PRO_YEARLY: 'yy', PUBLIC_URL: 'https://example.test' };
  test('POLAR_PRODUCT_TRACK names the one-time product; without it there is none', () => {
    expect(loadBillingEnv({ ...base, POLAR_PRODUCT_TRACK: ' prod_x ' }).products.track).toBe('prod_x');
    expect(loadBillingEnv(base).products.track).toBeUndefined();
    expect(loadBillingEnv({ ...base, POLAR_PRODUCT_TRACK: '  ' }).products.track).toBeUndefined();
  });
  test('$5 once, and SAR 19 once with VAT inside (the study\'s prices; the fee floor is $5)', () => {
    expect(TRACK_PRICE_USD).toBe(5);
    expect(SAR_PRICES.track).toBe(19);
  });
  test('a dollar checkout matches only when Polar says US dollars and exactly the price', () => {
    expect(usdCheckoutMatches({ currency: 'usd', amount: 500 }, 5)).toEqual({ ok: true });
    expect(usdCheckoutMatches({ currency: 'USD', amount: 500, totalAmount: 575 }, 5)).toEqual({ ok: true });   // tax on top of a dollar price
    expect(usdCheckoutMatches({ currency: 'usd', amount: 700 }, 5).ok).toBe(false);
    expect(usdCheckoutMatches({ currency: 'sar', amount: 500 }, 5).ok).toBe(false);
    expect(usdCheckoutMatches({ currency: 'usd' }, 5).ok).toBe(false);
    expect(usdCheckoutMatches({}, 5).ok).toBe(false);
  });
  test('an order\'s money: the total with tax, and the price before tax (net, else subtotal; none when the order names neither)', () => {
    expect(orderMoney({ currency: 'USD', total_amount: 575, net_amount: 500, subtotal_amount: 500 })).toEqual({ currency: 'usd', amount: 575, subtotal: 500 });
    expect(orderMoney({ currency: 'sar', total_amount: 1900, subtotal_amount: 1652 })).toEqual({ currency: 'sar', amount: 1900, subtotal: 1652 });
    expect(orderMoney({ currency: 'usd', total_amount: 575 })).toEqual({ currency: 'usd', amount: 575, subtotal: null });
  });
  test('an order is compared with the price its checkout showed', () => {
    expect(orderMatchesShown({ currency: 'sar', total_amount: 1900, net_amount: 1652 }, { currency: 'sar', amount: 1900 }).ok).toBe(true);
    expect(orderMatchesShown({ currency: 'usd', total_amount: 575, net_amount: 500 }, { currency: 'usd', amount: 500 }).ok).toBe(true);
    expect(orderMatchesShown({ currency: 'sar', total_amount: 1900 }, { currency: 'usd', amount: 500 }).ok).toBe(false);
    expect(orderMatchesShown({ currency: 'usd', total_amount: 900, net_amount: 900 }, { currency: 'usd', amount: 500 }).ok).toBe(false);
    expect(orderMatchesShown({}, { currency: 'usd', amount: 500 }).ok).toBe(true);
  });
});

describe('the product is not set up: exactly as before', () => {
  beforeEach(() => start({ track: false, sar: true }));
  test('no offer in the status, and the checkout says it is not available', async () => {
    const s = await status('SA');
    expect(s.trackOffer).toBeUndefined();
    expect(s.tracksTaken).toBeUndefined();
    expect(s.local?.amounts.track).toBeUndefined();
    const { slug } = await track();
    const res = await post('/api/billing/track', { project: slug });
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe('track_off');
    expect(polar.checkouts).toHaveLength(0);
  });
});

describe('who is offered which price', () => {
  test('dollars for everyone while the riyal switch is off', async () => {
    await start();
    expect((await status('SA')).trackOffer).toEqual({ priceUsd: 5 });
    expect((await status('SA')).local).toBeUndefined();
  });
  test('riyals only for a visitor in Saudi Arabia, and only while Polar\'s product has SAR 19 with tax inside', async () => {
    await start({ sar: true });
    expect((await status('SA')).local?.amounts.track).toBe(19);
    expect((await status('SA')).trackOffer).toEqual({ priceUsd: 5 });
    expect((await status('AE')).local).toBeUndefined();
    expect((await status()).local).toBeUndefined();
    // Polar's product has another riyal price: dollars, and one alert
    polar.pricing.set('prod_track', withSar(500, 25));
    await guard!.refresh();
    expect((await status('SA')).local?.amounts.track).toBeUndefined();
    expect(alerts.join('\n')).toMatch(/SAR price for track is not shown/);
  });
});

describe('the checkout', () => {
  beforeEach(() => start({ sar: true }));

  test('dollars: the one-time product, in US dollars, with the track\'s id as metadata, back to the app with the track named', async () => {
    const { id, slug } = await track();
    const res = await post('/api/billing/track', { project: slug, currency: 'USD', amount: 5, returnTo: '/ar' });
    expect(res.status).toBe(200);
    expect((await res.json()).url).toMatch(/^https:\/\/fake-polar\.test\/checkout\//);
    expect(polar.checkouts).toHaveLength(1);
    const co = polar.checkouts[0];
    expect(co).toMatchObject({ productId: 'prod_track', externalCustomerId: user.id, customerEmail: user.email, currency: 'usd', allowDiscountCodes: false, metadata: { kind: 'track', track_id: id } });
    expect(co.billingCountry).toBeUndefined();
    expect(co.successUrl).toBe(`http://localhost:5173/ar?took=${slug}`);
    // the server remembers which track the checkout was for
    expect((await t.db.query('select user_id, project_id, currency, amount from track_checkouts where checkout_id = $1', [co.id])).rows).toEqual([{ user_id: user.id, project_id: id, currency: 'usd', amount: 500 }]);
    // opening a checkout unlocks nothing
    expect(await ownsTrack(t.db, user.id, id)).toBe(false);
    expect(await canExportSong(t.db, user.id, NOW, slug)).toBe(false);
  });

  test('riyals: a visitor in Saudi Arabia who was shown SAR 19 is charged SAR 19', async () => {
    const { slug } = await track();
    const res = await post('/api/billing/track', { project: slug, currency: 'SAR', amount: 19 }, 'SA');
    expect(res.status).toBe(200);
    expect(polar.checkouts[0]).toMatchObject({ productId: 'prod_track', currency: 'sar', billingCountry: 'SA' });
    expect((await t.db.query('select currency, amount from track_checkouts')).rows.at(-1)).toEqual({ currency: 'sar', amount: 1900 });
  });

  test('riyals asked from elsewhere, or with the riyal price not on offer: refused, no checkout', async () => {
    const { slug } = await track();
    for (const country of ['AE', undefined]) {
      const res = await post('/api/billing/track', { project: slug, currency: 'SAR' }, country);
      expect(res.status).toBe(409);
      expect((await res.json()).code).toBe('price_changed');
    }
    expect(polar.checkouts).toHaveLength(0);
  });

  test('the page showed an amount this server does not charge: refused, no checkout', async () => {
    const { slug } = await track();
    expect((await post('/api/billing/track', { project: slug, amount: 3 })).status).toBe(409);
    expect((await post('/api/billing/track', { project: slug, currency: 'SAR', amount: 5 }, 'SA')).status).toBe(409);
    expect(polar.checkouts).toHaveLength(0);
  });

  test('Polar would charge another dollar amount: the buyer is not sent there, the offer stops, the operator is told', async () => {
    const { slug } = await track();
    polar.checkoutMoney = { currency: 'usd', amount: 700, totalAmount: 700 };
    const res = await post('/api/billing/track', { project: slug });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'price_changed' });
    expect(alerts.join('\n')).toMatch(/"Take this track" is not offered: a checkout did not match \$5 \(amount 7\)/);
    expect((await status()).trackOffer).toBeUndefined();
    expect((await t.db.query('select 1 from track_checkouts')).rowCount).toBe(0);
    // and it stays stopped, also for a Polar that is right again (until the owner clears the stop)
    polar.checkoutMoney = honest;
    expect((await post('/api/billing/track', { project: slug })).status).toBe(503);
    const second = new Hono<AppEnv>();
    second.use('/api/*', async (c, next) => { c.set('user', user); await next(); });
    registerBilling(second, { db: t.db, polar, webhookSecret: SECRET, products, publicUrl: 'http://localhost:5173', now: () => NOW, alert: (m) => alerts.push(m) });
    const viaSecond = await second.request('/api/billing/track', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: slug }) });
    expect(viaSecond.status).toBe(503);
    expect((await (await second.request('/api/billing/status')).json()).trackOffer).toBeUndefined();
    polar.checkoutMoney = { currency: 'usd', amount: 700, totalAmount: 700 };
    expect(alerts.filter((a) => /"Take this track" is not offered/.test(a))).toHaveLength(1);
    expect((await t.db.query(`select offer from offer_stops`)).rows).toEqual([{ offer: 'track' }]);
    // the owner fixed the price and clears the stop: offered again on both servers
    expect(await clearTrackOfferStop(t.db)).toBe(true);
    polar.checkoutMoney = honest;
    expect((await status()).trackOffer).toEqual({ priceUsd: TRACK_PRICE_USD });
    expect((await (await second.request('/api/billing/status')).json()).trackOffer).toEqual({ priceUsd: TRACK_PRICE_USD });
  });

  test('Polar would charge riyals with tax on top: not sent there, riyals stop for the track, dollars stay', async () => {
    const { slug } = await track();
    polar.checkoutMoney = { currency: 'sar', amount: 1900, totalAmount: 2185, taxBehavior: 'exclusive' };
    const res = await post('/api/billing/track', { project: slug, currency: 'SAR' }, 'SA');
    expect(res.status).toBe(409);
    expect(alerts.join('\n')).toMatch(/SAR price for track is not shown: a checkout did not match/);
    const s = await status('SA');
    expect(s.local?.amounts.track).toBeUndefined();
    expect(s.trackOffer).toEqual({ priceUsd: 5 });
  });

  test('a Polar that does not say what it charges is not trusted', async () => {
    const { slug } = await track();
    polar.checkoutMoney = {};
    expect((await post('/api/billing/track', { project: slug })).status).toBe(409);
  });

  test('only a live track of this account: not another person\'s, not one in the trash, not a made-up one', async () => {
    const other = await createUser(t.db, `o${Math.random().toString(36).slice(2)}@example.com`);
    const theirs = await track('Their track', other);
    const mine = await track('Gone');
    await t.db.query('update projects set trashed_at = now() where id = $1', [mine.id]);
    for (const project of [theirs.slug, mine.slug, 'nothing-here']) {
      const res = await post('/api/billing/track', { project });
      expect(res.status, project).toBe(404);
    }
    expect((await post('/api/billing/track', {})).status).toBe(400);
    expect((await post('/api/billing/track', { project: 'x', extra: 1 })).status).toBe(400);
    expect(polar.checkouts).toHaveLength(0);
  });

  test('Pro (and its trial) can download already: nothing to buy', async () => {
    const { slug } = await track();
    await setSubscription(t.db, user.id, { plan: 'pro', status: 'active', start: new Date(NOW.getTime() - 864e5), end: new Date(NOW.getTime() + 29 * 864e5) });
    const res = await post('/api/billing/track', { project: slug });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('not_needed');
    expect(polar.checkouts).toHaveLength(0);
  });

  test('Polar is down: a plain message, nothing stored', async () => {
    const { slug } = await track();
    polar.failNext = new Error('boom');
    expect((await post('/api/billing/track', { project: slug })).status).toBe(502);
    expect((await t.db.query('select 1 from track_checkouts')).rowCount).toBe(0);
  });
});

describe('the paid order unlocks that track, for that account, for good', () => {
  beforeEach(() => start({ sar: true }));

  test('paid: recorded once, the download opens for this track only, and the status names it', async () => {
    const a = await track('Tavern night');
    const b = await track('Rainy lofi');
    expect((await songExportLimit(t.db, user.id, NOW, a.slug, 'wav'))?.code).toBe('pro_export');
    await buy(a.slug, 'ord_1', { currency: 'SAR', country: 'SA' });
    expect((await t.db.query('select user_id, project_id, track_name, currency, amount, refunded_at, extra from track_purchases')).rows)
      .toEqual([{ user_id: user.id, project_id: a.id, track_name: 'Tavern night', currency: 'sar', amount: 1900, refunded_at: null, extra: false }]);
    expect(await songExportLimit(t.db, user.id, NOW, a.slug, 'wav')).toBeNull();
    // a second track is still behind the wall; the plan did not change; nothing else was given
    expect((await songExportLimit(t.db, user.id, NOW, b.slug, 'wav'))?.code).toBe('pro_export');
    expect(await canExportSong(t.db, user.id, NOW)).toBe(false);
    const s = await status();
    expect(s.plan).toBe('free');
    expect(s.tracksTaken).toEqual([a.slug]);
    expect(s.topUpLeftUsd).toBe(0);
    expect(alerts).toEqual([]);
  });

  test('later versions of the track, and a new name for it, stay unlocked; a copy is a new track and is not', async () => {
    const a = await track('Tavern night');
    await buy(a.slug, 'ord_v');
    await t.db.query(`insert into versions (project_id, seq, code, source) values ($1, 2, 's("hh")', 'ai')`, [a.id]);
    await t.db.query(`update projects set slug = 'tavern-morning', name = 'Tavern morning' where id = $1`, [a.id]);
    expect(await canExportSong(t.db, user.id, NOW, 'tavern-morning')).toBe(true);
    expect((await status()).tracksTaken).toEqual(['tavern-morning']);
    const copy = await track('Tavern night copy');
    expect(await canExportSong(t.db, user.id, NOW, copy.slug)).toBe(false);
    // the old address, taken by another track of the same person: not unlocked
    const reused = await track('Tavern night');
    expect(await canExportSong(t.db, user.id, NOW, reused.slug)).toBe(false);
  });

  test('another account with a track of the same address (a remix, a shared copy) is not unlocked', async () => {
    const a = await track('Tavern night');
    await buy(a.slug, 'ord_o');
    const other = await createUser(t.db, `o${Math.random().toString(36).slice(2)}@example.com`);
    const theirs = await track('Tavern night', other);
    expect(await canExportSong(t.db, other, NOW, theirs.slug)).toBe(false);
    expect(await ownsTrack(t.db, other, a.id)).toBe(false);
  });

  test('the same order delivered again (a new delivery id), and the same delivery retried: one purchase', async () => {
    const a = await track();
    const co = await buy(a.slug, 'ord_r');
    expect(await deliver('order.paid', orderFor(co, 'ord_r'))).toBe(200);
    expect(await deliver('order.paid', orderFor(co, 'ord_r'), 'msg_same')).toBe(200);
    expect(await deliver('order.paid', orderFor(co, 'ord_r'), 'msg_same')).toBe(200);
    expect((await t.db.query('select count(*)::int as n from track_purchases')).rows[0].n).toBe(1);
    expect(alerts).toEqual([]);
  });

  test('no webhook, no unlock: a forged delivery is refused, and the return address alone changes nothing', async () => {
    const a = await track();
    await post('/api/billing/track', { project: a.slug });
    const co = polar.checkouts[0];
    const body = JSON.stringify({ type: 'order.paid', timestamp: new Date().toISOString(), data: orderFor(co, 'ord_f') });
    const forged = await app.request('/api/billing/polar/webhook', { method: 'POST', headers: { 'content-type': 'application/json', ...signWebhook('whsec_' + Buffer.from('another-secret-000000000000000').toString('base64'), body) }, body });
    expect(forged.status).toBe(403);
    expect((await status()).tracksTaken).toBeUndefined();
    expect(await canExportSong(t.db, user.id, NOW, a.slug)).toBe(false);
  });

  test('the order carries no metadata: the checkout this server opened names the track', async () => {
    const a = await track();
    await post('/api/billing/track', { project: a.slug });
    const co = polar.checkouts[0];
    expect(await deliver('order.paid', orderFor({ ...co, metadata: undefined }, 'ord_m'))).toBe(200);
    expect(await ownsTrack(t.db, user.id, a.id)).toBe(true);
  });

  test('metadata that names another person\'s track unlocks nothing of theirs: the unlock is the account AND the track', async () => {
    const other = await createUser(t.db, `o${Math.random().toString(36).slice(2)}@example.com`);
    const theirs = await track('Their track', other);
    // an order for this account whose metadata points at their track (no checkout of ours behind it)
    expect(await deliver('order.paid', { id: 'ord_x', status: 'paid', product_id: 'prod_track', metadata: { track_id: theirs.id }, currency: 'usd', total_amount: 500, customer: { id: 'c', external_id: user.id } })).toBe(200);
    expect(await canExportSong(t.db, other, NOW, theirs.slug)).toBe(false);
    expect(await canExportSong(t.db, user.id, NOW, theirs.slug)).toBe(false);
    expect((await status()).tracksTaken).toBeUndefined();
    expect(alerts.join('\n')).toMatch(/is for a track that is gone from the account/);
  });

  test('an order that matches no account or no track: nothing unlocked, the operator is told', async () => {
    expect(await deliver('order.paid', { id: 'ord_n', status: 'paid', product_id: 'prod_track', currency: 'usd', total_amount: 500, customer: { id: 'c', external_id: user.id } })).toBe(200);
    expect(await deliver('order.paid', { id: 'ord_n2', status: 'paid', product_id: 'prod_track', metadata: { track_id: 'not-an-id' }, customer: { id: 'c', external_id: '11111111-1111-4111-8111-111111111111' } })).toBe(200);
    expect((await t.db.query('select 1 from track_purchases')).rowCount).toBe(0);
    expect(alerts.filter((a) => /matches no account and track/.test(a))).toHaveLength(2);
  });

  test('a full refund locks the download again; delivered twice it changes nothing more; the track can be bought again', async () => {
    const a = await track();
    const co = await buy(a.slug, 'ord_rf');
    const refunded = orderFor(co, 'ord_rf', { status: 'refunded', refunded_amount: 500 });
    expect(await deliver('order.refunded', refunded)).toBe(200);
    expect(await deliver('order.refunded', refunded)).toBe(200);
    expect(await canExportSong(t.db, user.id, NOW, a.slug)).toBe(false);
    expect((await status()).tracksTaken).toBeUndefined();
    expect((await trackReceipts(t.db, user.id)).map((r) => [r.orderId, r.refunded])).toEqual([['ord_rf', true]]);
    // a late copy of the paid event does not unlock it again
    expect(await deliver('order.paid', orderFor(co, 'ord_rf'))).toBe(200);
    expect(await canExportSong(t.db, user.id, NOW, a.slug)).toBe(false);
    await buy(a.slug, 'ord_again');
    expect(await canExportSong(t.db, user.id, NOW, a.slug)).toBe(true);
  });

  test('a refund that arrives before the paid event: the late paid event unlocks nothing', async () => {
    const a = await track();
    await post('/api/billing/track', { project: a.slug });
    const co = polar.checkouts[0];
    expect(await deliver('order.refunded', orderFor(co, 'ord_early', { status: 'refunded', refunded_amount: 500 }))).toBe(200);
    expect(await deliver('order.paid', orderFor(co, 'ord_early'))).toBe(200);
    expect(await canExportSong(t.db, user.id, NOW, a.slug)).toBe(false);
  });

  test('an order updated to refunded (a dispute settled as a refund) locks it too; a partial refund does not', async () => {
    const a = await track('One');
    const co = await buy(a.slug, 'ord_p');
    expect(await deliver('order.refunded', orderFor(co, 'ord_p', { status: 'partially_refunded', refunded_amount: 200 }))).toBe(200);
    expect(await canExportSong(t.db, user.id, NOW, a.slug)).toBe(true);
    expect(await deliver('order.updated', orderFor(co, 'ord_p', { status: 'refunded', refunded_amount: 500 }))).toBe(200);
    expect(await canExportSong(t.db, user.id, NOW, a.slug)).toBe(false);
  });

  test('already yours: a second checkout is refused; two checkouts opened at once and both paid give one unlock and an alert to refund the other', async () => {
    const a = await track();
    await post('/api/billing/track', { project: a.slug });
    await post('/api/billing/track', { project: a.slug });
    const [one, two] = polar.checkouts;
    expect(await deliver('order.paid', orderFor(one, 'ord_a'))).toBe(200);
    const again = await post('/api/billing/track', { project: a.slug });
    expect(again.status).toBe(409);
    expect((await again.json()).code).toBe('owned');
    expect(await deliver('order.paid', orderFor(two, 'ord_b'))).toBe(200);
    expect((await t.db.query('select polar_order_id, extra from track_purchases order by id')).rows).toEqual([{ polar_order_id: 'ord_a', extra: false }, { polar_order_id: 'ord_b', extra: true }]);
    expect(alerts.join('\n')).toMatch(/second paid "Take this track" order \(ord_b\)/);
    // the first one refunded instead: the second now holds the unlock
    expect(await deliver('order.refunded', orderFor(one, 'ord_a', { status: 'refunded', refunded_amount: 500 }))).toBe(200);
    expect(await canExportSong(t.db, user.id, NOW, a.slug)).toBe(true);
    expect(await deliver('order.refunded', orderFor(two, 'ord_b', { status: 'refunded', refunded_amount: 500 }))).toBe(200);
    expect(await canExportSong(t.db, user.id, NOW, a.slug)).toBe(false);
  });

  test('the order charged something else than the checkout showed: unlocked (it was paid), and the operator is told', async () => {
    const a = await track();
    await post('/api/billing/track', { project: a.slug });
    const co = polar.checkouts[0];
    expect(await deliver('order.paid', orderFor(co, 'ord_d', { currency: 'sar', amount: 1900, net_amount: 1652, total_amount: 1900 }))).toBe(200);
    expect(await ownsTrack(t.db, user.id, a.id)).toBe(true);
    expect(alerts.join('\n')).toMatch(/did not charge the price shown: charged in sar, shown in usd/);
  });

  test('in the trash it stays paid for; restored it is unlocked; deleted for good its receipt stays', async () => {
    const a = await track('Kept');
    await buy(a.slug, 'ord_t', { currency: 'SAR', country: 'SA' });
    await t.db.query('update projects set trashed_at = now() where id = $1', [a.id]);
    expect((await status()).tracksTaken).toBeUndefined();
    expect(await canExportSong(t.db, user.id, NOW, a.slug)).toBe(false);   // no live track at that address
    expect((await trackReceipts(t.db, user.id))[0]).toMatchObject({ track: 'Kept', slug: null, currency: 'SAR', amount: 19, refunded: false, orderId: 'ord_t' });
    await t.db.query('update projects set trashed_at = null where id = $1', [a.id]);
    expect(await canExportSong(t.db, user.id, NOW, a.slug)).toBe(true);
    await t.db.query('delete from projects where id = $1', [a.id]);
    expect((await trackReceipts(t.db, user.id))[0]).toMatchObject({ track: 'Kept', slug: null, amount: 19, orderId: 'ord_t' });
  });

  test('buying Pro later takes nothing away, and ending Pro leaves the track unlocked', async () => {
    const a = await track();
    await buy(a.slug, 'ord_pro');
    await setSubscription(t.db, user.id, { plan: 'pro', status: 'active', start: new Date(NOW.getTime() - 864e5), end: new Date(NOW.getTime() + 29 * 864e5) });
    expect(await canExportSong(t.db, user.id, NOW, a.slug)).toBe(true);
    await setSubscription(t.db, user.id, { plan: 'free', status: 'canceled' });
    expect(await canExportSong(t.db, user.id, NOW, a.slug)).toBe(true);
    expect((await status()).tracksTaken).toEqual([a.slug]);
  });

  test('a top-up or a plan order is not a track order, and a track order adds no chat allowance', async () => {
    const a = await track();
    expect(await deliver('order.paid', { id: 'ord_top', product_id: 'prod_t10', metadata: { track_id: a.id }, customer: { id: 'c', external_id: user.id } })).toBe(200);
    expect(await ownsTrack(t.db, user.id, a.id)).toBe(false);
    await buy(a.slug, 'ord_only');
    expect((await t.db.query('select count(*)::int as n from topups where polar_order_id = $1', ['ord_only'])).rows[0].n).toBe(0);
    expect(polar.stateReads).toEqual([]);   // no plan is read from Polar for a track order
  });

  test('the receipts, the data export and the admin view show it', async () => {
    const a = await track('Tavern night');
    await buy(a.slug, 'ord_e', { currency: 'SAR', country: 'SA' });
    const res = await app.request('/api/billing/tracks');
    expect(res.status).toBe(200);
    const { purchases } = (await res.json()) as { purchases: Record<string, unknown>[] };
    expect(purchases).toHaveLength(1);
    expect(purchases[0]).toMatchObject({ track: 'Tavern night', slug: a.slug, currency: 'SAR', amount: 19, refunded: false, orderId: 'ord_e' });
    const data = await accountData(t.db, user.id);
    expect(data.trackPurchases).toEqual(purchases);
    const detail = await userDetail(t.db, user.id, new Date());
    expect(detail?.payments.tracks).toEqual(purchases);
    const report = await spendReport(t.db, new Date());
    expect(report.tracks.byCurrency.find((x) => x.currency === 'SAR')).toMatchObject({ bought: expect.any(Number), paid: expect.any(Number) });
    expect(report.income.tracks.find((x) => x.currency === 'SAR')!.bought).toBeGreaterThan(0);
  });
});

describe('unpaid checkouts', () => {
  beforeEach(() => start({ sar: false }));
  test('a checkout with no paid order goes after 30 days; a paid one, and a newer one, stay', async () => {
    const a = await track('Old unpaid');
    const b = await track('Old paid');
    const c = await track('New unpaid');
    const open = (id: string, project: string, at: string) => t.db.query(
      `insert into track_checkouts (checkout_id, user_id, project_id, currency, amount, created_at) values ($1, $2, $3, 'usd', 500, $4)`, [id, user.id, project, at]);
    await open('co_old', a.id, '2026-10-01T00:00:00Z');
    await open('co_paid', b.id, '2026-10-01T00:00:00Z');
    await open('co_new', c.id, '2026-11-01T00:00:00Z');
    await t.db.query(`insert into track_purchases (user_id, project_id, polar_order_id, currency, amount, created_at) values ($1, $2, 'ord_paid', 'usd', 575, '2026-10-01T00:05:00Z')`, [user.id, b.id]);
    expect(await purgeUnpaidTrackCheckouts(t.db, NOW)).toBe(1);
    expect((await t.db.query('select checkout_id from track_checkouts order by 1')).rows.map((r) => r.checkout_id)).toEqual(['co_new', 'co_paid']);
  });
});
