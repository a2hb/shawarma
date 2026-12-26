import { expect, test } from 'vitest';
import { googleSignedIn, identifyVisit, track, visitData, visitSource } from './track';

const TIKTOK = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_36.5.0 BytedanceWebview/d8a21c6';
const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

type Sent = [string, Record<string, string> | undefined];
/** Just enough of a window for track(): the UA, the address, the page's state, Umami (or not), sessionStorage. */
function fakeWindow(o: { ua?: string; search?: string; umami?: unknown; readyState?: string } = {}) {
  const listeners: Record<string, (() => void)[]> = {};
  const store = new Map<string, string>();
  const win = {
    navigator: { userAgent: o.ua ?? SAFARI },
    location: { search: o.search ?? '' },
    document: { readyState: o.readyState ?? 'complete' },
    umami: o.umami,
    addEventListener: (type: string, fn: () => void) => { (listeners[type] ??= []).push(fn); },
    sessionStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } },
    fire: (type: string) => { for (const fn of listeners[type] ?? []) fn(); },
    store,
  };
  return win as typeof win & Window;
}
const recorder = (sent: Sent[], identified: Record<string, string>[] = []) => ({
  track: (e: string, d?: Record<string, string>) => { sent.push([e, d]); },
  identify: (d: Record<string, string>) => { identified.push(d); },
});

test('the source: ?from= (what /go/<source> adds), else the in-app browser, else none', () => {
  expect(visitSource({ ua: SAFARI, search: '?from=tiktok' })).toBe('tiktok');
  expect(visitSource({ ua: SAFARI, search: '?from=TikTok' })).toBe('tiktok');
  expect(visitSource({ ua: TIKTOK, search: '' })).toBe('tiktok');
  expect(visitSource({ ua: SAFARI, search: '?from=<script>' })).toBeNull();
  expect(visitSource({ ua: SAFARI, search: '' })).toBeNull();
});

test("the visit's session data: src and the experiment side; nothing when there is neither", () => {
  expect(visitData(null)).toBeUndefined();
  expect(visitData('tiktok')).toEqual({ src: 'tiktok' });
  expect(visitData('tiktok', 'hero-1:b')).toEqual({ src: 'tiktok', x: 'hero-1:b' });
  expect(visitData(null, 'hero-1:a')).toEqual({ x: 'hero-1:a' });
});

test('track sends only the event\'s own data: the source and side are session data, not on each event', () => {
  const sent: Sent[] = [];
  track('hear-example', { song: 'house' }, fakeWindow({ ua: TIKTOK, umami: recorder(sent) }));
  track('code-sent', {}, fakeWindow({ search: '?from=tiktok', umami: recorder(sent) }));
  expect(sent).toEqual([['hear-example', { song: 'house' }], ['code-sent', undefined]]);
});

test('identifyVisit sets src and x as Umami session data once; nothing to set, nothing sent', () => {
  const identified: Record<string, string>[] = [];
  const win = fakeWindow({ ua: TIKTOK, umami: recorder([], identified) });
  (win as unknown as { __shawarmaX: string }).__shawarmaX = 'hero-1:b';
  identifyVisit(win);
  identifyVisit(fakeWindow({ umami: recorder([], identified) }));
  expect(identified).toEqual([{ src: 'tiktok', x: 'hero-1:b' }]);
  const later = fakeWindow({ search: '?from=bio', readyState: 'interactive' });
  identifyVisit(later);
  (later as unknown as { umami: unknown }).umami = recorder([], identified);
  later.fire('load');
  expect(identified).toEqual([{ src: 'tiktok', x: 'hero-1:b' }, { src: 'bio' }]);
  expect(() => identifyVisit(fakeWindow({ ua: TIKTOK, umami: { track: () => {} } }))).not.toThrow();
});

test('Umami off, blocked or broken: nothing breaks', () => {
  expect(() => track('seen', {}, fakeWindow())).not.toThrow();
  expect(() => track('seen', {}, fakeWindow({ umami: {} }))).not.toThrow();
  expect(() => track('seen', {}, fakeWindow({ umami: { track: () => { throw new Error('blocked'); } } }))).not.toThrow();
});

test("Umami's deferred script not run yet: the event goes once the page has loaded", () => {
  const sent: Sent[] = [];
  const win = fakeWindow({ readyState: 'interactive' });
  track('open-browser', {}, win);
  expect(sent).toEqual([]);
  (win as unknown as { umami: unknown }).umami = recorder(sent);
  win.fire('load');
  expect(sent).toEqual([['open-browser', undefined]]);
});

test('back from Google signed in: signed-in counts once, only when this tab went to Google', () => {
  const sent: Sent[] = [];
  const win = fakeWindow({ umami: recorder(sent) });
  googleSignedIn(win);
  expect(sent).toEqual([]);
  win.store.set('shawarma-google-signin', '1');
  googleSignedIn(win);
  googleSignedIn(win);
  expect(sent).toEqual([['signed-in', { method: 'google' }]]);
});
