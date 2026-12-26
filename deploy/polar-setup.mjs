#!/usr/bin/env node
// Sets up Polar for Shawarma (docs/RUNNING.md, "Switching to the real Polar"): Pro's two products with a
// 7-day trial, Studio's two products (no trial), the two one-time top-ups ($10 and $20), the webhook endpoint, and the organization's "Prevent trial abuse" setting. Finds what already exists and only creates what is missing, so it is safe to run
// again. Dry run by default: it says what it would do and changes nothing until you add --apply.
//
//   POLAR_ACCESS_TOKEN=... POLAR_SERVER=sandbox node deploy/polar-setup.mjs \
//     --monthly 12 --yearly 120 --studio-monthly 29 --studio-yearly 290 \
//     --webhook-url https://shawarma.example/api/billing/polar/webhook [--apply]
//
// The new webhook secret is written to a file (mode 0600, --secret-out, default ./polar-webhook-secret), never
// printed. Needs a token with products, webhooks read and write scopes, and organizations:write for "Prevent trial
// abuse" (without it the script says so and you switch it on in the dashboard). Run `pnpm install` first: the SDK is
// loaded from the server package.
import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

/** The subscriptions: Pro with the trial, Studio without one. `flag`: the price's command-line option. */
export const PRODUCTS = [
  { key: 'POLAR_PRODUCT_PRO_MONTHLY', name: 'Shawarma Pro', interval: 'month', priceArg: 'monthly', flag: 'monthly', trial: true },
  { key: 'POLAR_PRODUCT_PRO_YEARLY', name: 'Shawarma Pro yearly', interval: 'year', priceArg: 'yearly', flag: 'yearly', trial: true },
  { key: 'POLAR_PRODUCT_STUDIO_MONTHLY', name: 'Shawarma Studio', interval: 'month', priceArg: 'studioMonthly', flag: 'studio-monthly', trial: false },
  { key: 'POLAR_PRODUCT_STUDIO_YEARLY', name: 'Shawarma Studio yearly', interval: 'year', priceArg: 'studioYearly', flag: 'studio-yearly', trial: false },
];
/** Studio's prices in dollars (PLAN_PRICES.studio in server/src/billing/plans.ts; a test keeps the two equal). */
export const STUDIO_PRICES = { monthly: 29, yearly: 290 };
/** The one-time top-ups paid Pro can buy (SOLD_PACKS in server/src/billing/topups.ts); fixed prices. */
export const TOPUP_PRODUCTS = [
  { key: 'POLAR_PRODUCT_TOPUP_10', name: 'Shawarma top-up $10', cents: 1000 },
  { key: 'POLAR_PRODUCT_TOPUP_20', name: 'Shawarma top-up $20', cents: 2000 },
];
/**
 * The one-time passes (PASSES in server/src/billing/passes.ts; a test keeps the prices equal): touched only when
 * asked for by name, `--passes game` or `--passes game,season`. Making a product shows nothing: the server offers a
 * pass once its product id is in the environment AND Admin, Settings, Passes is on.
 */
