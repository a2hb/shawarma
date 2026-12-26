import { expect, test } from 'vitest';
import { langRedirectFor, markdownFileFor, pageFileFor } from './appStatic';

test('Arabic pages are served from dist/site/ar; the studio shell is the same in both languages', () => {
  expect(pageFileFor('/ar', false)).toBe('/site/ar/index.html');
  expect(pageFileFor('/ar', true)).toBe('/index.html');
  expect(pageFileFor('/ar/pricing', true)).toBe('/site/ar/pricing/index.html');
  expect(pageFileFor('/ar/learn/tutorial', true)).toBe('/site/ar/learn/tutorial/index.html');
  expect(pageFileFor('/ar/billing/success', true)).toBe('/index.html');
  expect(pageFileFor('/ar/open', true)).toBe('/index.html');
  expect(pageFileFor('/pricing', true)).toBe('/site/pricing/index.html');
  // not a page of ours: left to the 404 handling
  expect(pageFileFor('/ar/nothing-here', true)).toBe('/ar/nothing-here');
  expect(markdownFileFor('/ar/index.md')).toBe('/site/ar/index.md');
  expect(markdownFileFor('/ar/pricing.md')).toBe('/site/ar/pricing.md');
  expect(markdownFileFor('/ar/nothing.md')).toBeNull();
});

test('a saved choice wins; an Arabic browser goes to /ar on its first visit; an English browser stays on /ar links', () => {
  expect(langRedirectFor('/pricing', undefined, 'ar-SA,ar;q=0.9,en;q=0.5')).toBe('/ar/pricing');
  expect(langRedirectFor('/', undefined, 'ar')).toBe('/ar');
  expect(langRedirectFor('/pricing', undefined, 'en-US,en')).toBeNull();
  expect(langRedirectFor('/ar/pricing', undefined, 'en-US,en')).toBeNull();
  expect(langRedirectFor('/ar/pricing', 'lang=en', 'ar')).toBe('/pricing');
  expect(langRedirectFor('/learn', 'x=1; lang=ar', 'en')).toBe('/ar/learn');
  // files, the API and the admin view never move
  expect(langRedirectFor('/assets/x.js', 'lang=ar', 'ar')).toBeNull();
  expect(langRedirectFor('/admin', 'lang=ar', 'ar')).toBeNull();
  expect(langRedirectFor('/nothing-here', 'lang=ar', 'ar')).toBeNull();
});
