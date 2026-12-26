import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, beforeEach, expect, test } from 'vitest';
import { useKit } from '../testkit';
import { fakeClient } from '../ai/fake';
import { MemoryKeyStore } from '../ai/keystore';
import { createApp } from './routes';
import { byteRange, resolveInDist } from './appStatic';
import { tempDir } from '../testing/tmp';

const kit = useKit();
let root: string;
let dist: string;
let app: ReturnType<typeof createApp>;
beforeAll(async () => {
  root = await tempDir('dist-');
  dist = path.join(root, 'dist');
  await fs.mkdir(path.join(dist, 'assets'), { recursive: true });
  await fs.writeFile(path.join(dist, 'index.html'), '<!doctype html><title>app</title>');
  await fs.writeFile(path.join(dist, 'runtime.html'), '<!doctype html><title>runtime</title>');
  await fs.writeFile(path.join(dist, 'assets', 'runtime-abc.js'), 'export {}');
  await fs.mkdir(path.join(dist, 'learn-audio'));
  await fs.writeFile(path.join(dist, 'learn-audio', 'first-0123456789ab.mp3'), Buffer.from('0123456789'));
  await fs.writeFile(path.join(root, 'secret.txt'), 'outside dist');
});
beforeEach(() => {
  app = createApp({
    ...kit().deps(), client: fakeClient([]),
    keys: new MemoryKeyStore(), verifyKey: async () => {}, appPorts: [5173], serverPort: 8890, appDist: dist,
  });
});

const H = { host: 'localhost:8890' };
const runtimeLoad = { ...H, origin: 'null', referer: 'http://localhost:8890/', 'sec-fetch-dest': 'script' };

test('serves the built app and runtime page from app/dist', async () => {
  const index = await app.request('/', { headers: H });
  expect(index.status).toBe(200);
  expect(index.headers.get('content-type')).toMatch(/text\/html/);
  expect(await index.text()).toContain('<title>app</title>');
  expect(await (await app.request('/runtime.html', { headers: H })).text()).toContain('runtime');
  const js = await app.request('/assets/runtime-abc.js', { headers: H });
  expect(js.status).toBe(200);
  expect(js.headers.get('content-type')).toMatch(/javascript/);
  expect(js.headers.get('vary')).toBe('Origin');
  expect(js.headers.get('access-control-allow-origin')).toBeNull();
  // the API is still the API
  expect((await app.request('/api/projects', { headers: H })).status).toBe(200);
  expect((await app.request('/api/nope', { headers: H })).status).toBe(404);
});

test('the runtime (Origin: null) loads its modules with its own Referer, nothing else', async () => {
  const ok = await app.request('/assets/runtime-abc.js', { headers: runtimeLoad });
  expect(ok.status).toBe(200);
  expect(ok.headers.get('access-control-allow-origin')).toBe('null');
  for (const [what, h] of Object.entries({
    'foreign referer': { ...runtimeLoad, referer: 'https://evil.example/' },
    'no referer': { ...H, origin: 'null', 'sec-fetch-dest': 'script' },
    'other local port': { ...runtimeLoad, referer: 'http://localhost:5173/' },
    'song fetch()': { ...runtimeLoad, 'sec-fetch-dest': 'empty' },
    'iframe document': { ...runtimeLoad, 'sec-fetch-dest': 'iframe' },
  })) expect((await app.request('/assets/runtime-abc.js', { headers: h })).status, what).toBe(403);
  expect((await app.request('/index.html', { headers: { ...runtimeLoad, 'sec-fetch-dest': 'empty' } })).status).toBe(403);
  // the API refuses Origin: null itself
  expect((await app.request('/api/projects', { headers: runtimeLoad })).status).toBe(403);
});

test('only files inside app/dist; non-local Host refused', async () => {
  for (const p of ['/../secret.txt', '/%2e%2e/secret.txt', '/assets/%2e%2e/%2e%2e/secret.txt', '/nope.js', '/assets', '/%00']) {
    const r = await app.request(p, { headers: H });
    expect(r.status, p).toBe(404);
    expect(await r.text()).not.toContain('outside dist');
  }
  expect((await app.request('/', { headers: { host: 'evil.example:8890' } })).status).toBe(403);
  expect(resolveInDist(dist, '/../secret.txt')).toBeNull();
  expect(resolveInDist(dist, '/')).toBe(path.join(dist, 'index.html'));
});

test('the guides\' recordings: audio/mpeg, cached for good, and byte ranges (Safari plays <audio> only with them)', async () => {
  const url = '/learn-audio/first-0123456789ab.mp3';
  const whole = await app.request(url, { headers: H });
  expect(whole.status).toBe(200);
  expect(whole.headers.get('content-type')).toBe('audio/mpeg');
  expect(whole.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  expect(whole.headers.get('accept-ranges')).toBe('bytes');
  expect(await whole.text()).toBe('0123456789');
  const part = await app.request(url, { headers: { ...H, range: 'bytes=2-5' } });
  expect(part.status).toBe(206);
  expect(part.headers.get('content-range')).toBe('bytes 2-5/10');
  expect(part.headers.get('content-length')).toBe('4');
  expect(await part.text()).toBe('2345');
  // Safari's first probe
  expect(await (await app.request(url, { headers: { ...H, range: 'bytes=0-1' } })).text()).toBe('01');
  const tail = await app.request(url, { headers: { ...H, range: 'bytes=-3' } });
  expect([tail.status, await tail.text()]).toEqual([206, '789']);
  const past = await app.request(url, { headers: { ...H, range: 'bytes=20-' } });
  expect(past.status).toBe(416);
  expect(past.headers.get('content-range')).toBe('bytes */10');
  // pages are always whole
  const page = await app.request('/', { headers: { ...H, range: 'bytes=0-3' } });
  expect(page.status).toBe(200);
  expect(page.headers.get('accept-ranges')).toBeNull();
});

test('byteRange', () => {
  expect(byteRange(undefined, 10)).toBeNull();
  expect(byteRange('items=0-1', 10)).toBeNull();
  expect(byteRange('bytes=0-1,4-5', 10)).toBeNull();   // several ranges: the whole file
  expect(byteRange('bytes=-', 10)).toBeNull();
  expect(byteRange('bytes=3-', 10)).toEqual({ start: 3, end: 9 });
  expect(byteRange('bytes=3-100', 10)).toEqual({ start: 3, end: 9 });
  expect(byteRange('bytes=-20', 10)).toEqual({ start: 0, end: 9 });
  expect(byteRange('bytes=5-4', 10)).toBe('unsatisfiable');
  expect(byteRange('bytes=0-0', 0)).toBe('unsatisfiable');
});
