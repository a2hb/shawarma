// A local fake Polar for end-to-end runs on this Mac (never talks to the real Polar).
//
//   pnpm --filter @shawarma/server dev:polar
//
// It answers the API calls Shawarma makes through the real SDK (point the server at it with
// POLAR_API_URL=http://127.0.0.1:8790), serves a "Pay (test)" checkout page that, on submit, sends
// correctly signed Standard Webhooks to the server and then redirects to the success URL, and a small
// customer portal page to cancel, fail a payment or end the subscription.
//
// Trials work like Polar's with "Prevent trial abuse" on: a customer's first checkout starts a
// `trialing` subscription that ends TRIAL.days later (nothing is charged); a later one is paid at once.
// The portal can end the trial now (it converts to `active`, as Polar's "End trial" does) or cancel
// during the trial (Pro until the trial ends, never charged). Nothing converts by itself on a timer.
//
// Settings (all optional): DEV_POLAR_PORT (8790), DEV_POLAR_WEBHOOK_URL
// (http://127.0.0.1:8787/api/billing/polar/webhook), POLAR_WEBHOOK_SECRET (defaults to
// DEV_POLAR_WEBHOOK_SECRET below; the server must use the same one), POLAR_PRODUCT_PRO_MONTHLY /
// POLAR_PRODUCT_PRO_YEARLY (dev_pro_monthly / dev_pro_yearly), DEV_POLAR_SAR (riyal prices with tax inside next
// to the dollar ones, e.g. "dev_pro_monthly=49": a checkout asked for in `sar` then charges that; a product
// with no riyal price falls back to dollars, as Polar does), DEV_POLAR_SAR_TAX (inclusive; "exclusive" adds 15%),
// POLAR_PRODUCT_TRACK (dev_track: the one-time "Take this track" product, $5; DEV_POLAR_TRACK_USD sets another dollar
// price, to try a checkout that does not match). A one-time order can be refunded at /orders (a page with a button).
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { addMonthsUtc } from './allowance';
import { TRIAL } from './plans';
import type { ProProducts } from './config';
import { signWebhook } from './signing';

/** Shared by the fake Polar and a server run against it. Only for local runs; not a real secret. */
export const DEV_POLAR_WEBHOOK_SECRET = 'whsec_' + Buffer.from('shawarma-dev-polar-webhook-secret').toString('base64');
export const DEV_PRODUCTS: ProProducts = { month: 'dev_pro_monthly', year: 'dev_pro_yearly', studioMonth: 'dev_studio_monthly', studioYear: 'dev_studio_yearly', topup10: 'dev_topup_10', topup20: 'dev_topup_20', track: 'dev_track' };

interface DevSubscription {
  id: string;
  productId: string;
  /** What it charges each period: 'usd' cents or 'sar' halalas. */
  currency: 'usd' | 'sar';
  amount: number;
  status: 'active' | 'trialing' | 'past_due' | 'canceled';
  interval: 'month' | 'year';
  startedAt: Date;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  cancelAtPeriodEnd: boolean;
  canceledAt: Date | null;
  endedAt: Date | null;
  trialStart: Date | null;
  trialEnd: Date | null;
}

interface DevCustomer { id: string; externalId: string; email: string; createdAt: Date; subscriptions: DevSubscription[]; trialUsed: boolean }

interface DevCheckout { id: string; productId: string; externalCustomerId: string | null; email: string | null; successUrl: string; status: 'open' | 'succeeded'; createdAt: Date; noTrial?: boolean; currency: 'usd' | 'sar'; amount: number; total: number; metadata: Record<string, string> }
/** A paid one-time order (a top-up, a track): kept so it can be refunded. */
interface DevOrder { id: string; json: Record<string, unknown>; refunded: boolean }

