// /billing/studio (/pricing's "Get Studio"): Free gets Studio's checkout, paid Pro is sent to Manage billing,
// Studio is told it has it already.
import { afterEach, beforeAll, expect, test } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadLang, setLang } from '../i18n';
import { StudioUpgrade, studioStep } from './StudioUpgrade';
import type { BillingStatus } from './billingApi';

beforeAll(() => loadLang('ar'));
afterEach(() => setLang('en'));
const prices = { month: 12, year: 120, currency: 'USD' };
const base = (o: Partial<BillingStatus> = {}): BillingStatus => ({
  plan: 'free', status: 'none', ok: true, usedPercent: 0, resetsAt: '2026-12-01T00:00:00.000Z', trial: false, trialEndsAt: null, trialDays: 7,
  canUpgrade: true, cancelAtPeriodEnd: false, periodEnd: null, prices, planPrices: { pro: prices, studio: { month: 29, year: 290, currency: 'USD' } }, canStudio: true, ...o,
});
const page = (s: BillingStatus) => renderToStaticMarkup(<StudioUpgrade onContinue={() => {}} initial={s} />);

test('who gets what: Free and a comp get the checkout, paid Pro (and its trial) Manage billing, Studio nothing', () => {
  expect(studioStep(base())).toBe('checkout');
  expect(studioStep(base({ plan: 'pro', comp: true, canStudio: true }))).toBe('checkout');
  expect(studioStep(base({ plan: 'pro', status: 'active', canStudio: false }))).toBe('portal');
  expect(studioStep(base({ plan: 'pro', status: 'trialing', trial: true, canStudio: false }))).toBe('portal');
  expect(studioStep(base({ plan: 'studio', canStudio: false }))).toBe('already');
});

test('Free: the Studio checkout at $29 a month, starting today with no trial, and a way back to Pro', () => {
  const html = page(base());
  expect(html).toContain('id="upgrade-title">Get Studio<');
  expect(html).toContain('$29 a month');
  expect(html).toContain('$290 a year (two months free)');
  expect(html).toContain('<strong>Studio starts today</strong>');
  expect(html).not.toMatch(/trial ends/);
  expect(html).toContain('See Pro instead');
});

test('paid Pro: change the plan in Manage billing; Studio: already on it (in Saudi Arabic too)', () => {
  expect(page(base({ plan: 'pro', status: 'active', canStudio: false }))).toMatch(/open Manage billing[\s\S]*>Manage billing</);
  expect(page(base({ plan: 'studio', canStudio: false }))).toContain('You’re already on Studio.'.replace('’', "'").replace("'", '&#x27;'));
  setLang('ar');
  expect(page(base())).toContain('اشترك في Studio');
});
