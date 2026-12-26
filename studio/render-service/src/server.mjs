// The render worker (deploy/docker-compose.yml: render-<colour>): POST /render turns a song's code into
// float32 PCM with the app's own offline export in a headless Chromium, and streams it back as frames
// (src/frames.mjs). One render at a time: a second request while one runs gets 429. The server
// (server/src/render) queues the work, converts the PCM with the export path and stores the file; this
// container holds no secrets, no database and no user files.
//
// Env: RENDER_KEY (required; requests carry it in x-render-key), RENDER_HOST (0.0.0.0), RENDER_PORT (8793),
// RENDER_DIST (the built page, studio/app/dist-render), RENDER_KITS_DIR (studio/app/public/kits),
// RENDER_PACKS_DIR (the hosted sound packs, deploy/fetch-samples.mts), RENDER_PACKS_PUBLIC_URL (the URL
// written into their sample maps, e.g. https://shawarma.example/packs), RENDER_MAX_MS (hard limit per render,
// default 15 min; the server sends a shorter one per job).
import { timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { doneFrame, encodeFrame, failFrame, PCM } from './frames.mjs';

const MAX_BODY = 1 << 20;

/**
 * The most PCM bytes a render may send (stereo float32): its length (`maxSeconds`) plus one second. The song's own
 * code must not be able to send more and fill the server's disk.
 */
export const pcmByteCap = (maxSeconds, sampleRate) => Math.ceil((maxSeconds + 1) * sampleRate) * 2 * 4;

const keyMatches = (got, want) => {
  const a = Buffer.from(String(got ?? '')), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
};

async function readJson(req) {
  let n = 0;
  const parts = [];
  for await (const c of req) {
    n += c.length;
    if (n > MAX_BODY) throw Object.assign(new Error('request too large'), { status: 413 });
    parts.push(c);
  }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { throw Object.assign(new Error('body is not JSON'), { status: 400 }); }
}

/** The render request, checked: code, cycles (> 0), maxSeconds (> 0), optional sampleRate and timeoutMs. */
export function parseRequest(b, maxMs) {
  if (!b || typeof b !== 'object') throw Object.assign(new Error('expected a JSON object'), { status: 400 });
  const { code, cycles, maxSeconds, sampleRate = 48000, timeoutMs = maxMs } = b;
  if (typeof code !== 'string' || !code.trim() || code.length > 200_000) throw Object.assign(new Error('code must be a non-empty string'), { status: 400 });
  if (!(Number.isFinite(cycles) && cycles > 0 && cycles <= 100_000)) throw Object.assign(new Error('cycles must be a positive number'), { status: 400 });
  if (!(Number.isFinite(maxSeconds) && maxSeconds > 0 && maxSeconds <= 3600)) throw Object.assign(new Error('maxSeconds must be between 0 and 3600'), { status: 400 });
  if (![44100, 48000].includes(sampleRate)) throw Object.assign(new Error('sampleRate must be 44100 or 48000'), { status: 400 });
  if (!(Number.isFinite(timeoutMs) && timeoutMs > 0)) throw Object.assign(new Error('timeoutMs must be positive'), { status: 400 });
  return { code, cycles, maxSeconds, sampleRate, timeoutMs: Math.min(timeoutMs, maxMs), ...(b.samples === undefined ? {} : { samples: parseSamples(b.samples) }) };
}

/**
 * The owner's uploaded samples for this render (the server's sample routes, http/samples.ts): its origin as this
 * container reaches it, the Host header those routes answer, and the base /samples/<signed token>/<project>.
 */
export function parseSamples(s) {
  const bad = (m) => Object.assign(new Error(`samples: ${m}`), { status: 400 });
  if (!s || typeof s !== 'object') throw bad('expected an object');
  let u;
  try { u = new URL(s.origin); } catch { throw bad('origin is not a URL'); }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.pathname !== '/' || u.search || s.origin.replace(/\/+$/, '') !== u.origin) throw bad('origin must be http(s)://host[:port]');
  if (typeof s.host !== 'string' || !/^[a-z0-9.-]+(:\d+)?$/i.test(s.host)) throw bad('host must be a host name');
  if (typeof s.base !== 'string' || !/^\/samples\/[A-Za-z0-9._~%-]+\/[^/?#\s]+$/.test(s.base) || s.base.includes('..')) throw bad('base must be /samples/<token>/<project>');
  return { origin: u.origin, host: s.host, base: s.base };
}

/**
 * The HTTP API around a renderer (render(req, { onPcm, signal }) => summary). `key`: the shared key.
 * Returns the http.Server (not listening yet) and a busy() probe.
 */
export function createRenderServer({ key, render, maxMs = 15 * 60_000, log = console }) {
  if (!key) throw new Error('RENDER_KEY is not set');
  let busy = false;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://local');
    if (req.method === 'GET' && url.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, busy }));
      return;
    }
    if (req.method !== 'POST' || url.pathname !== '/render') { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); return; }
    const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (!keyMatches(req.headers['x-render-key'], key)) return json(401, { error: 'wrong or missing render key' });
    let r;
    try { r = parseRequest(await readJson(req), maxMs); } catch (e) { return json(e.status ?? 400, { error: e.message }); }
    if (busy) { res.setHeader('retry-after', '30'); return json(429, { error: 'busy with another render', code: 'busy' }); }
    busy = true;
    const abort = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; abort.abort(); }, r.timeoutMs);
    // the server gave up (its own timeout, a deploy): stop rendering at once
    res.on('close', () => { if (!res.writableFinished) abort.abort(); });
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' });
    const started = Date.now();
    const cap = pcmByteCap(r.maxSeconds, r.sampleRate);
    let sent = 0;
    let overflow = null;
    try {
      const summary = await render({ code: r.code, cycles: r.cycles, maxSeconds: r.maxSeconds, sampleRate: r.sampleRate, ...(r.samples ? { samples: r.samples } : {}) }, {
        signal: abort.signal,
        onPcm: async (buf) => {
          if (abort.signal.aborted) throw new Error(overflow ?? 'aborted');
          sent += buf.length;
          if (sent > cap) {
            overflow = 'the track sent more sound than its length allows';
            abort.abort();
            throw Object.assign(new Error(overflow), { code: 'song_error' });
          }
          if (!res.write(encodeFrame(PCM, buf))) await new Promise((ok) => { res.once('drain', ok); res.once('close', ok); });
        },
      });
      res.end(doneFrame(summary));
      log.info?.(`render done: ${summary.seconds?.toFixed?.(1)} s of audio in ${((Date.now() - started) / 1000).toFixed(1)} s`);
    } catch (e) {
      const msg = overflow ?? (timedOut ? `the render took longer than ${Math.round(r.timeoutMs / 1000)} s` : String(e?.message ?? e));
      log.warn?.(`render failed: ${msg}`);
      if (!res.destroyed) res.end(failFrame(msg, overflow ? 'song_error' : timedOut ? 'timeout' : abort.signal.aborted ? 'aborted' : e?.code === 'song_error' ? 'song_error' : 'render_failed'));
    } finally {
      clearTimeout(timer);
      busy = false;
    }
  });
  return { server, busy: () => busy };
}

