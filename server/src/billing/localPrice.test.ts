import { describe, expect, test, vi } from 'vitest';
import { FakePolarApi, type ProductPricing } from './polar';
import { checkoutMatches, countryHeader, createSarGuard, pricingMatches, SAR_PRICES, sarAvailable, sarSwitchOn, visitorCountry, type PriceItem } from './localPrice';

const products = { month: 'prod_month', year: 'prod_year', studioMonth: 'prod_sm', studioYear: 'prod_sy', topup10: 'prod_t10', topup20: 'prod_t20' };
const usd = (cents: number) => ({ currency: 'usd', amountCents: cents, taxBehavior: null });
const sar = (riyals: number, taxBehavior: 'inclusive' | 'exclusive' | 'location' | null = 'inclusive') => ({ currency: 'sar', amountCents: riyals * 100, taxBehavior });
const pricing = (...prices: ProductPricing['prices']): ProductPricing => ({ prices, defaultTaxBehavior: null });
const header = (h: Record<string, string>) => ({ req: { header: (k: string) => h[k.toLowerCase()] } }) as never;

describe('the config and the switch', () => {
  test('Pro monthly has a riyal price, SAR 49, and one track\'s download, SAR 19; no other price is set', () => {
    expect(SAR_PRICES).toEqual({ 'pro-month': 49, 'pro-year': null, 'studio-month': null, 'studio-year': null, 'topup-10': null, 'topup-20': null, track: 19 });
  });
  test('off unless SHAWARMA_PRICE_SAR=on', () => {
    expect(sarSwitchOn({})).toBe(false);
    expect(sarSwitchOn({ SHAWARMA_PRICE_SAR: '' })).toBe(false);
    expect(sarSwitchOn({ SHAWARMA_PRICE_SAR: '1' })).toBe(false);
    expect(sarSwitchOn({ SHAWARMA_PRICE_SAR: 'off' })).toBe(false);
    expect(sarSwitchOn({ SHAWARMA_PRICE_SAR: ' ON ' })).toBe(true);
  });
});

describe('the visitor\'s country', () => {
  const CF = { SHAWARMA_COUNTRY_HEADER: 'CF-IPCountry' };
  test('no header is trusted by default: with SHAWARMA_COUNTRY_HEADER unset nobody has a country, whatever the request says', () => {
    for (const env of [{}, { SHAWARMA_COUNTRY_HEADER: '' }, { SHAWARMA_COUNTRY_HEADER: '  ' }, { SHAWARMA_COUNTRY_HEADER: 'bad header!' }]) {
      expect(countryHeader(env)).toBeNull();
      expect(visitorCountry(header({ 'cf-ipcountry': 'SA', 'x-country': 'SA', 'x-vercel-ip-country': 'SA' }), env)).toBeNull();
    }
  });
  test('the header the owner named, upper case; not a country: null; the language says nothing', () => {
    expect(countryHeader(CF)).toBe('cf-ipcountry');
    expect(visitorCountry(header({ 'cf-ipcountry': 'SA' }), CF)).toBe('SA');
    expect(visitorCountry(header({ 'cf-ipcountry': 'sa' }), CF)).toBe('SA');
    expect(visitorCountry(header({ 'cf-ipcountry': 'XX' }), CF)).toBeNull();
    expect(visitorCountry(header({ 'cf-ipcountry': 'T1' }), CF)).toBeNull();
    expect(visitorCountry(header({}), CF)).toBeNull();
    expect(visitorCountry(header({ 'accept-language': 'ar-SA', 'x-ui-lang': 'ar' }), CF)).toBeNull();
  });
  test('another edge names its own header (SHAWARMA_COUNTRY_HEADER)', () => {
    const env = { SHAWARMA_COUNTRY_HEADER: 'X-Country' };
    expect(visitorCountry(header({ 'x-country': 'SA' }), env)).toBe('SA');
    expect(visitorCountry(header({ 'cf-ipcountry': 'SA' }), env)).toBeNull();
  });
  test('riyals can be shown with the switch on; a country header is optional (the bundled list of Saudi address ranges says who is in Saudi Arabia)', () => {
    expect(sarAvailable({})).toEqual({ on: false });
    expect(sarAvailable({ SHAWARMA_COUNTRY_HEADER: 'CF-IPCountry' })).toEqual({ on: false });
    expect(sarAvailable({ SHAWARMA_PRICE_SAR: 'off' })).toEqual({ on: false });
    expect(sarAvailable({ SHAWARMA_PRICE_SAR: 'on' })).toEqual({ on: true });
    expect(sarAvailable({ SHAWARMA_PRICE_SAR: 'on', ...CF })).toEqual({ on: true });
  });
});

