// deploy/polar-setup.mjs against an in-memory Polar: dry run changes nothing, --apply creates only
// what is missing, and a second run finds everything in place.
import { expect, test } from 'vitest';
import { PASSES, type PassKind } from './passes';
import { TRIAL } from './plans';

const mod = '../../../deploy/polar-setup.mjs';
const { setup, cents, WEBHOOK_EVENTS, TRIAL_DAYS, PASS_PRODUCTS, passesAsked } = await import(mod as string);

function fakePolar(opts: { orgWritable?: boolean } = {}) {
  const products: any[] = [];
  const endpoints: any[] = [];
  const org = { id: 'org_1', slug: 'example-org', subscription_settings: { allow_multiple_subscriptions: false, proration_behavior: 'prorate',
    benefit_revocation_grace_period: 14, prevent_trial_abuse: false, allow_customer_updates: true } };
  let n = 0;
  async function* iter<T>(xs: T[]) { yield* xs; }
  return {
    products, endpoints, org,
    api: {
      products: {
        iterList: () => iter(products.filter((p) => !p.is_archived)),
        create: async (b: any) => {
          const p = { id: `prod_${++n}`, is_archived: false, name: b.name, recurring_interval: b.recurring_interval,
            trial_interval: b.trial_interval ?? null, trial_interval_count: b.trial_interval_count ?? null,
            prices: b.prices.map((x: any) => ({ ...x, is_archived: false })) };
          products.push(p);
          return p;
        },
        update: async (id: string, b: any) => Object.assign(products.find((p) => p.id === id), b),
      },
      organizations: {
        iterList: () => iter([org]),
        update: async (_id: string, b: any) => {
          if (opts.orgWritable === false) throw Object.assign(new Error('Forbidden'), { statusCode: 403 });
          Object.assign(org, b);
          return org;
        },
      },
      webhooks: {
        iterListWebhookEndpoints: () => iter(endpoints),
        createWebhookEndpoint: async (b: any) => {
          const e = { id: `wh_${++n}`, secret: 'whsec_test_secret', enabled: true, ...b };
          endpoints.push(e);
          return e;
        },
        updateWebhookEndpoint: async (id: string, b: any) => Object.assign(endpoints.find((e) => e.id === id), b),
      },
    },
  };
}

const URL_ = 'https://shawarma.example/api/billing/polar/webhook';
const NO_PRICES = { monthly: null, yearly: null, studioMonthly: null, studioYearly: null };
const studioProducts = () => [
  { id: 's1', name: 'Shawarma Studio', recurring_interval: 'month', is_archived: false, prices: [], trial_interval: null, trial_interval_count: null },
  { id: 's2', name: 'Shawarma Studio yearly', recurring_interval: 'year', is_archived: false, prices: [], trial_interval: null, trial_interval_count: null },
];

test('dry run reports and changes nothing; --apply creates; a second run is a no-op', async () => {
  const f = fakePolar();
  const secrets: string[] = [];
  const opts = { prices: { monthly: 1200, yearly: 12000, studioMonthly: 2900, studioYearly: 29000 }, webhookUrl: URL_, writeSecret: async (s: string) => { secrets.push(s); return 'file'; } };

  const dry = await setup(f.api, { ...opts, apply: false });
  expect(dry.actions).toHaveLength(8);
  expect(f.org.subscription_settings.prevent_trial_abuse).toBe(false);
  expect(f.products).toHaveLength(0);
  expect(f.endpoints).toHaveLength(0);

  const applied = await setup(f.api, { ...opts, apply: true });
  expect(f.products.map((p) => [p.name, p.recurring_interval, p.prices[0].price_amount, p.trial_interval, p.trial_interval_count])).toEqual([
    ['Shawarma Pro', 'month', 1200, 'day', 7], ['Shawarma Pro yearly', 'year', 12000, 'day', 7],
    // Studio: no trial
    ['Shawarma Studio', 'month', 2900, null, null], ['Shawarma Studio yearly', 'year', 29000, null, null],
    ['Shawarma top-up $10', null, 1000, null, null], ['Shawarma top-up $20', null, 2000, null, null],
  ]);
  expect(applied.env.POLAR_PRODUCT_STUDIO_MONTHLY).toBe(f.products[2].id);
  expect(applied.env.POLAR_PRODUCT_STUDIO_YEARLY).toBe(f.products[3].id);
  expect(applied.env.POLAR_PRODUCT_TOPUP_10).toBe(f.products[4].id);
  expect(applied.env.POLAR_PRODUCT_TOPUP_20).toBe(f.products[5].id);
  expect(applied.env).not.toHaveProperty('POLAR_PRODUCT_TOPUP_5');
  // the whole settings object is sent back, with only the trial-abuse switch changed
  expect(f.org.subscription_settings).toMatchObject({ prevent_trial_abuse: true, benefit_revocation_grace_period: 14, allow_customer_updates: true });
  expect(f.endpoints[0]).toMatchObject({ url: URL_, format: 'raw', events: WEBHOOK_EVENTS, api_version: '2026-10' });
  expect(applied.env.POLAR_PRODUCT_PRO_MONTHLY).toBe(f.products[0].id);
  expect(applied.env.POLAR_WEBHOOK_SECRET).not.toContain('whsec');
  expect(secrets).toEqual(['whsec_test_secret']);

  const again = await setup(f.api, { ...opts, prices: NO_PRICES, apply: true });
  expect(again.actions).toEqual([]);
  expect(f.products).toHaveLength(6);
  expect(again.env.POLAR_PRODUCT_PRO_YEARLY).toBe(f.products[1].id);
});

