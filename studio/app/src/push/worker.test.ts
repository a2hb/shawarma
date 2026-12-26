// The service worker (public/sw.js) and the web app manifests: the worker only shows messages and opens the track;
// it never answers a request (no fetch handler, no cache), so a new build always loads; the manifests make the site
// installable in both languages with the app's own colours.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, vi } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const pub = path.resolve(here, '../../public');
const SRC = readFileSync(path.join(pub, 'sw.js'), 'utf8');

/** Runs the worker's script in a fake worker scope and returns what it listens to. */
function load() {
  const listeners = new Map<string, (e: unknown) => unknown>();
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const posted: unknown[] = [];
  const opened: string[] = [];
  const fetches: { url: string; init: RequestInit }[] = [];
  const windows: { url: string; frameType: string; focus: () => Promise<void>; postMessage: (m: unknown) => void }[] = [];
  const self = {
    location: { origin: 'https://shawarma.example' },
    addEventListener: (type: string, fn: (e: unknown) => unknown) => { listeners.set(type, fn); },
    skipWaiting: vi.fn(),
    registration: { showNotification: async (title: string, options: Record<string, unknown>) => { shown.push({ title, options }); } },
    clients: {
      claim: vi.fn(async () => {}),
      matchAll: async () => windows,
      openWindow: async (u: string) => { opened.push(u); },
    },
  };
  const fakeFetch = async (url: string, init: RequestInit) => { fetches.push({ url, init }); return new Response(null); };
  new Function('self', 'fetch', 'URL', SRC)(self, fakeFetch, URL);
  return { listeners, shown, posted, opened, fetches, windows, self };
}
const waitFor = (fn: (p: Promise<unknown>) => void) => { let p: Promise<unknown> = Promise.resolve(); fn(p); return { waitUntil: (x: Promise<unknown>) => { p = x; }, get done() { return p; } }; };