async function main() {
  const { startStatic } = await import('./static.mjs');
  const { browserRenderer, sharedLaunch } = await import('./browser.mjs');
  const here = path.dirname(fileURLToPath(import.meta.url));
  const files = await startStatic({
    dist: process.env.RENDER_DIST ?? path.resolve(here, '../../app/dist-render'),
    kits: process.env.RENDER_KITS_DIR ?? path.resolve(here, '../../app/public/kits'),
    packs: process.env.RENDER_PACKS_DIR || null,
    packsPublicUrl: (process.env.RENDER_PACKS_PUBLIC_URL ?? '').replace(/\/+$/, '') || null,
  });
  const maxMs = Number(process.env.RENDER_MAX_MS) || 15 * 60_000;
  const { server } = createRenderServer({ key: process.env.RENDER_KEY ?? '', render: browserRenderer({ origin: files.origin, allowSamples: files.allowSamples, ...(process.env.RENDER_SHARED_BROWSER === '1' ? { launch: sharedLaunch() } : {}) }), maxMs });
  delete process.env.RENDER_KEY;
  const port = Number(process.env.RENDER_PORT) || 8793;
  const host = process.env.RENDER_HOST || '127.0.0.1';
  server.listen(port, host, () => console.log(`render service on http://${host}:${port} (files on ${files.origin})`));
  const stop = () => { server.close(); files.server.close(); setTimeout(() => process.exit(0), 2000).unref(); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