test('an existing endpoint missing events is updated, not duplicated', async () => {
  const f = fakePolar();
  f.endpoints.push({ id: 'wh_old', url: URL_, format: 'raw', api_version: '2026-10', enabled: true, events: ['order.paid'] });
  f.products.push({ id: 'p1', name: 'Shawarma Pro', recurring_interval: 'month', is_archived: false, prices: [] },
    { id: 'p2', name: 'Shawarma Pro yearly', recurring_interval: 'year', is_archived: false, prices: [] }, ...studioProducts());
  await setup(f.api, { prices: NO_PRICES, webhookUrl: URL_, apply: true, writeSecret: async () => 'x' });
  expect(f.endpoints).toHaveLength(1);
  expect(new Set(f.endpoints[0].events)).toEqual(new Set(WEBHOOK_EVENTS));
});

test('a missing product without a price is an error; prices are whole cents', async () => {
  await expect(setup(fakePolar().api, { prices: NO_PRICES, webhookUrl: URL_, apply: false, writeSecret: async () => 'x' }))
    .rejects.toThrow('--monthly');
  expect(cents('12', 'monthly')).toBe(1200);
  expect(cents('9.99', 'monthly')).toBe(999);
  expect(cents(undefined, 'monthly')).toBeNull();
  for (const bad of ['12.345', '0.10', 'abc', '-5']) expect(() => cents(bad, 'monthly')).toThrow();
});

test('the trial matches the app; existing products without it get it; no organizations:write is a note, not a failure', async () => {
  expect(TRIAL_DAYS).toBe(TRIAL.days);
  const f = fakePolar({ orgWritable: false });
  f.products.push({ id: 'p1', name: 'Shawarma Pro', recurring_interval: 'month', is_archived: false, prices: [], trial_interval: null, trial_interval_count: null },
    { id: 'p2', name: 'Shawarma Pro yearly', recurring_interval: 'year', is_archived: false, prices: [], trial_interval: 'day', trial_interval_count: 7 },
    { id: 'p3', name: 'Shawarma top-up $10', recurring_interval: null, is_archived: false, prices: [] },
    { id: 'p4', name: 'Shawarma top-up $20', recurring_interval: null, is_archived: false, prices: [] }, ...studioProducts());
  f.endpoints.push({ id: 'wh_1', url: URL_, format: 'raw', api_version: '2026-10', enabled: true, events: WEBHOOK_EVENTS });
  const lines: string[] = [];
  const r = await setup(f.api, { prices: NO_PRICES, webhookUrl: URL_, apply: true, writeSecret: async () => 'x', log: (l: string) => lines.push(l) });
  expect(r.actions).toEqual(['set a 7-day trial on "Shawarma Pro" (was no trial)', 'turn on "Prevent trial abuse" for example-org']);
  expect(f.products[0]).toMatchObject({ trial_interval: 'day', trial_interval_count: 7 });
  expect(lines.some((l) => l.includes('organizations:write') && l.includes('Prevent trial abuse'))).toBe(true);
  expect(f.org.subscription_settings.prevent_trial_abuse).toBe(false);
});