export interface DevPolarOptions {
  /** 0 picks a free port. */
  port?: number;
  webhookUrl: string;
  webhookSecret: string;
  products?: ProProducts;
  /** Riyal prices by product id, whole riyals (none: every product is in dollars only). */
  sarPrices?: Record<string, number>;
  /** Tax behaviour of the riyal prices (default inclusive: the price is the total). */
  sarTax?: 'inclusive' | 'exclusive' | 'location';
  /** The dollar price of the track product, whole dollars (default 5). */
  trackUsd?: number;
  /** Length of the trial a first checkout gets (default TRIAL.days; 0: no trials). */
  trialDays?: number;
  /** Quiet in tests. */
  log?: (line: string) => void;
}

export interface DevPolar {
  url: string;
  customers: Map<string, DevCustomer>;
  /** Every checkout made, newest last: what it charges. */
  checkouts: { id: string; productId: string; currency: 'usd' | 'sar'; amount: number; total: number; metadata: Record<string, string> }[];
  /** Paid one-time orders, newest last. */
  orders: { id: string; productId: string; refunded: boolean }[];
  /** Refunds a paid one-time order in full: sends order.refunded as Polar does. False for an unknown order. */
  refund(orderId: string): Promise<boolean>;
  /** Sends the order's order.paid again with a new delivery id (a second delivery of one order). */
  resend(orderId: string): Promise<boolean>;
  /** Status codes of the webhooks sent, newest last. */
  deliveries: { type: string; status: number | 'failed' }[];
  close(): Promise<void>;
}

const ORG_ID = '00000000-0000-4000-8000-00000000d0e1';
const iso = (d: Date | null) => (d ? d.toISOString() : null);
const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

