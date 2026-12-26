import { expect, test } from 'vitest';
import { fontPreloads } from './head';

const opts = { fontHref: '/assets/Geist-x.woff2', arFonts: { text: ['/assets/IBMPlexSansArabic-400-arabic-x.woff2', '/assets/IBMPlexSansArabic-600-arabic-x.woff2'], hero: ['/assets/IBMPlexSansArabic-500-arabic-x.woff2'] } };
const hrefs = (tags: string[]) => tags.map((t) => /href="([^"]+)"/.exec(t)![1]);

test('English pages preload only the Latin face', () => {
  expect(hrefs(fontPreloads({ lang: 'en', page: 'landing' }, opts))).toEqual(['/assets/Geist-x.woff2']);
});
test('Arabic pages also preload IBM Plex Sans Arabic; the home page its Black for the first words', () => {
  expect(hrefs(fontPreloads({ lang: 'ar', page: 'pricing' }, opts))).toEqual(['/assets/Geist-x.woff2', '/assets/IBMPlexSansArabic-400-arabic-x.woff2', '/assets/IBMPlexSansArabic-600-arabic-x.woff2']);
  expect(hrefs(fontPreloads({ lang: 'ar', page: 'landing' }, opts))).toContain('/assets/IBMPlexSansArabic-500-arabic-x.woff2');
  for (const tag of fontPreloads({ lang: 'ar', page: 'landing' }, opts)) expect(tag).toMatch(/as="font" type="font\/woff2" crossorigin/);
});