test('the old $5 top-up still on sale in Polar: the $20 is created next to it, and a note says to archive the $5', async () => {
  const f = fakePolar();
  f.products.push({ id: 'p1', name: 'Shawarma Pro', recurring_interval: 'month', is_archived: false, prices: [], trial_interval: 'day', trial_interval_count: 7 },
    { id: 'p2', name: 'Shawarma Pro yearly', recurring_interval: 'year', is_archived: false, prices: [], trial_interval: 'day', trial_interval_count: 7 },
    { id: 'p5', name: 'Shawarma top-up $5', recurring_interval: null, is_archived: false, prices: [] },
    { id: 'p10', name: 'Shawarma top-up $10', recurring_interval: null, is_archived: false, prices: [] }, ...studioProducts());
  f.endpoints.push({ id: 'wh_1', url: URL_, format: 'raw', api_version: '2026-10', enabled: true, events: WEBHOOK_EVENTS });
  const lines: string[] = [];
  const dry = await setup(f.api, { prices: NO_PRICES, webhookUrl: URL_, apply: false, writeSecret: async () => 'x', log: (l: string) => lines.push(l) });
  expect(dry.actions).toContain('create product "Shawarma top-up $20" (one-time, $20.00)');
  expect(dry.env.POLAR_PRODUCT_TOPUP_10).toBe('p10');
  expect(lines.some((l) => l.includes('"Shawarma top-up $5"') && l.includes('archive'))).toBe(true);
  expect(f.products.find((p) => p.id === 'p5').is_archived).toBe(false);   // never archived by the script
});

test('Studio: its prices match the app, it is made without a trial, a trial found on it is taken off, and a missing one needs --studio-monthly', async () => {
  const { PLAN_PRICES } = await import('./plans');
  const { STUDIO_PRICES } = await import(mod as string);
  expect(STUDIO_PRICES).toEqual({ monthly: PLAN_PRICES.studio.month, yearly: PLAN_PRICES.studio.year });
  const f = fakePolar();
  f.products.push({ id: 'p1', name: 'Shawarma Pro', recurring_interval: 'month', is_archived: false, prices: [], trial_interval: 'day', trial_interval_count: 7 },
    { id: 'p2', name: 'Shawarma Pro yearly', recurring_interval: 'year', is_archived: false, prices: [], trial_interval: 'day', trial_interval_count: 7 });
  await expect(setup(f.api, { prices: NO_PRICES, webhookUrl: URL_, apply: false, writeSecret: async () => 'x' })).rejects.toThrow('--studio-monthly');
  const studio = studioProducts();
  Object.assign(studio[1], { trial_interval: 'day', trial_interval_count: 7 });
  f.products.push(...studio);
  const r = await setup(f.api, { prices: NO_PRICES, webhookUrl: URL_, apply: true, writeSecret: async () => 'x' });
  expect(r.actions).toContain('take the trial off "Shawarma Studio yearly" (was 7 day)');
  expect(f.products.find((p) => p.id === 's2')).toMatchObject({ trial_interval: null, trial_interval_count: null });
  expect(r.env).toMatchObject({ POLAR_PRODUCT_STUDIO_MONTHLY: 's1', POLAR_PRODUCT_STUDIO_YEARLY: 's2' });
});

test('the passes are made only when asked for by name, one-time, at the price the card shows', async () => {
  expect(PASS_PRODUCTS.map((p: any) => [p.pass, p.cents])).toEqual(Object.entries(PASSES).map(([k, p]) => [k as PassKind, p.priceUsd * 100]));
  expect(passesAsked(undefined)).toEqual([]);
  expect(() => passesAsked('gold')).toThrow('--passes');
  const f = fakePolar();
  const opts = { prices: { monthly: 1200, yearly: 12000, studioMonthly: 2900, studioYearly: 29000 }, webhookUrl: URL_, writeSecret: async () => 'file', apply: true };
  const without = await setup(f.api, opts);
  expect(JSON.stringify([without.env, f.products])).not.toMatch(/pass/i);
  const dry = await setup(f.api, { ...opts, apply: false, passes: passesAsked('game') });
  expect(dry.actions).toEqual(['create product "Shawarma Game pass" (one-time, $19.00)']);
  const r = await setup(f.api, { ...opts, passes: passesAsked('game') });
  expect(f.products.at(-1)).toMatchObject({ name: 'Shawarma Game pass', recurring_interval: null, trial_interval: null, prices: [{ price_amount: 1900, price_currency: 'usd' }] });
  expect(r.env.POLAR_PRODUCT_GAME_PASS).toBe(f.products.at(-1).id);
  expect(r.env).not.toHaveProperty('POLAR_PRODUCT_SEASON_PASS');
  expect((await setup(f.api, { ...opts, passes: passesAsked('game') })).actions).toEqual([]);
});