describe("the visitor's country from the bundled list of Saudi address ranges", () => {
  // 2.88.0.1 is in a Saudi range, 8.8.8.8 is not (billing/country.test.ts checks both against the list)
  const SA_ADDR = '2.88.0.1';
  const OTHER = '8.8.8.8';
  /** A request whose connection comes from `peer`, with these headers. */
  const from = (peer: string | undefined, h: Record<string, string> = {}) =>
    ({ req: { header: (k: string) => h[k.toLowerCase()] }, env: { incoming: { socket: { remoteAddress: peer } } } }) as never;
  const PROXY = { TRUST_PROXY: '1' };

  test('no proxy (TRUST_PROXY unset): the country is the one of the connection itself', () => {
    expect(visitorCountry(from(SA_ADDR), {})).toBe('SA');
    expect(visitorCountry(from(`::ffff:${SA_ADDR}`), {})).toBe('SA');
    expect(visitorCountry(from(OTHER), {})).toBeNull();
    expect(visitorCountry(from('127.0.0.1'), {})).toBeNull();
    expect(visitorCountry(from(undefined), {})).toBeNull();
  });
  test('no proxy: X-Forwarded-For is not read at all, so a client cannot say it is in Saudi Arabia', () => {
    expect(visitorCountry(from(OTHER, { 'x-forwarded-for': SA_ADDR }), {})).toBeNull();
    expect(visitorCountry(from(OTHER, { 'x-forwarded-for': SA_ADDR }), { TRUST_PROXY: '0' })).toBeNull();
    expect(visitorCountry(from(OTHER, { 'x-forwarded-for': SA_ADDR }), { TRUST_PROXY: 'true' })).toBeNull();
  });
  test('behind the site\'s own proxy (TRUST_PROXY=1): the address the proxy wrote in X-Forwarded-For', () => {
    expect(visitorCountry(from('172.18.0.5', { 'x-forwarded-for': SA_ADDR }), PROXY)).toBe('SA');
    expect(visitorCountry(from('172.18.0.5', { 'x-forwarded-for': OTHER }), PROXY)).toBeNull();
    expect(visitorCountry(from('172.18.0.5', { 'x-forwarded-for': '2a02:cb80:1:2::9' }), PROXY)).toBe('SA');
    // the proxy's own address is never the visitor's, wherever the proxy is
    expect(visitorCountry(from(SA_ADDR, { 'x-forwarded-for': OTHER }), PROXY)).toBeNull();
  });
  test('no other header about the address or the country is read', () => {
    const lies = { 'x-real-ip': SA_ADDR, 'x-client-ip': SA_ADDR, 'cf-connecting-ip': SA_ADDR, 'true-client-ip': SA_ADDR, forwarded: `for=${SA_ADDR}`, 'x-forwarded': SA_ADDR,
      'x-original-forwarded-for': SA_ADDR, 'x-shawarma-client': SA_ADDR, 'cf-ipcountry': 'SA', 'x-country': 'SA', 'x-vercel-ip-country': 'SA', 'accept-language': 'ar-SA' };
    expect(visitorCountry(from(OTHER, lies), {})).toBeNull();
    expect(visitorCountry(from('172.18.0.5', { ...lies, 'x-forwarded-for': OTHER }), PROXY)).toBeNull();
  });
  test('with a header named too: Saudi Arabia when the header OR the list says so; another country only from the header', () => {
    const env = { ...PROXY, SHAWARMA_COUNTRY_HEADER: 'CF-IPCountry' };
    expect(visitorCountry(from('172.18.0.5', { 'x-forwarded-for': OTHER, 'cf-ipcountry': 'SA' }), env)).toBe('SA');
    expect(visitorCountry(from('172.18.0.5', { 'x-forwarded-for': SA_ADDR, 'cf-ipcountry': 'AE' }), env)).toBe('SA');
    expect(visitorCountry(from('172.18.0.5', { 'x-forwarded-for': SA_ADDR }), env)).toBe('SA');
    expect(visitorCountry(from('172.18.0.5', { 'x-forwarded-for': OTHER, 'cf-ipcountry': 'AE' }), env)).toBe('AE');
    expect(visitorCountry(from('172.18.0.5', { 'x-forwarded-for': OTHER }), env)).toBeNull();
  });
  test('an address that is not one (a broken proxy line) is nobody: dollars', () => {
    for (const bad of ['', 'unknown', 'SA', `${SA_ADDR}:443`, `[${SA_ADDR}]`, '2.88.0', `for=${SA_ADDR}`]) {
      expect(visitorCountry(from('172.18.0.5', { 'x-forwarded-for': bad }), PROXY), bad).toBeNull();
    }
  });
});

