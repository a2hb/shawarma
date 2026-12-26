import { afterEach, expect, test } from 'vitest';
import { createRenderServer, parseRequest } from './server.mjs';

let srv = null;
afterEach(async () => { await new Promise((r) => (srv ? srv.close(r) : r())); srv = null; });

async function start(render, o = {}) {
  const { server } = createRenderServer({ key: 'k', render, log: {}, ...o });
  srv = server;
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${server.address().port}`;
}
const song = { code: 's("bd")', cycles: 4, maxSeconds: 60 };
const post = (url, body = song, key = 'k', signal) => fetch(`${url}/render`, { method: 'POST', headers: { 'x-render-key': key, 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
/** Resolves once `ok()` holds (a render that has started), however long the machine takes; the test's timeout bounds it. */
const until = async (ok) => { while (!ok()) await new Promise((r) => setTimeout(r, 5)); };
/** The frames of a whole answer: [[type letter, payload], ...]. */
function frames(buf) {
  const out = [];
  for (let o = 0; o < buf.length;) { const len = buf.readUInt32LE(o + 1); out.push([String.fromCharCode(buf[o]), buf.subarray(o + 5, o + 5 + len)]); o += 5 + len; }
  return out;
}

test('a render streams its PCM pieces, then the summary', async () => {
  const url = await start(async (req, { onPcm }) => {
    await onPcm(Buffer.alloc(16, 1));
    await onPcm(Buffer.alloc(8, 2));
    return { frames: 3, req };
  });
  const res = await post(url);
  expect(res.status).toBe(200);
  const f = frames(Buffer.from(await res.arrayBuffer()));
  expect(f.map(([t, p]) => [t, p.length])).toEqual([['P', 16], ['P', 8], ['D', expect.any(Number)]]);
  expect(JSON.parse(f[2][1].toString())).toEqual({ frames: 3, req: { ...song, sampleRate: 48000 } });
});

test('the key is required', async () => {
  const url = await start(async () => ({}));
  expect((await post(url, song, 'wrong')).status).toBe(401);
  expect((await fetch(`${url}/render`, { method: 'POST', body: '{}' })).status).toBe(401);
});

test('one render at a time: a second request while one runs gets 429 busy', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  let started = false;
  const url = await start(async () => { started = true; await gate; return { ok: 1 }; });
  const first = post(url);
  await until(() => started);   // never a fixed 50 ms: a slow runner may not have started it yet
  const second = await post(url);
  expect(second.status).toBe(429);
  expect(await second.json()).toMatchObject({ code: 'busy' });
  expect((await (await fetch(`${url}/health`)).json())).toEqual({ ok: true, busy: true });
  release();
  expect((await first).status).toBe(200);
  await (await first).arrayBuffer();
  expect((await (await fetch(`${url}/health`)).json())).toEqual({ ok: true, busy: false });
});

test('the time limit stops the render and answers with a timeout error frame', async () => {
  let aborted = false;
  const url = await start((_req, { signal }) => new Promise((_ok, fail) => signal.addEventListener('abort', () => { aborted = true; fail(new Error('aborted')); })));
  const res = await post(url, { ...song, timeoutMs: 100 });
  const f = frames(Buffer.from(await res.arrayBuffer()));
  expect(f[0][0]).toBe('E');
  expect(JSON.parse(f[0][1].toString())).toMatchObject({ code: 'timeout' });
  expect(aborted).toBe(true);
});

test('the caller hanging up stops the render (a deploy, the server\'s own timeout)', async () => {
  let aborted;
  const stopped = new Promise((r) => { aborted = r; });
  let started = false;
  const url = await start((_req, { signal }) => { started = true; return new Promise((_ok, fail) => signal.addEventListener('abort', () => { aborted(); fail(new Error('aborted')); })); });
  const ac = new AbortController();
  const res = post(url, song, 'k', ac.signal).then((r) => r.arrayBuffer()).catch(() => null);
  await until(() => started);   // hang up once the render runs (a fixed 50 ms could come before it on a slow runner)
  ac.abort();
  await res;
  await stopped;
});

test('a song error is passed on as song_error; others as render_failed', async () => {
  let err = Object.assign(new Error('ReferenceError: x'), { code: 'song_error' });
  const url = await start(async () => { throw err; });
  const one = frames(Buffer.from(await (await post(url)).arrayBuffer()));
  expect(JSON.parse(one[0][1].toString())).toEqual({ error: 'ReferenceError: x', code: 'song_error' });
  err = new Error('browser crashed');
  const two = frames(Buffer.from(await (await post(url)).arrayBuffer()));
  expect(JSON.parse(two[0][1].toString())).toEqual({ error: 'browser crashed', code: 'render_failed' });
});

test('parseRequest checks the request and caps the time limit', () => {
  expect(parseRequest({ ...song, timeoutMs: 10 ** 9 }, 60_000)).toMatchObject({ timeoutMs: 60_000, sampleRate: 48000 });
  for (const bad of [{ code: '' }, { cycles: 0 }, { cycles: 'x' }, { maxSeconds: 0 }, { maxSeconds: 4000 }, { sampleRate: 22050 }]) {
    expect(() => parseRequest({ ...song, ...bad }, 60_000)).toThrow();
  }
});

test('no key configured: the server refuses to start', () => {
  expect(() => createRenderServer({ key: '', render: async () => ({}) })).toThrow(/RENDER_KEY/);
});

test('a render may name the owner\'s samples: a server origin and a /samples/<token>/<project> base, nothing else', () => {
  const samples = { origin: 'http://server-blue:8787', host: 'shawarma.example', base: '/samples/abc.def/boss-hall' };
  expect(parseRequest({ ...song, samples }, 1000).samples).toEqual(samples);
  expect(parseRequest(song, 1000).samples).toBeUndefined();
  for (const bad of [
    { ...samples, origin: 'file:///etc' }, { ...samples, origin: 'http://u:p@x' }, { ...samples, base: '/packs/x' }, { ...samples, base: '/samples/a/b/c' },
    { ...samples, base: '/samples/../x' }, { ...samples, host: '' }, 'x',
  ]) expect(() => parseRequest({ ...song, samples: bad }, 1000), JSON.stringify(bad)).toThrow();
});

test('a render that sends more PCM than its length allows is stopped as the song\'s fault', async () => {
  let sent = 0;
  const url = await start(async (_req, { onPcm }) => {
    // 1 s at 48 kHz stereo float32 is 384000 bytes; the cap is that plus one second
    for (let i = 0; i < 20; i++) { await onPcm(Buffer.alloc(100_000)); sent++; }
    return { frames: 0 };
  });
  const res = await post(url, { ...song, maxSeconds: 1 });
  const f = frames(Buffer.from(await res.arrayBuffer()));
  const last = f.at(-1);
  expect(last[0]).toBe('E');
  expect(JSON.parse(last[1].toString())).toMatchObject({ code: 'song_error' });
  expect(f.filter(([t]) => t === 'P').reduce((n, [, p]) => n + p.length, 0)).toBeLessThanOrEqual(2 * 48000 * 8);
  expect(sent).toBeLessThan(20);
});