export const PASS_PRODUCTS = [
  { pass: 'game', key: 'POLAR_PRODUCT_GAME_PASS', name: 'Shawarma Game pass', cents: 1900 },
  { pass: 'season', key: 'POLAR_PRODUCT_SEASON_PASS', name: 'Shawarma Season pass', cents: 2400 },
];
/** "game,season" to the products to make; none when not given. */
export function passesAsked(raw) {
  const names = (raw ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  for (const n of names) if (!PASS_PRODUCTS.some((p) => p.pass === n)) throw new Error(`--passes takes game, season or both (game,season), got ${JSON.stringify(n)}`);
  return PASS_PRODUCTS.filter((p) => names.includes(p.pass));
}
/** Top-ups no longer sold: reported when still active, never changed by this script. */
export const RETIRED_TOPUP_PRODUCTS = ['Shawarma top-up $5'];
/** The events the server handles (docs/RUNNING.md). */
export const WEBHOOK_EVENTS = [
  'customer.state_changed', 'subscription.created', 'subscription.updated', 'subscription.active',
  'subscription.canceled', 'subscription.uncanceled', 'subscription.revoked', 'subscription.past_due',
  // also sent when a trial converts to a paid subscription
  'subscription.cycled', 'order.paid',
  // a refund re-reads the customer's state (Pro ends if Polar ended the subscription with it)
  'order.refunded',
];
export const API_VERSION = '2026-10';
/** Pro's trial (TRIAL.days in server/src/billing/plans.ts; a test keeps the two equal). */
export const TRIAL_DAYS = 7;
const TRIAL_FIELDS = { trial_interval: 'day', trial_interval_count: TRIAL_DAYS };
const NO_TRIAL = { trial_interval: null, trial_interval_count: null };

/** Dollars from the command line to cents; null when not given. */
export function cents(raw, label) {
  if (raw === undefined) return null;
  const n = Number(raw);
  if (!/^\d+(\.\d{1,2})?$/.test(raw) || n < 0.5) {
    throw new Error(`--${label} must be a price in dollars of at least 0.50 with at most two decimals, got ${JSON.stringify(raw)}`);
  }
  return Math.round(n * 100);
}

const activeFixedPrices = (product) =>
  (product.prices ?? []).filter((p) => !p.is_archived && p.amount_type === 'fixed').map((p) => ({ cents: p.price_amount, currency: p.price_currency }));
const usd = (c) => `$${(c / 100).toFixed(2)}`;

async function all(iter) {
  const out = [];
  for await (const x of iter) out.push(x);
  return out;
}

/**
 * Does the work against a Polar client (the SDK's, or a fake in tests). Returns the env lines and
 * what was (or would be) done; writes the secret with `writeSecret` only when an endpoint is created.
 */
export async function setup(polar, { prices, webhookUrl, apply, writeSecret, passes = [], log = () => {} }) {
  const env = {};
  const actions = [];
  const existing = await all(polar.products.iterList({ is_archived: false, is_recurring: true, limit: 100 }));
  for (const want of PRODUCTS) {
    const found = existing.filter((p) => p.name === want.name);
    if (found.length > 1) throw new Error(`Polar has ${found.length} active products named "${want.name}"; archive the extra ones first`);
    const p = found[0];
    if (p) {
      if (p.recurring_interval !== want.interval) throw new Error(`"${want.name}" (${p.id}) renews every ${p.recurring_interval}, expected ${want.interval}`);
      const have = activeFixedPrices(p);
      const asked = prices[want.priceArg] ?? null;
      const desc = have.map((x) => `${usd(x.cents)} ${x.currency}`).join(', ') || 'no fixed price';
      if (asked !== null && !have.some((x) => x.cents === asked)) log(`note: "${want.name}" exists at ${desc}; asked for ${usd(asked)}. Not changed (change it in the Polar dashboard).`);
      log(`ok: "${want.name}" exists (${p.id}, ${desc})`);
      env[want.key] = p.id;
      const was = p.trial_interval ? `${p.trial_interval_count} ${p.trial_interval}` : 'no trial';
      if (want.trial && (p.trial_interval !== TRIAL_FIELDS.trial_interval || p.trial_interval_count !== TRIAL_FIELDS.trial_interval_count)) {
        actions.push(`set a ${TRIAL_DAYS}-day trial on "${want.name}" (was ${was})`);
        if (apply) { await polar.products.update(p.id, TRIAL_FIELDS); log(`updated: "${want.name}" now has a ${TRIAL_DAYS}-day trial (was ${was})`); }
        else log(`would set: a ${TRIAL_DAYS}-day trial on "${want.name}" (was ${was})`);
      }
      if (!want.trial && p.trial_interval) {
        actions.push(`take the trial off "${want.name}" (was ${was})`);
        if (apply) { await polar.products.update(p.id, NO_TRIAL); log(`updated: "${want.name}" has no trial now (was ${was})`); }
        else log(`would take off: the trial on "${want.name}" (was ${was})`);
      }
      continue;
    }
    const amount = prices[want.priceArg] ?? null;
    if (amount === null) throw new Error(`"${want.name}" does not exist yet: give --${want.flag} <dollars> to create it`);
    actions.push(`create product "${want.name}" (${want.interval}ly, ${usd(amount)})`);
    if (!apply) { log(`would create: "${want.name}", every ${want.interval}, ${usd(amount)}, ${want.trial ? `${TRIAL_DAYS}-day trial` : 'no trial'}`); env[want.key] = '<created by --apply>'; continue; }
    const created = await polar.products.create({
      name: want.name,
      recurring_interval: want.interval,
      prices: [{ amount_type: 'fixed', price_amount: amount, price_currency: 'usd' }],
      ...(want.trial ? TRIAL_FIELDS : {}),
    });
    log(`created: "${want.name}" (${created.id})`);
    env[want.key] = created.id;
  }

  const oneTime = await all(polar.products.iterList({ is_archived: false, is_recurring: false, limit: 100 }));
  for (const want of [...TOPUP_PRODUCTS, ...passes]) {
    const found = oneTime.filter((p) => p.name === want.name);
    if (found.length > 1) throw new Error(`Polar has ${found.length} active products named "${want.name}"; archive the extra ones first`);
    if (found.length === 1) {
      const p = found[0];
      if (p.recurring_interval) throw new Error(`"${want.name}" (${p.id}) renews every ${p.recurring_interval}, expected a one-time product`);
      const have = activeFixedPrices(p);
      if (!have.some((x) => x.cents === want.cents)) log(`note: "${want.name}" exists at ${have.map((x) => usd(x.cents)).join(', ') || 'no fixed price'}; expected ${usd(want.cents)}. Not changed.`);
      log(`ok: "${want.name}" exists (${p.id})`);
      env[want.key] = p.id;
      continue;
    }
    actions.push(`create product "${want.name}" (one-time, ${usd(want.cents)})`);
    if (!apply) { log(`would create: "${want.name}", one-time, ${usd(want.cents)}`); env[want.key] = '<created by --apply>'; continue; }
    const created = await polar.products.create({
      name: want.name, recurring_interval: null,
      prices: [{ amount_type: 'fixed', price_amount: want.cents, price_currency: 'usd' }],
    });
    log(`created: "${want.name}" (${created.id})`);
    env[want.key] = created.id;
  }

  for (const name of RETIRED_TOPUP_PRODUCTS) {
    for (const p of oneTime.filter((x) => x.name === name)) {
      log(`note: "${name}" (${p.id}) is no longer sold; archive it in the Polar dashboard (keep POLAR_PRODUCT_TOPUP_5 in .env so its open orders still count). Not changed.`);
    }
  }

  const endpoints = await all(polar.webhooks.iterListWebhookEndpoints({ limit: 100 }));
  const ep = endpoints.find((e) => e.url === webhookUrl);
  if (ep) {
    const missing = WEBHOOK_EVENTS.filter((e) => !ep.events.includes(e));
    const fix = {
      ...(missing.length ? { events: [...new Set([...ep.events, ...WEBHOOK_EVENTS])] } : {}),
      ...(ep.format !== 'raw' ? { format: 'raw' } : {}),
      ...(ep.api_version !== API_VERSION ? { api_version: API_VERSION } : {}),
    };
    if (Object.keys(fix).length) {
      actions.push(`update webhook ${ep.id}: ${Object.keys(fix).join(', ')}`);
      if (apply) { await polar.webhooks.updateWebhookEndpoint(ep.id, fix); log(`updated: webhook ${ep.id} (${Object.keys(fix).join(', ')})`); }
      else log(`would update: webhook ${ep.id}: ${missing.length ? `add events ${missing.join(', ')}` : ''} ${fix.format ? 'format raw' : ''} ${fix.api_version ? `api version ${API_VERSION}` : ''}`.trim());
    } else log(`ok: webhook ${ep.id} -> ${webhookUrl}`);
    if (!ep.enabled) log(`note: webhook ${ep.id} is disabled in Polar; enable it in the dashboard`);
    env.POLAR_WEBHOOK_SECRET = '<unchanged: the value already in .env>';
  } else {
    actions.push(`create webhook -> ${webhookUrl}`);
    if (apply) {
      const created = await polar.webhooks.createWebhookEndpoint({ url: webhookUrl, format: 'raw', events: WEBHOOK_EVENTS, api_version: API_VERSION });
      const where = await writeSecret(created.secret);
      log(`created: webhook ${created.id} -> ${webhookUrl}`);
      env.POLAR_WEBHOOK_SECRET = `<in ${where}>`;
    } else {
      log(`would create: webhook -> ${webhookUrl} (raw, ${WEBHOOK_EVENTS.length} events)`);
      env.POLAR_WEBHOOK_SECRET = '<created by --apply>';
    }
  }
  await preventTrialAbuse(polar, { apply, actions, log });
  return { env, actions };
}

/**
 * Turns on the organization's "Prevent trial abuse" (one trial per email, aliases folded, or per card). Needs
 * organizations:write; without it this only reports, and the dashboard step stays.
 */
async function preventTrialAbuse(polar, { apply, actions, log }) {
  const manual = 'switch on Settings > Subscription > "Prevent trial abuse" in the Polar dashboard';
  let orgs;
  try { orgs = await all(polar.organizations.iterList({ limit: 10 })); } catch (e) {
    log(`note: could not read the organization (${e.statusCode ?? e.message}); ${manual}`);
    actions.push('prevent trial abuse: by hand');
    return;
  }
  if (orgs.length !== 1) { log(`note: the token sees ${orgs.length} organizations; ${manual}`); actions.push('prevent trial abuse: by hand'); return; }
  const org = orgs[0];
  if (org.subscription_settings?.prevent_trial_abuse) { log(`ok: "Prevent trial abuse" is on for ${org.slug ?? org.id}`); return; }
  actions.push(`turn on "Prevent trial abuse" for ${org.slug ?? org.id}`);
  if (!apply) { log(`would turn on: "Prevent trial abuse" for ${org.slug ?? org.id}`); return; }
  try {
    // the settings object is replaced as a whole: send the current values with the one change
    await polar.organizations.update(org.id, { subscription_settings: { ...org.subscription_settings, prevent_trial_abuse: true } });
    log(`updated: "Prevent trial abuse" is on for ${org.slug ?? org.id}`);
  } catch (e) {
    log(`note: could not change the organization (${e.statusCode ?? e.message}; the token needs organizations:write); ${manual}`);
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      monthly: { type: 'string' }, yearly: { type: 'string' }, 'studio-monthly': { type: 'string' }, 'studio-yearly': { type: 'string' }, 'webhook-url': { type: 'string' },
      passes: { type: 'string' }, apply: { type: 'boolean', default: false }, 'secret-out': { type: 'string', default: 'polar-webhook-secret' },
    },
  });
  const token = process.env.POLAR_ACCESS_TOKEN?.trim();
  const server = process.env.POLAR_SERVER?.trim() || 'sandbox';
  if (!token) throw new Error('Set POLAR_ACCESS_TOKEN (an organization token with products and webhooks scopes)');
  if (server !== 'sandbox' && server !== 'production') throw new Error('POLAR_SERVER must be sandbox or production');
  const publicUrl = process.env.PUBLIC_URL?.trim().replace(/\/+$/, '');
  const webhookUrl = values['webhook-url'] ?? (publicUrl ? `${publicUrl}/api/billing/polar/webhook` : null);
  if (!webhookUrl || !/^https:\/\//.test(webhookUrl)) throw new Error('Give --webhook-url https://<domain>/api/billing/polar/webhook (or PUBLIC_URL)');
  const prices = {
    monthly: cents(values.monthly, 'monthly'), yearly: cents(values.yearly, 'yearly'),
    studioMonthly: cents(values['studio-monthly'], 'studio-monthly'), studioYearly: cents(values['studio-yearly'], 'studio-yearly'),
  };

  // the SDK is a dependency of the server package
  const require = createRequire(new URL('../server/package.json', import.meta.url));
  const sdk = await import(pathToFileURL(require.resolve('@polar-sh/sdk/2026-10').replace(/index\.cjs$/, 'index.mjs')).href);
  const apiUrl = process.env.POLAR_API_URL?.trim();
  const polar = sdk.createPolar({ accessToken: token, environment: server, ...(apiUrl ? { baseUrl: apiUrl } : {}) });

  console.log(`Polar ${server}${apiUrl ? ` (${apiUrl})` : ''}, ${values.apply ? 'APPLYING' : 'dry run (add --apply to make changes)'}\n`);
  const r = await setup(polar, {
    prices, webhookUrl, apply: values.apply, passes: passesAsked(values.passes), log: (l) => console.log(l),
    writeSecret: async (secret) => {
      await writeFile(values['secret-out'], `${secret}\n`, { mode: 0o600 });
      return values['secret-out'];
    },
  });
  console.log('\nFor /opt/shawarma/.env:');
  console.log(`POLAR_SERVER=${server}`);
  for (const [k, v] of Object.entries(r.env)) console.log(`${k}=${v}`);
  console.log('\nStill by hand in the Polar dashboard: Settings > Customer portal enabled, with changing plans allowed (Pro to Studio) and proration on; "Prevent trial abuse" if a note above says so; and the token for the server needs checkout, customer session, customer and subscription scopes.');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((e) => {
    console.error(`Error: ${e.message}`);
    process.exit(1);
  });
}
