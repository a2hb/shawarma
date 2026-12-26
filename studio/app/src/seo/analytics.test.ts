import { expect, test } from 'vitest';
import { HOUSE_KEY, markHouse, rememberHouse, reportOriginTag, UMAMI_VERSION, umamiTag, withAnalytics } from './analytics';
import { scrubBrowserEvent } from '../monitoring';

const ID = '0b6a3d3e-1c2f-4e8a-9b7c-123456789abc';

test('umami: a tag only with both settings, a website id and an https URL', () => {
  expect(umamiTag(undefined, undefined)).toBe('');
  expect(umamiTag(ID, '')).toBe('');
  expect(umamiTag('not-an-id', 'https://analytics.example.com/script.js')).toBe('');
  expect(umamiTag(ID, 'http://analytics.example/script.js')).toBe('');
  expect(umamiTag(ID, 'javascript:alert(1)')).toBe('');
  const tag = umamiTag(ID, 'https://analytics.example.com/script.js');
  expect(tag).toBe(`<script defer src="https://analytics.example.com/script.js?v=${UMAMI_VERSION}" data-website-id="${ID}" data-performance="true" data-do-not-track="true" data-exclude-search="true" data-exclude-hash="true"></script>`);
  expect(withAnalytics('<head></head>', '/x/index.html', tag)).toContain(tag);
  expect(withAnalytics('<head></head>', '/x/site/index.html', tag)).toContain(tag);
  expect(withAnalytics('<head></head>', '/x/runtime.html', tag)).toBe('<head></head>');
  expect(withAnalytics('<head></head>', '/x/index.html', '')).toBe('<head></head>');
});

test("umami: the script's address names Umami's version, so no cache serves an older script", () => {
  // an older script has no umami.getSession, and recorder.js sends nothing without it
  expect(UMAMI_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  expect(umamiTag(ID, 'https://analytics.example.com/script.js')).toContain(`src="https://analytics.example.com/script.js?v=${UMAMI_VERSION}"`);
  // an address that already has its own query is left as it is
  expect(umamiTag(ID, 'https://a.example/script.js?x=1')).toContain('src="https://a.example/script.js?x=1"');
});

test('browser error reports: no breadcrumbs, user, extra or query; emails redacted; text cut short', () => {
  const out = scrubBrowserEvent({
    message: 'failed for me@example.com',
    request: { url: 'https://s.example/billing/success?checkout_id=1#x', headers: { a: 'b' } },
    user: { email: 'me@example.com' },
    breadcrumbs: [{ message: 'click' }],
    extra: { code: 's("bd")' },
    exception: { values: [{ value: 'x'.repeat(1000) }] },
  });
  expect(out.message).toBe('failed for [email]');
  expect(out.request).toEqual({ url: 'https://s.example/billing/success' });
  expect(out.user).toBeUndefined();
  expect(out.extra).toBeUndefined();
  expect(out.breadcrumbs).toEqual([]);
  expect(out.exception?.values?.[0].value).toHaveLength(300);
});

test('browser error reports: the ingest origin is named for the CSP, never the key', () => {
  expect(reportOriginTag(undefined)).toBe('');
  expect(reportOriginTag('http://k@o1.ingest.example/1')).toBe('');
  expect(reportOriginTag('https://publickey@o1.ingest.sentry.io/123')).toBe('<meta name="shawarma-connect" content="https://o1.ingest.sentry.io">');
});

// a browser that opened the admin view is the house's own: its visits get Umami session data house=1, so Umami's
// reports can leave them out.
function houseWin(stored: string | null, umami?: { identify: (d: Record<string, string>) => void }) {
  const store = new Map<string, string>(stored ? [[HOUSE_KEY, stored]] : []);
  const onLoad: (() => void)[] = [];
  const win = {
    umami,
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } },
    document: { readyState: umami ? 'complete' : 'loading' },
    addEventListener: (_e: string, f: () => void) => { onLoad.push(f); },
  };
  return { win: win as unknown as Window, store, onLoad, raw: win };
}

test('a house browser is marked in Umami; any other is not', () => {
  const seen: Record<string, string>[] = [];
  const umami = { identify: (d: Record<string, string>) => { seen.push(d); } };
  expect(markHouse(houseWin(null, umami).win)).toBe(false);
  expect(seen).toEqual([]);
  expect(markHouse(houseWin('1', umami).win)).toBe(true);
  expect(seen).toEqual([{ house: '1' }]);
});

test('the admin view remembers the browser as the house and marks it once Umami has loaded', () => {
  const seen: Record<string, string>[] = [];
  const h = houseWin(null);
  rememberHouse(h.win);
  expect(h.store.get(HOUSE_KEY)).toBe('1');
  expect(seen).toEqual([]);
  h.raw.umami = { identify: (d) => { seen.push(d); } };
  h.onLoad.forEach((f) => f());
  expect(seen).toEqual([{ house: '1' }]);
});
