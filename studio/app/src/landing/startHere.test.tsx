// The home page's other ways in: today's track (in the page hidden, shown only once there is one: startHere.ts with
// daily/today.ts), a track for someone, and the ready tables of the game master's door.
import { afterEach, expect, test } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ar } from '../i18n/ar';
import { registerCatalogue, setLang } from '../i18n';
import { Landing } from './Landing';

registerCatalogue('ar', ar);
afterEach(() => setLang('en'));

const section = (html: string) => html.slice(html.indexOf('data-start-here'), html.indexOf('id="hm-price"'));

test('under the first view: today\'s track hidden until there is one, someone through /open, the ready tables', () => {
  const html = renderToStaticMarkup(<Landing signInHref="/auth/google" />);
  const s = section(html);
  expect(html.indexOf('data-start-here')).toBeGreaterThan(html.indexOf('id="ld-title"'));
  expect(s).toMatch(/<p data-start-today="true" hidden="">/);
  expect(s).toContain('Today’s track');
  expect(s).toContain('href="/table"');
  expect(s).toContain('A track for someone');
  expect(s).toContain('href="/open?someone=1"');
  expect(s.replace(/<[^>]+>/g, ' ')).not.toMatch(/\bsongs?\b|royalty/i);
});

test('Arabic: the Arabic app\'s addresses and Saudi words', () => {
  setLang('ar');
  const s = section(renderToStaticMarkup(<Landing signInHref="/auth/google" />));
  expect(s).toContain('href="/ar/table"');
  expect(s).toContain('href="/ar/open?someone=1"');
  expect(s).not.toMatch(/[أا]غني/);
});

test('coming soon: the page shows its jobs, but no way to a track that cannot be made yet', () => {
  const s = section(renderToStaticMarkup(<Landing signInHref="/auth/google" comingSoon />));
  expect(s).not.toContain('someone=1');
  expect(s).not.toContain('data-start-today');
  expect(s).not.toContain('data-mine=');
});