describe('what Polar must have (pricingMatches)', () => {
  test('a riyal price of the amount with tax inside, or by location', () => {
    expect(pricingMatches(pricing(usd(1200), sar(49)), 49)).toEqual({ ok: true });
    expect(pricingMatches(pricing(usd(1200), sar(49, 'location')), 49)).toEqual({ ok: true });
  });
  test('a price with no tax behaviour takes the organization\'s default', () => {
    expect(pricingMatches({ prices: [sar(49, null)], defaultTaxBehavior: 'location' }, 49).ok).toBe(true);
    expect(pricingMatches({ prices: [sar(49, null)], defaultTaxBehavior: 'exclusive' }, 49).ok).toBe(false);
    expect(pricingMatches({ prices: [sar(49, null)], defaultTaxBehavior: null }, 49).ok).toBe(false);
  });
  test('no riyal price, another amount, tax on top, or two riyal prices: no', () => {
    expect(pricingMatches(pricing(usd(1200)), 49).ok).toBe(false);
    expect(pricingMatches(pricing(sar(45)), 49).ok).toBe(false);
    expect(pricingMatches(pricing(sar(49, 'exclusive')), 49).ok).toBe(false);
    expect(pricingMatches(pricing(sar(49), sar(51)), 49).ok).toBe(false);
  });
});

describe('what a riyal checkout must say (checkoutMatches)', () => {
  test('SAR, tax inside, the amount', () => {
    expect(checkoutMatches({ currency: 'sar', amount: 4900, totalAmount: 4900, netAmount: 4261, taxAmount: 639, taxBehavior: 'inclusive' }, 49)).toEqual({ ok: true });
    // Polar reports the price net of the tax inside it
    expect(checkoutMatches({ currency: 'sar', amount: 4261, totalAmount: 4900, netAmount: 4261, taxAmount: 639, taxBehavior: 'inclusive' }, 49).ok).toBe(true);
    // a trial: nothing due today, the price is still SAR 49
    expect(checkoutMatches({ currency: 'SAR', amount: 4900, totalAmount: 0, taxBehavior: null }, 49).ok).toBe(true);
  });
  test('dollars, tax on top, another amount, or nothing said: no', () => {
    expect(checkoutMatches({ currency: 'usd', amount: 1200 }, 49).ok).toBe(false);
    expect(checkoutMatches({ currency: 'sar', amount: 4900, totalAmount: 5635, taxAmount: 735, netAmount: 4900, taxBehavior: 'exclusive' }, 49).ok).toBe(false);
    expect(checkoutMatches({ currency: 'sar', amount: 4900, totalAmount: 5635, taxBehavior: 'inclusive' }, 49).ok).toBe(false);
    expect(checkoutMatches({ currency: 'sar', amount: 5175, totalAmount: 5175 }, 49).ok).toBe(false);
    expect(checkoutMatches({}, 49).ok).toBe(false);
  });
});