export async function startDevPolar(opts: DevPolarOptions): Promise<DevPolar> {
  const products = opts.products ?? DEV_PRODUCTS;
  const trialDays = opts.trialDays ?? TRIAL.days;
  const log = opts.log ?? ((l: string) => console.log(l));
  const customers = new Map<string, DevCustomer>(); // by external id
  const checkouts = new Map<string, DevCheckout>();
  const deliveries: DevPolar['deliveries'] = [];
  const orders = new Map<string, DevOrder>();
  const trackUsd = opts.trackUsd ?? 5;
  const isTrack = (id: string) => Boolean(products.track) && id === products.track;
  const made: DevPolar['checkouts'] = [];
  const sarPrices = opts.sarPrices ?? {};
  const sarTax = opts.sarTax ?? 'inclusive';
  let baseUrl = '';

  // the one-time passes (billing/passes.ts): known only when named (POLAR_PRODUCT_GAME_PASS, POLAR_PRODUCT_SEASON_PASS)
  const passPrice = (id: string) => (products.gamePass && id === products.gamePass ? 19 : products.seasonPass && id === products.seasonPass ? 24 : 0);
  const topUpPrice = (id: string) => passPrice(id) || (id === products.topup10 ? 10 : id === products.topup20 ? 20 : products.topup5 && id === products.topup5 ? 5 : 0);
  // Studio (no trial, $29 / $290) next to Pro ($12 / $120)
  const isStudio = (id: string) => id === products.studioMonth || id === products.studioYear;
  const intervalOf = (productId: string): 'month' | 'year' => (productId === products.year || productId === products.studioYear ? 'year' : 'month');
  const productName = (id: string) => (isTrack(id) ? 'Shawarma: take this track' : passPrice(id) ? (id === products.gamePass ? 'Shawarma Game pass' : 'Shawarma Season pass') : topUpPrice(id) ? `Shawarma top-up $${topUpPrice(id)}` : `Shawarma ${isStudio(id) ? 'Studio' : 'Pro'}${intervalOf(id) === 'year' ? ' yearly' : ''}`);
  const cents = (id: string, interval: 'month' | 'year') => (isStudio(id) ? (interval === 'year' ? 29000 : 2900) : interval === 'year' ? 12000 : 1200);
  const byCustomerId = (id: string) => [...customers.values()].find((c) => c.id === id);
  const known = (id: string) => id === products.month || id === products.year || isStudio(id) || topUpPrice(id) > 0 || isTrack(id);
  /** A one-time product: an order, no subscription. */
  const oneTime = (id: string) => topUpPrice(id) > 0 || isTrack(id);
  const usdCents = (id: string) => (isTrack(id) ? trackUsd * 100 : topUpPrice(id) ? topUpPrice(id) * 100 : cents(id, intervalOf(id)));
  /** "$12.00", "SAR 49.00" */
  const show = (currency: 'usd' | 'sar', amount: number) => (currency === 'sar' ? `SAR ${(amount / 100).toFixed(2)}` : `$${(amount / 100).toFixed(2)}`);

  const customerJson = (c: DevCustomer) => ({
    id: c.id, created_at: iso(c.createdAt), modified_at: null, metadata: {}, external_id: c.externalId, email: c.email,
    email_verified: true, type: 'individual', name: null, billing_name: null, billing_address: null, tax_id: null,
    organization_id: ORG_ID, deleted_at: null, avatar_url: null,
  });
  const stateSubJson = (s: DevSubscription) => ({
    id: s.id, created_at: iso(s.startedAt), modified_at: null, metadata: {}, status: s.status, amount: s.amount,
    currency: s.currency, recurring_interval: s.interval, current_period_start: iso(s.currentPeriodStart), current_period_end: iso(s.currentPeriodEnd),
    trial_start: iso(s.trialStart), trial_end: iso(s.trialEnd), cancel_at_period_end: s.cancelAtPeriodEnd, canceled_at: iso(s.canceledAt), started_at: iso(s.startedAt),
    ends_at: s.cancelAtPeriodEnd ? iso(s.currentPeriodEnd) : null, product_id: s.productId, discount_id: null, seats: null, units: null, meters: [],
  });
  const subscriptionJson = (c: DevCustomer, s: DevSubscription) => ({
    ...stateSubJson(s), recurring_interval_count: 1, ended_at: iso(s.endedAt), customer_id: c.id, checkout_id: null,
    customer_cancellation_reason: null, customer_cancellation_comment: null, pause_at_period_end: false, paused_at: null, resumes_at: null,
    current_meter_period_start: null, current_meter_period_end: null,
    customer: customerJson(c), product: { id: s.productId, name: productName(s.productId), is_recurring: true, recurring_interval: s.interval },
    discount: null, prices: [], meters: [], pending_update: null,
  });
  // Polar's customer state lists active and trialing subscriptions
  const stateJson = (c: DevCustomer) => ({
    ...customerJson(c),
    active_subscriptions: c.subscriptions.filter((s) => s.status === 'active' || s.status === 'trialing').map(stateSubJson),
    granted_benefits: [], active_meters: [],
  });

  async function sendWebhook(type: string, data: unknown) {
    const body = JSON.stringify({ type, timestamp: new Date().toISOString(), data });
    try {
      const res = await fetch(opts.webhookUrl, { method: 'POST', headers: { 'content-type': 'application/json', ...signWebhook(opts.webhookSecret, body) }, body });
      deliveries.push({ type, status: res.status });
      log(`fake Polar: sent ${type} -> ${res.status}`);
    } catch (e) {
      deliveries.push({ type, status: 'failed' });
      log(`fake Polar: could not deliver ${type} to ${opts.webhookUrl} (${(e as Error).message}). Is the Shawarma server running?`);
    }
  }
  async function announce(c: DevCustomer, s: DevSubscription, types: string[]) {
    for (const type of types) await sendWebhook(type, subscriptionJson(c, s));
    await sendWebhook('customer.state_changed', stateJson(c));
  }

  const app = new Hono();

  // --- API (what the SDK calls) ---
  app.use('/v1/*', async (c, next) => {
    if (!/^Bearer \S+/.test(c.req.header('authorization') ?? '')) return c.json({ error: 'Unauthorized', detail: 'Missing access token' }, 401);
    await next();
  });

  app.post('/v1/checkouts/', async (c) => {
    const b = await c.req.json().catch(() => null) as { products?: string[]; external_customer_id?: string; customer_email?: string; success_url?: string; allow_trial?: boolean; currency?: string; metadata?: Record<string, string> } | null;
    const productId = b?.products?.[0];
    if (!productId || !known(productId)) {
      return c.json({ detail: [{ loc: ['body', 'products'], msg: 'Unknown product', type: 'value_error' }] }, 422);
    }
    const id = randomUUID();
    // like Polar: the asked currency when the product has a price in it, else the default one (dollars)
    const sar = b?.currency === 'sar' ? sarPrices[productId] : undefined;
    const currency = sar ? 'sar' as const : 'usd' as const;
    const amount = sar ? sar * 100 : usdCents(productId);
    const tax = sar && sarTax === 'exclusive' ? Math.round(amount * 0.15) : 0;
    const co: DevCheckout = {
      id, productId, externalCustomerId: b?.external_customer_id ?? null, email: b?.customer_email ?? null,
      successUrl: b?.success_url ?? `${baseUrl}/done`, status: 'open', createdAt: new Date(), noTrial: b?.allow_trial === false,
      currency, amount, total: amount + tax, metadata: b?.metadata && typeof b.metadata === 'object' ? { ...b.metadata } : {},
    };
    checkouts.set(id, co);
    made.push({ id, productId, currency, amount, total: co.total, metadata: co.metadata });
    return c.json({
      id, created_at: iso(co.createdAt), modified_at: null, payment_processor: 'stripe', status: 'open', client_secret: `dev_secret_${id}`,
      url: `${baseUrl}/checkout/${id}`, expires_at: iso(new Date(Date.now() + 3600_000)), success_url: co.successUrl, return_url: null,
      embed_origin: null, amount, currency, product_id: productId,
      ...(sar ? { net_amount: amount, tax_amount: tax, total_amount: co.total, tax_behavior: sarTax === 'exclusive' ? 'exclusive' : 'inclusive' } : {}),
      products: [{ id: productId, name: productName(productId) }], external_customer_id: co.externalCustomerId, customer_email: co.email,
      metadata: co.metadata, customer_metadata: {},
    }, 201);
  });

  // a product with its catalog prices: dollars, and riyals when set (what billing/localPrice.ts checks)
  app.get('/v1/products/:id', (c) => {
    const id = c.req.param('id');
    if (!known(id)) return c.json({ error: 'ResourceNotFound', detail: 'Not found' }, 404);
    const price = (currency: string, amount: number, tax: string | null) => ({
      id: `price_dev_${id}_${currency}`, created_at: iso(new Date(0)), modified_at: null, source: 'catalog', amount_type: 'fixed',
      price_currency: currency, price_amount: amount, tax_behavior: tax, is_archived: false, product_id: id,
    });
    const once = oneTime(id);
    return c.json({
      id, created_at: iso(new Date(0)), modified_at: null, trial_interval: null, trial_interval_count: null, name: productName(id), description: null,
      visibility: 'public', recurring_interval: once ? null : intervalOf(id), recurring_interval_count: once ? null : 1, meter_interval: null, meter_interval_count: null,
      is_recurring: !once, is_archived: false, organization_id: ORG_ID, metadata: {}, is_deletable: true,
      prices: [price('usd', usdCents(id), null), ...(sarPrices[id] ? [price('sar', sarPrices[id] * 100, sarTax)] : [])],
      benefits: [], medias: [], attached_custom_fields: [],
    });
  });
  app.get('/v1/organizations/:id', (c) => c.json({ id: c.req.param('id'), name: 'Dev', slug: 'dev', default_tax_behavior: 'location', default_presentment_currency: 'usd' }));

  app.get('/v1/customers/external/:externalId/state', (c) => {
    const cust = customers.get(c.req.param('externalId'));
    if (!cust) return c.json({ error: 'ResourceNotFound', detail: 'Not found' }, 404);
    return c.json(stateJson(cust));
  });

  // account deletion: the customer goes, with its subscriptions (Polar cancels them at once)
  app.delete('/v1/customers/external/:externalId', (c) => {
    if (!customers.delete(c.req.param('externalId'))) return c.json({ error: 'ResourceNotFound', detail: 'Not found' }, 404);
    return c.body(null, 204);
  });
  app.get('/v1/subscriptions/', (c) => {
    const ext = c.req.queries('external_customer_id') ?? [];
    const statuses = c.req.queries('status') ?? [];
    const items = [...customers.values()]
      .filter((cust) => !ext.length || ext.includes(cust.externalId))
      .flatMap((cust) => cust.subscriptions.filter((s) => !statuses.length || statuses.includes(s.status)).map((s) => subscriptionJson(cust, s)));
    return c.json({ items, pagination: { total_count: items.length, max_page: 1 } });
  });

  app.post('/v1/customer-sessions/', async (c) => {
    const b = await c.req.json().catch(() => null) as { external_customer_id?: string; return_url?: string } | null;
    const cust = b?.external_customer_id ? customers.get(b.external_customer_id) : undefined;
    if (!cust) return c.json({ error: 'ResourceNotFound', detail: 'Customer does not exist.' }, 404);
    const token = `dev_cst_${randomUUID()}`;
    const back = b?.return_url ? `&return_url=${encodeURIComponent(b.return_url)}` : '';
    return c.json({
      created_at: iso(new Date()), modified_at: null, id: randomUUID(), token, expires_at: iso(new Date(Date.now() + 3600_000)),
      return_url: b?.return_url ?? null, customer_portal_url: `${baseUrl}/portal/${cust.id}?token=${token}${back}`, customer_id: cust.id, customer: customerJson(cust),
    }, 201);
  });

  // --- pages people click through ---
  const page = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>
body{font:15px/1.5 system-ui,sans-serif;background:#f4f4f2;color:#18181b;display:grid;place-items:center;min-height:100vh;margin:0}
main{background:#fff;border:1px solid #dcdcd7;border-radius:12px;padding:28px 32px;width:min(420px,90vw)}
h1{font-size:20px;margin:0 0 4px}.dim{color:#55565c;font-size:13px}.note{background:#fff7e0;border-radius:8px;padding:8px 10px;font-size:13px;margin:16px 0}
button,a.btn{font:600 14px system-ui;border:0;border-radius:8px;padding:9px 14px;cursor:pointer;background:#2d5bd7;color:#fff;text-decoration:none;display:inline-block}
button.alt,a.alt{background:transparent;color:#18181b;box-shadow:inset 0 0 0 1px #dcdcd7}form{display:inline}.row{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px}
</style></head><body><main>${body}</main></body></html>`;

  app.get('/checkout/:id', (c) => {
    const co = checkouts.get(c.req.param('id'));
    if (!co) return c.html(page('Checkout not found', '<h1>Checkout not found</h1><p class="dim">Start again from Shawarma.</p>'), 404);
    const once = oneTime(co.productId);
    const vat = co.currency === 'sar' ? (co.total > co.amount ? ` + VAT (${show('sar', co.total)})` : ', VAT included') : '';
    const price = `${show(co.currency, co.amount)}${once ? ' once' : ` / ${intervalOf(co.productId)}`}${vat}`;
    const trial = !once && !isStudio(co.productId) && trialDays > 0 && !co.noTrial && !(co.externalCustomerId && customers.get(co.externalCustomerId)?.trialUsed);
    return c.html(page('Checkout (test)', `<h1>${esc(productName(co.productId))}</h1><p class="dim">${price}${co.email ? ` · ${esc(co.email)}` : ''}</p>
${trial ? `<p>${trialDays}-day free trial: ${show(co.currency, 0)} today, then ${price} when the trial ends.</p>` : ''}
<p class="note">This is the local fake Polar. No card is charged.</p>
<div class="row"><form method="post" action="/checkout/${co.id}/confirm"><button type="submit">${trial ? 'Start trial (test)' : 'Pay (test)'}</button></form></div>`));
  });

  app.post('/checkout/:id/confirm', async (c) => {
    const co = checkouts.get(c.req.param('id'));
    if (!co) return c.html(page('Checkout not found', '<h1>Checkout not found</h1>'), 404);
    if (co.status === 'open') {
      co.status = 'succeeded';
      const externalId = co.externalCustomerId ?? `guest_${co.id}`;
      let cust = customers.get(externalId);
      if (!cust) {
        cust = { id: `cus_dev_${randomUUID().slice(0, 8)}`, externalId, email: co.email ?? 'guest@example.com', createdAt: new Date(), subscriptions: [], trialUsed: false };
        customers.set(externalId, cust);
      }
      const now = new Date();
      if (oneTime(co.productId)) {
        // a one-time product: an order, no subscription; the checkout's metadata goes to the order, as Polar does
        log(`fake Polar: ${cust.email} bought ${productName(co.productId)}`);
        const order = {
          id: `ord_dev_${randomUUID().slice(0, 8)}`, created_at: iso(now), status: 'paid', paid: true, billing_reason: 'purchase',
          amount: co.amount, subtotal_amount: co.amount, discount_amount: 0, net_amount: co.amount, tax_amount: co.total - co.amount, total_amount: co.total, refunded_amount: 0,
          currency: co.currency, product_id: co.productId, metadata: co.metadata,
          customer_id: cust.id, customer: customerJson(cust), subscription_id: null, checkout_id: co.id,
          product: { id: co.productId, name: productName(co.productId), is_recurring: false },
        };
        orders.set(order.id, { id: order.id, json: order, refunded: false });
        await sendWebhook('order.paid', order);
        return c.redirect(co.successUrl.replaceAll('{CHECKOUT_ID}', co.id), 303);
      }
      const interval = intervalOf(co.productId);
      const base = {
        id: `sub_dev_${randomUUID().slice(0, 8)}`, productId: co.productId, currency: co.currency, amount: co.amount, interval, startedAt: now, currentPeriodStart: now,
        cancelAtPeriodEnd: false, canceledAt: null, endedAt: null,
      };
      if (trialDays > 0 && !cust.trialUsed && !co.noTrial && !isStudio(co.productId)) {
        // like Polar: the card is kept, nothing is charged, the period runs to the end of the trial
        const trialEnd = new Date(now.getTime() + trialDays * 24 * 60 * 60 * 1000);
        const sub: DevSubscription = { ...base, status: 'trialing', currentPeriodEnd: trialEnd, trialStart: now, trialEnd };
        cust.trialUsed = true;
        cust.subscriptions.push(sub);
        log(`fake Polar: ${cust.email} started a ${trialDays}-day trial of ${productName(co.productId)}`);
        await announce(cust, sub, ['subscription.created']);
      } else {
        const sub: DevSubscription = { ...base, status: 'active', currentPeriodEnd: addMonthsUtc(now, interval === 'year' ? 12 : 1), trialStart: null, trialEnd: null };
        cust.subscriptions.push(sub);
        log(`fake Polar: ${cust.email} paid for ${productName(co.productId)}`);
        await announce(cust, sub, ['subscription.created', 'subscription.active', 'order.paid']);
      }
    }
    return c.redirect(co.successUrl.replaceAll('{CHECKOUT_ID}', co.id), 303);
  });

  // one-time orders: a list with a Refund button each (a full refund, as from Polar's dashboard)
  async function refund(orderId: string): Promise<boolean> {
    const o = orders.get(orderId);
    if (!o) return false;
    if (!o.refunded) {
      o.refunded = true;
      o.json = { ...o.json, status: 'refunded', refunded_amount: o.json.total_amount };
      await sendWebhook('order.refunded', o.json);
    }
    return true;
  }
  app.get('/orders', (c) => c.html(page('Orders (test)', `<h1>Orders</h1><p class="dim">local fake Polar</p>${[...orders.values()].map((o) => `<p><strong>${esc(String((o.json.product as { name: string }).name))}</strong> · ${esc(o.id)} · ${o.refunded ? 'refunded' : 'paid'}</p>
${o.refunded ? '' : `<div class="row"><form method="post" action="/orders/${o.id}/refund"><button class="alt">Refund</button></form></div>`}`).join('') || '<p>No orders.</p>'}`)));
  app.post('/orders/:id/refund', async (c) => ((await refund(c.req.param('id'))) ? c.redirect('/orders', 303) : c.html(page('Not found', '<h1>No such order</h1>'), 404)));

  app.get('/portal/:customerId', (c) => {
    const cust = byCustomerId(c.req.param('customerId'));
    if (!cust) return c.html(page('Not found', '<h1>No such customer</h1>'), 404);
    const back = c.req.query('return_url');
    const q = back ? `?return_url=${encodeURIComponent(back)}` : '';
    const subs = cust.subscriptions.filter((s) => s.status !== 'canceled');
    const btn = (s: DevSubscription, action: string, label: string) => `<form method="post" action="/portal/${cust.id}/${s.id}/${action}${q}"><button class="alt">${label}</button></form>`;
    const rows = subs.map((s) => `<p><strong>${esc(productName(s.productId))}</strong> · ${s.status}${s.status === 'trialing'
      ? (s.cancelAtPeriodEnd ? ', trial ends (no charge)' : ', trial converts') : (s.cancelAtPeriodEnd ? ', ends' : ', renews')} ${s.currentPeriodEnd.toISOString().slice(0, 10)}</p>
<div class="row">
${s.cancelAtPeriodEnd ? btn(s, 'uncancel', 'Keep subscription') : btn(s, 'cancel', s.status === 'trialing' ? 'Cancel trial' : 'Cancel at period end')}
${s.status === 'trialing' ? btn(s, 'end-trial', 'End trial now (charge)')
    : s.status === 'past_due' ? btn(s, 'recover', 'Payment succeeds') : btn(s, 'fail', 'Payment fails')}
<form method="post" action="/portal/${cust.id}/${s.id}/revoke${q}"><button class="alt">End now</button></form></div>`).join('');
    return c.html(page('Billing (test)', `<h1>Billing</h1><p class="dim">${esc(cust.email)} · local fake Polar</p>
${rows || '<p>No active subscription.</p>'}${back ? `<div class="row"><a class="btn" href="${esc(back)}">Back to Shawarma</a></div>` : ''}`));
  });

  app.post('/portal/:customerId/:subId/:action', async (c) => {
    const cust = byCustomerId(c.req.param('customerId'));
    const sub = cust?.subscriptions.find((s) => s.id === c.req.param('subId'));
    if (!cust || !sub) return c.html(page('Not found', '<h1>Not found</h1>'), 404);
    const now = new Date();
    switch (c.req.param('action')) {
      case 'cancel': sub.cancelAtPeriodEnd = true; sub.canceledAt = now; await announce(cust, sub, ['subscription.canceled', 'subscription.updated']); break;
      case 'uncancel': sub.cancelAtPeriodEnd = false; sub.canceledAt = null; await announce(cust, sub, ['subscription.uncanceled', 'subscription.updated']); break;
      case 'fail':
        // like Polar's renewal: the period moves on first, then the charge for it fails
        sub.status = 'past_due';
        sub.currentPeriodStart = sub.currentPeriodEnd;
        sub.currentPeriodEnd = addMonthsUtc(sub.currentPeriodStart, sub.interval === 'year' ? 12 : 1);
        await announce(cust, sub, ['subscription.past_due', 'subscription.updated']);
        break;
      case 'recover': sub.status = 'active'; await announce(cust, sub, ['subscription.active', 'subscription.updated']); break;
      case 'end-trial': {
        // Polar's "End trial": charged now, active, a new billing period from now
        if (sub.status !== 'trialing') return c.html(page('Not on a trial', '<h1>This subscription is not on a trial</h1>'), 409);
        sub.status = 'active';
        sub.currentPeriodStart = now;
        sub.currentPeriodEnd = addMonthsUtc(now, sub.interval === 'year' ? 12 : 1);
        sub.cancelAtPeriodEnd = false;
        sub.canceledAt = null;
        await announce(cust, sub, ['subscription.cycled', 'subscription.active', 'subscription.updated', 'order.paid']);
        break;
      }
      case 'revoke': sub.status = 'canceled'; sub.endedAt = now; sub.canceledAt ??= now; await announce(cust, sub, ['subscription.revoked', 'subscription.updated']); break;
      default: return c.html(page('Not found', '<h1>Unknown action</h1>'), 404);
    }
    const back = c.req.query('return_url');
    return c.redirect(`/portal/${cust.id}${back ? `?return_url=${encodeURIComponent(back)}` : ''}`, 303);
  });

  const server = await new Promise<ReturnType<typeof serve>>((resolve) => {
    const s = serve({ fetch: app.fetch, port: opts.port ?? 8790, hostname: '127.0.0.1' }, () => resolve(s));
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : opts.port ?? 8790;
  baseUrl = `http://127.0.0.1:${port}`;
  return {
    url: baseUrl,
    customers,
    deliveries,
    checkouts: made,
    get orders() { return [...orders.values()].map((o) => ({ id: o.id, productId: String(o.json.product_id), refunded: o.refunded })); },
    refund,
    resend: async (orderId) => { const o = orders.get(orderId); if (!o) return false; await sendWebhook(o.refunded ? 'order.refunded' : 'order.paid', o.json); return true; },
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const products = {
    month: env.POLAR_PRODUCT_PRO_MONTHLY || DEV_PRODUCTS.month, year: env.POLAR_PRODUCT_PRO_YEARLY || DEV_PRODUCTS.year,
    studioMonth: env.POLAR_PRODUCT_STUDIO_MONTHLY || DEV_PRODUCTS.studioMonth, studioYear: env.POLAR_PRODUCT_STUDIO_YEARLY || DEV_PRODUCTS.studioYear,
    topup10: env.POLAR_PRODUCT_TOPUP_10 || DEV_PRODUCTS.topup10, topup20: env.POLAR_PRODUCT_TOPUP_20 || DEV_PRODUCTS.topup20,
    track: env.POLAR_PRODUCT_TRACK || DEV_PRODUCTS.track,
    ...(env.POLAR_PRODUCT_GAME_PASS ? { gamePass: env.POLAR_PRODUCT_GAME_PASS } : {}), ...(env.POLAR_PRODUCT_SEASON_PASS ? { seasonPass: env.POLAR_PRODUCT_SEASON_PASS } : {}),
  };
  const webhookUrl = env.DEV_POLAR_WEBHOOK_URL || 'http://127.0.0.1:8787/api/billing/polar/webhook';
  // DEV_POLAR_SAR="dev_pro_monthly=49,dev_pro_yearly=490"
  const sarPrices = Object.fromEntries((env.DEV_POLAR_SAR ?? '').split(',').map((kv) => kv.trim().split('=')).filter(([k, v]) => k && Number(v) > 0).map(([k, v]) => [k, Number(v)]));
  const sarTax = env.DEV_POLAR_SAR_TAX === 'exclusive' ? 'exclusive' as const : 'inclusive' as const;
  const dp = await startDevPolar({ port: Number(env.DEV_POLAR_PORT || 8790), webhookUrl, webhookSecret: env.POLAR_WEBHOOK_SECRET || DEV_POLAR_WEBHOOK_SECRET, products, sarPrices, sarTax, ...(Number(env.DEV_POLAR_TRACK_USD) > 0 ? { trackUsd: Number(env.DEV_POLAR_TRACK_USD) } : {}) });
  console.log(`Fake Polar is running on ${dp.url} (nothing here reaches the real Polar).
Webhooks go to ${webhookUrl}, signed with ${env.POLAR_WEBHOOK_SECRET ? 'POLAR_WEBHOOK_SECRET' : 'the built-in dev secret (DEV_POLAR_WEBHOOK_SECRET in devPolar.ts)'}.
Run the server with: POLAR_API_URL=${dp.url} POLAR_ACCESS_TOKEN=dev POLAR_SERVER=sandbox POLAR_PRODUCT_PRO_MONTHLY=${products.month} POLAR_PRODUCT_PRO_YEARLY=${products.year} POLAR_PRODUCT_STUDIO_MONTHLY=${products.studioMonth} POLAR_PRODUCT_STUDIO_YEARLY=${products.studioYear} POLAR_PRODUCT_TOPUP_10=${products.topup10} POLAR_PRODUCT_TOPUP_20=${products.topup20} POLAR_PRODUCT_TRACK=${products.track} and the same webhook secret.
Refund a one-time order at ${dp.url}/orders.`);
  const stop = () => { void dp.close().finally(() => process.exit(0)); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
