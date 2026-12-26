import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { allowedUrl } from './browser.mjs';
import { inside, rewritePacksJson, route, startStatic } from './static.mjs';

let dir, files;
beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'render-static-'));
  for (const [f, body] of [['dist/render.html', '<html>'], ['dist/assets/a.js', 'x'], ['dist/secret.txt', 'no'], ['kits/k.json', '{}'],
    ['packs/piano.json', '{"_base":"https://shawarma.example/packs/piano/"}'], ['packs/piano/C4.mp3', 'mp3']]) {
    await fs.mkdir(path.dirname(path.join(dir, f)), { recursive: true });
    await fs.writeFile(path.join(dir, f), body);
  }
  files = await startStatic({ dist: path.join(dir, 'dist'), kits: path.join(dir, 'kits'), packs: path.join(dir, 'packs'), packsPublicUrl: 'https://shawarma.example/packs' });
});
afterAll(async () => { files.server.close(); await fs.rm(dir, { recursive: true, force: true }); });

test('serves the page, its assets, kits and packs with open CORS; nothing else', async () => {
  const get = (p) => fetch(`${files.origin}${p}`);
  const page = await get('/render.html');
  expect(page.status).toBe(200);
  expect(page.headers.get('access-control-allow-origin')).toBe('*');
  expect(page.headers.get('content-type')).toMatch(/text\/html/);
  expect((await get('/assets/a.js')).status).toBe(200);
  expect((await get('/kits/k.json')).status).toBe(200);
  expect((await get('/packs/piano/C4.mp3')).headers.get('content-type')).toBe('audio/mpeg');
  expect((await get('/secret.txt')).status).toBe(404);
  expect((await get('/packs/../dist/secret.txt')).status).toBe(404);
  expect((await get('/packs/%2e%2e/dist/secret.txt')).status).toBe(404);
});

test('sample maps point at this server instead of the site', async () => {
  const map = await (await fetch(`${files.origin}/packs/piano.json`)).json();
  expect(map._base).toBe(`${files.origin}/packs/piano/`);
  expect(rewritePacksJson('{"a":"https://x/packs/f/"}', 'https://x/packs', 'http://l/packs')).toBe('{"a":"http://l/packs/f/"}');
});

test('inside() never leaves its folder; route() knows only four places', () => {
  expect(inside('/r', 'a/b.txt')).toBe('/r/a/b.txt');
  expect(inside('/r', '../etc/passwd')).toBeNull();
  expect(inside('/r', '%2e%2e%2fetc')).toBeNull();
  expect(inside('/r', 'a\0b')).toBeNull();
  expect(route('/api/me', { dist: '/d' })).toBeNull();
  expect(route('/packs/x', { packs: null })).toBeNull();
});

test('the browser may load only from the local file server', () => {
  expect(allowedUrl('http://127.0.0.1:4000/render.html', 4000)).toBe(true);
  expect(allowedUrl('http://localhost:4000/assets/x.js', 4000)).toBe(true);
  expect(allowedUrl('data:audio/wav;base64,AAAA', 4000)).toBe(true);
  expect(allowedUrl('http://127.0.0.1:8787/api/me', 4000)).toBe(false);
  expect(allowedUrl('http://server-blue:8787/health', 4000)).toBe(false);
  expect(allowedUrl('https://shawarma.example/packs/piano.json', 4000)).toBe(false);
  expect(allowedUrl('http://169.254.169.254/latest/meta-data', 4000)).toBe(false);
});

test('the owner\'s samples: proxied from the server for the render that asked, and only them', async () => {
  const http = await import('node:http');
  const seen = [];
  const upstream = http.createServer((req, res) => {
    seen.push([req.url, req.headers.host]);
    if (req.url === '/samples/tok/my-song/strudel.json') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"kick":["kick/k.wav"]}'); return; }
    if (req.url === '/samples/tok/my-song/kick/k.wav') { res.writeHead(200, { 'content-type': 'audio/wav' }); res.end('RIFFxxxxWAVE'); return; }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${upstream.address().port}`;
  const get = (p) => fetch(`${files.origin}${p}`);
  // nothing before a render allows it
  expect((await get('/samples/tok/my-song/strudel.json')).status).toBe(404);
  const done = files.allowSamples({ origin, host: 'shawarma.example', base: '/samples/tok/my-song' });
  try {
    const map = await get('/samples/tok/my-song/strudel.json');
    expect(map.status).toBe(200);
    expect(await map.json()).toEqual({ kick: ['kick/k.wav'] });
    const wav = await get('/samples/tok/my-song/kick/k.wav');
    expect(wav.headers.get('content-type')).toBe('audio/wav');
    expect(wav.headers.get('access-control-allow-origin')).toBe('*');
    // another person's token or project, other paths, odd names: refused here, never asked upstream
    for (const p of ['/samples/other/my-song/strudel.json', '/samples/tok/other-song/strudel.json', '/samples/tok/my-song/../x', '/samples/tok/my-song/kick/k.exe', '/samples/tok/my-song']) {
      expect((await get(p)).status, p).toBe(404);
    }
    expect(seen.map(([u]) => u)).toEqual(['/samples/tok/my-song/strudel.json', '/samples/tok/my-song/kick/k.wav']);
    expect(seen.every(([, h]) => h === 'shawarma.example')).toBe(true);
  } finally { done(); }
  // and after the render, nothing again
  expect((await get('/samples/tok/my-song/kick/k.wav')).status).toBe(404);
  upstream.close();
});
