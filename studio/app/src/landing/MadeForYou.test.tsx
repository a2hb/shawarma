// "A track made for your next video" (/made-for-you, behind SHAWARMA_MADE_FOR_YOU): a plain page, SAR 59 and SAR 149,
// one button to the contact form with the request filled in; no payment, no person named, not indexed or listed.
import { afterEach, beforeAll, expect, test } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadLang, setLang } from '../i18n';
import { askHref, MadeForYou, MADE_FOR_YOU_SAR } from './MadeForYou';
import { ALL_DRAFT_ROUTES, ALL_PUBLIC_ROUTES, madeForYouRoute } from '../seo/routes';

beforeAll(() => loadLang('ar'));
afterEach(() => setLang('en'));

test('the page: the two prices in riyals, one button to the contact form as a request, and no payment', () => {
  expect(MADE_FOR_YOU_SAR).toEqual({ one: 59, three: 149 });
  const html = renderToStaticMarkup(<MadeForYou />);
  expect(html).toContain('A track made for your next video');
  expect(html).toContain('SAR 59');
  expect(html).toContain('SAR 149');
  expect(html).toContain('Nothing is paid on this page');
  const ask = askHref();
  expect(ask.startsWith('/contact?request=')).toBe(true);
  expect(decodeURIComponent(ask)).toContain('one (SAR 59) or three (SAR 149)');
  expect(html).not.toMatch(/checkout|polar/i);
  expect(html).not.toMatch(/royalty|\bsong\b/i);
});

test('Arabic: Saudi words, riyals, the button to the Arabic contact form', () => {
  setLang('ar');
  const html = renderToStaticMarkup(<MadeForYou />);
  expect(html).toContain('لحن نسويه لفيديوك الجاي');
  expect(html).toContain('59 ريال');
  expect(askHref().startsWith('/ar/contact?request=')).toBe(true);
});

test('a draft route in both languages (noindex, in no list), never a public one', () => {
  expect(madeForYouRoute('en').draft).toBe(true);
  expect(ALL_DRAFT_ROUTES.map((r) => r.path)).toEqual(expect.arrayContaining(['/made-for-you', '/ar/made-for-you']));
  expect(ALL_PUBLIC_ROUTES.map((r) => r.path)).not.toContain('/made-for-you');
});