describe('the guard', () => {
  const setup = (o: { on?: boolean; prices?: Partial<Record<PriceItem, number | null>>; polar?: FakePolarApi } = {}) => {
    const polar = o.polar ?? new FakePolarApi();
    let at = 1_000_000;
    const alerts: string[] = [];
    const guard = createSarGuard({
      on: o.on ?? true, polar, products, prices: { ...SAR_PRICES, ...o.prices }, now: () => at, alert: (m) => alerts.push(m),
    });
    return { polar, guard, alerts, pass: (ms: number) => { at += ms; } };
  };

  test('switch off: no offer for anyone, nothing configured, Polar is never asked', async () => {
    const { guard, polar } = setup({ on: false });
    polar.pricing.set('prod_month', pricing(usd(1200), sar(49)));
    await guard.refresh();
    expect(guard.on).toBe(false);
    expect(guard.offerFor('SA')).toBeNull();
    expect(guard.configured('pro-month')).toBeNull();
    expect(polar.pricingReads).toEqual([]);
  });

  test('switch on and Polar agrees: Saudi Arabia gets SAR 49 for Pro monthly only; every other country, and no country, gets dollars', async () => {
    const { guard, polar } = setup();
    polar.pricing.set('prod_month', pricing(usd(1200), sar(49)));
    // before Polar answered: dollars
    expect(guard.offerFor('SA')).toBeNull();
    await guard.refresh();
    expect(guard.offerFor('SA')).toEqual({ currency: 'SAR', vatIncluded: true, amounts: { 'pro-month': 49 } });
    for (const country of ['AE', 'KW', 'QA', 'BH', 'OM', 'US', 'EG', null]) expect(guard.offerFor(country)).toBeNull();
    // only the item with an amount is read from Polar
    expect(new Set(polar.pricingReads)).toEqual(new Set(['prod_month']));
    expect(guard.configured('pro-month')).toBe(49);
    expect(guard.configured('pro-year')).toBeNull();
  });

  test('an item with no amount stays in dollars; one the owner fills in later shows once Polar has it', async () => {
    const { guard, polar } = setup({ prices: { 'pro-year': 490, 'studio-month': 119 } });
    polar.pricing.set('prod_month', pricing(usd(1200), sar(49)));
    polar.pricing.set('prod_year', pricing(usd(12000), sar(490)));
    polar.pricing.set('prod_sm', pricing(usd(2900)));   // not added in Polar yet
    await guard.refresh();
    expect(guard.offerFor('SA')?.amounts).toEqual({ 'pro-month': 49, 'pro-year': 490 });
  });

  test('Polar does not have the price (or another amount, or tax on top): dollars, and one alert', async () => {
    for (const p of [pricing(usd(1200)), pricing(usd(1200), sar(45)), pricing(usd(1200), sar(49, 'exclusive'))]) {
      const { guard, polar, alerts } = setup();
      polar.pricing.set('prod_month', p);
      await guard.refresh();
      await guard.refresh();
      expect(guard.offerFor('SA')).toBeNull();
      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatch(/^SAR price for pro-month is not shown: /);
      // still "configured": a checkout for it names its currency, so Polar cannot pick riyals by itself
      expect(guard.configured('pro-month')).toBe(49);
    }
  });

  test('the answer is kept: page loads inside 10 minutes ask Polar nothing; after that one read in the background', async () => {
    const { guard, polar, pass } = setup();
    polar.pricing.set('prod_month', pricing(usd(1200), sar(49)));
    await guard.refresh();
    for (let i = 0; i < 50; i++) guard.offerFor('SA');
    expect(polar.pricingReads).toHaveLength(1);
    pass(11 * 60_000);
    for (let i = 0; i < 50; i++) expect(guard.offerFor('SA')).not.toBeNull();
    await vi.waitFor(() => expect(polar.pricingReads).toHaveLength(2));
  });

  test('the owner changes the price in Polar: riyals go within the next check', async () => {
    const { guard, polar, pass } = setup();
    polar.pricing.set('prod_month', pricing(usd(1200), sar(49)));
    await guard.refresh();
    polar.pricing.set('prod_month', pricing(usd(1200), sar(55)));
    pass(11 * 60_000);
    guard.offerFor('SA');
    await vi.waitFor(() => expect(guard.offerFor('SA')).toBeNull());
  });

  test('Polar cannot be read: the last answer holds for an hour, then dollars', async () => {
    const { guard, polar, pass } = setup();
    polar.pricing.set('prod_month', pricing(usd(1200), sar(49)));
    await guard.refresh();
    polar.pricing.clear();   // the fake now throws
    pass(30 * 60_000);
    await guard.refresh();
    expect(guard.offerFor('SA')).not.toBeNull();
    pass(31 * 60_000);
    await guard.refresh();
    expect(guard.offerFor('SA')).toBeNull();
  });

  test('a checkout that did not match turns the item off until a restart, with one alert', async () => {
    const { guard, polar, alerts } = setup();
    polar.pricing.set('prod_month', pricing(usd(1200), sar(49)));
    await guard.refresh();
    guard.fail('pro-month', 'currency usd');
    expect(guard.offerFor('SA')).toBeNull();
    await guard.refresh();
    expect(guard.offerFor('SA')).toBeNull();
    expect(alerts).toEqual(['SAR price for pro-month is not shown: a checkout did not match (currency usd)']);
  });
});
