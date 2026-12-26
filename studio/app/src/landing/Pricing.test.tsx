// /pricing with three plans: Free, Pro (recommended) and Studio, in English and Saudi Arabic.
import { afterEach, beforeAll, expect, test } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { RIGHTS_MAKING, RIGHTS_SHORT, RIGHTS_TERMS } from '@shawarma/shared';
import { loadLang, setLang } from '../i18n';
import { Pricing } from './Pricing';
import { Terms } from './Terms';

beforeAll(() => loadLang('ar'));
afterEach(() => setLang('en'));

test('three plans side by side: Free, Pro marked recommended, Studio with its prices and what it adds', () => {
  const html = renderToStaticMarkup(<Pricing />);
  expect([...html.matchAll(/<section class="ld-plan[^"]*" aria-labelledby="plan-(\w+)"/g)].map((m) => m[1])).toEqual(['free', 'pro', 'studio']);
  const pro = html.slice(html.indexOf('aria-labelledby="plan-pro"'), html.indexOf('aria-labelledby="plan-studio"'));
  expect(pro).toContain('Recommended');
  expect(pro).toContain(RIGHTS_SHORT.pro.en);
  const studio = html.slice(html.indexOf('aria-labelledby="plan-studio"'));
  expect(studio).toContain('<span data-price="studio-month">$29</span> a month');
  expect(studio).toContain('<span data-price="studio-year">$290</span> a year');
  expect(studio).toContain('two months free');
  expect(studio).toContain('About 150 changes in the chat a month');
  expect(studio).toContain('1,000 projects and 20 GB of files');
  expect(studio).toContain(RIGHTS_SHORT.studio.en);
  expect(studio).toContain('href="/billing/studio"');
  expect(studio).toContain('No trial');
  // only Pro's card is marked
  expect(html.match(/Recommended/g)).toHaveLength(1);
});

test('in Saudi Arabic: the same three plans, Studio leading to /ar/billing/studio', () => {
  setLang('ar');
  const html = renderToStaticMarkup(<Pricing />);
  expect(html).toContain('ننصحك بها');
  expect(html).toContain('href="/ar/billing/studio"');
  expect(html).toContain(RIGHTS_SHORT.studio.ar);
  expect(html).not.toContain('أغنية');
});

test("the Terms say where each plan's tracks may be used, and Studio's prices", () => {
  const html = renderToStaticMarkup(<Terms />);
  expect(html).toContain('id="use-by-plan"');
  expect(html).toContain(RIGHTS_TERMS.studio.en.text);
  expect(html).toMatch(/\$29 a month or \$290 a year/);
  setLang('ar');
  const ar = renderToStaticMarkup(<Terms />);
  expect(ar).toContain(RIGHTS_TERMS.studio.ar.text);
});

test('"What are you making?" comes first: a game, a game night, a video, client work, each with what covers it from the one rights source', () => {
  for (const l of ['en', 'ar'] as const) {
    setLang(l);
    const html = renderToStaticMarkup(<Pricing />);
    expect([...html.matchAll(/data-making="(\w+)"/g)].map((m) => m[1])).toEqual(['game', 'night', 'video', 'client']);
    expect(html.indexOf('data-making="client"')).toBeLessThan(html.indexOf('id="plan-free"'));
    for (const rows of Object.values(RIGHTS_MAKING)) for (const r of rows) expect(html, r[l]).toContain(r[l]);
    // each plan it names is a card on this page
    for (const id of [...html.matchAll(/href="#([\w-]+)"/g)].map((m) => m[1])) expect(html, id).toContain(`id="${id}"`);
  }
});

test('the built page names no price for one track: only the server says it is on sale', () => {
  const html = renderToStaticMarkup(<Pricing />);
  expect(html).not.toContain('$5');
  expect([...html.matchAll(/<(?:li|section)[^>]*data-offer="[^"]+"[^>]*>/g)].every((m) => m[0].includes('hidden'))).toBe(true);
  // and nothing of the passes, which are not on sale (billing/passes.ts)
  expect(html).not.toMatch(/pass\b/i);
});