test('no fetch handler and no cache: the worker never answers a request, so pages and builds always come from the server', () => {
  const w = load();
  expect([...w.listeners.keys()].sort()).toEqual(['activate', 'install', 'notificationclick', 'push']);
  expect(w.listeners.has('fetch')).toBe(false);
  expect(SRC).not.toMatch(/addEventListener\(\s*['"]fetch['"]/);
  expect(SRC).not.toMatch(/\bonfetch\b|respondWith|caches\.|CacheStorage|importScripts/);
});

test('a push shows the message with the app\'s icon, in the message\'s language; a tap opens the track and counts the tap', async () => {
  const w = load();
  const ev = waitFor(() => {});
  w.listeners.get('push')!({ data: { json: () => ({ title: 'Your track was changed', body: 'A friend changed “X”.', url: '/open?song=x', tag: 'friend', lang: 'en', id: 7 }) }, waitUntil: ev.waitUntil });
  await ev.done;
  expect(w.shown).toEqual([{ title: 'Your track was changed', options: expect.objectContaining({ body: 'A friend changed “X”.', icon: '/icon-192.png', tag: 'friend', dir: 'ltr', data: { url: '/open?song=x', id: 7 } }) }]);
  // no page open: a new window on the track
  const close = vi.fn();
  const click = waitFor(() => {});
  w.listeners.get('notificationclick')!({ notification: { close, data: { url: '/open?song=x', id: 7 } }, waitUntil: click.waitUntil });
  await click.done;
  expect(close).toHaveBeenCalled();
  expect(w.opened).toEqual(['https://shawarma.example/open?song=x']);
  expect(w.fetches).toHaveLength(1);
  expect(w.fetches[0].url).toBe('/api/push/opened');
  expect(JSON.parse(String(w.fetches[0].init.body))).toEqual({ id: 7 });
});

test('a tap with the app open: that page (not the track\'s sound frame) is focused and told to open the track', async () => {
  const w = load();
  const frame = { url: 'https://shawarma.example/runtime.html', frameType: 'nested', focus: vi.fn(async () => {}), postMessage: vi.fn() };
  const page = { url: 'https://shawarma.example/', frameType: 'top-level', focus: vi.fn(async () => {}), postMessage: vi.fn() };
  w.windows.push(frame, page);
  const click = waitFor(() => {});
  w.listeners.get('notificationclick')!({ notification: { close: () => {}, data: { url: '/ar/open?song=x', id: null } }, waitUntil: click.waitUntil });
  await click.done;
  expect(frame.postMessage).not.toHaveBeenCalled();
  expect(page.focus).toHaveBeenCalled();
  expect(page.postMessage).toHaveBeenCalledWith({ type: 'shawarma-open', url: '/ar/open?song=x' });
  expect(w.opened).toEqual([]);
  expect(w.fetches).toHaveLength(0);
});

test('a message can only open a page of this site', async () => {
  for (const url of ['https://evil.example/', '//evil.example/x', '/\\evil.example', 'javascript:alert(1)', 42, '/\t/evil.com', '//evil.com', '/\\evil.com',
    '/\n/evil.com', '/\r\n/evil.com', '\t//evil.com', ' /x', 'https://shawarma.example.evil.com/']) {
    const w = load();
    const ev = waitFor(() => {});
    w.listeners.get('push')!({ data: { json: () => ({ title: 'x', url }) }, waitUntil: ev.waitUntil });
    await ev.done;
    expect((w.shown[0].options.data as { url: string }).url, String(url)).toBe('/');
  }
  // this site's own paths still open as they are
  for (const url of ['/open?song=x', '/ar/open?song=x%20y']) {
    const w = load();
    const ev = waitFor(() => {});
    w.listeners.get('push')!({ data: { json: () => ({ title: 'x', url }) }, waitUntil: ev.waitUntil });
    await ev.done;
    expect((w.shown[0].options.data as { url: string }).url).toBe(url);
  }
  // a broken message still shows something plain, never throws
  const w = load();
  const ev = waitFor(() => {});
  w.listeners.get('push')!({ data: { json: () => { throw new Error('bad'); } }, waitUntil: ev.waitUntil });
  await ev.done;
  expect(w.shown[0].title).toBe('Shawarma');
});

const tokensBg = () => /:root[^{]*\{[^}]*?--bg:\s*(#[0-9a-f]{6})/i.exec(readFileSync(path.resolve(here, '../tokens.css'), 'utf8'))?.[1];

test('manifests: installable (name, icons with a maskable one, standalone, start in the app), colours from the tokens, an Arabic twin', () => {
  const en = JSON.parse(readFileSync(path.join(pub, 'manifest.webmanifest'), 'utf8'));
  const ar = JSON.parse(readFileSync(path.join(pub, 'manifest.ar.webmanifest'), 'utf8'));
  const bg = tokensBg();
  expect(bg).toMatch(/^#[0-9a-f]{6}$/i);
  for (const m of [en, ar]) {
    expect(m).toMatchObject({ id: '/', scope: '/', display: 'standalone', theme_color: bg, background_color: bg });
    expect(m.icons.some((i: { purpose: string; sizes: string }) => i.purpose === 'maskable' && i.sizes === '512x512')).toBe(true);
    expect(m.icons.some((i: { sizes: string }) => i.sizes === '192x192')).toBe(true);
  }
  expect(en).toMatchObject({ name: 'Shawarma', short_name: 'Shawarma', lang: 'en', dir: 'ltr', start_url: '/' });
  expect(ar).toMatchObject({ name: 'شاورما', short_name: 'شاورما', lang: 'ar', dir: 'rtl', start_url: '/ar' });
  // the app page carries the manifest and the iPhone's Home Screen meta
  const html = readFileSync(path.resolve(here, '../../index.html'), 'utf8');
  expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
  expect(html).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png" />');
  expect(html).toContain('<meta name="apple-mobile-web-app-capable" content="yes" />');
  expect(html).toContain('<meta name="apple-mobile-web-app-title" content="Shawarma" />');
});
