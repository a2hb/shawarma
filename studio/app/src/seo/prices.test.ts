import { expect, test } from 'vitest';
import { usd, yearlySaving } from '../landing/proPrices';
import { loadPrices, showSignedIn } from './prices';

test('prices read as dollars, and the yearly saving in months', () => {
  expect(usd(12)).toBe('$12');
  expect(usd(9.5)).toBe('$9.50');
  expect(yearlySaving({ month: 12, year: 120 })).toBe('two months free');
  expect(yearlySaving({ month: 10, year: 110 })).toBe('one month free');
  expect(yearlySaving({ month: 12, year: 144 })).toBeNull();
});

/** Just enough of a Document: elements with data-price. */
function fakeDoc(keys: string[]) {
  const els = keys.map((k) => ({ dataset: { price: k }, textContent: 'old' }));
  return { els, doc: { querySelector: () => els[0] ?? null, querySelectorAll: () => els } as unknown as Document };
}

test("the page takes the server's prices; a failure keeps the prerendered ones", async () => {
  const { els, doc } = fakeDoc(['month', 'year', 'saving']);
  await loadPrices(doc, (async () => new Response(JSON.stringify({ prices: { month: 15, year: 150 } }))) as typeof fetch);
  expect(els.map((e) => e.textContent)).toEqual(['$15', '$150', ' (two months free)']);
  const kept = fakeDoc(['month']);
  await loadPrices(kept.doc, (async () => { throw new Error('offline'); }) as typeof fetch);
  await loadPrices(kept.doc, (async () => new Response('nope', { status: 500 })) as typeof fetch);
  expect(kept.els[0].textContent).toBe('old');
});

/** Just enough of the header: the one pill, or none. */
function fakeHeader(href: string | null) {
  const pill = href === null ? null : { textContent: 'Sign in', attrs: { href } as Record<string, string>, setAttribute(k: string, v: string) { this.attrs[k] = v; }, getAttribute(k: string) { return this.attrs[k] ?? null; } };
  return { pill, doc: { querySelector: (q: string) => (q === '.ld-nav .ld-pill' ? pill : q === '[data-price]' ? {} : null), querySelectorAll: () => [] } as unknown as Document };
}
const pricing = (signedIn?: boolean) => (async () => new Response(JSON.stringify({ prices: { month: 12, year: 120 }, signedIn }))) as unknown as typeof fetch;

test('signed in, the header stops asking to sign in and goes to My tracks', async () => {
  const { pill, doc } = fakeHeader('/auth/google?return=/pricing');
  await loadPrices(doc, pricing(true));
  expect(pill!.textContent).toBe('My tracks');
  expect(pill!.getAttribute('href')).toBe('/');
});

test('signed out, the header stays as it was built', async () => {
  const { pill, doc } = fakeHeader('/auth/google?return=/pricing');
  await loadPrices(doc, pricing(false));
  expect(pill!.textContent).toBe('Sign in');
  expect(pill!.getAttribute('href')).toBe('/auth/google?return=/pricing');
});

test('the coming-soon header (Get notified, no sign-in link) is left alone', () => {
  const { pill, doc } = fakeHeader('/#notify');
  showSignedIn(doc);
  expect(pill!.textContent).toBe('Sign in');
  expect(pill!.getAttribute('href')).toBe('/#notify');
});

test("Studio's prices on /pricing (data-price studio-*) take the server's studio prices; Pro's keys keep Pro's", async () => {
  const { els, doc } = fakeDoc(['month', 'studio-month', 'studio-year', 'studio-saving']);
  await loadPrices(doc, (async () => new Response(JSON.stringify({ prices: { month: 12, year: 120 }, studio: { prices: { month: 30, year: 300 } } }))) as typeof fetch);
  expect(els.map((e) => e.textContent)).toEqual(['$12', '$30', '$300', ' (two months free)']);
});
