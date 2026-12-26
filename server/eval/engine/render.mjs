// Renders many tracks with the product's own render page (studio/app/dist-render), headless and silent, one browser
// per worker. The hosted sound packs are not on a developer's machine, so sounds load from the public CDN the app uses in
// local mode and are kept on disk (eval/out/engine/sounds). Never uses the dev ports.
//   node eval/engine/render.mjs jobs.json [workers]     jobs: [{ code, out, cycles, maxSeconds }]
// Writes float32 stereo WAV files and prints one JSON line per job.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const STUDIO = path.resolve(here, '../../../studio');
const CACHE = process.env.SOUNDS_DIR ?? path.resolve(here, '../out/engine/sounds');
/** SOUNDS_ONLY_KEPT=1: use the sounds on disk only; one that is not there is reported missing, never fetched. */
const ONLY_KEPT = process.env.SOUNDS_ONLY_KEPT === '1';
const RATE = 44100;
const require = createRequire(path.join(STUDIO, 'render-service/src/browser.mjs'));
const core = fs.readFileSync(path.join(STUDIO, 'render-service/src/browser.mjs'), 'utf8').match(/from '([^']+-core)'/)[1];
const { chromium } = require(core);
const { startStatic } = await import(path.join(STUDIO, 'render-service/src/static.mjs'));

const [jobsFile, workersArg] = process.argv.slice(2);
const jobs = JSON.parse(fs.readFileSync(jobsFile, 'utf8'));
fs.mkdirSync(CACHE, { recursive: true });
const dist = path.join(STUDIO, 'app/dist-render');
if (!fs.existsSync(path.join(dist, 'render.html'))) { console.error('build it first: cd studio/app && npx vite build -c vite.render.config.ts'); process.exit(2); }
const files = await startStatic({ dist, kits: path.join(STUDIO, 'app/public/kits'), packs: null, packsPublicUrl: null });
const port = new URL(files.origin).port;
if (port === '5173' || port === '8787') { console.error('reserved port'); process.exit(3); }

const inflight = new Map();
const route = async (r) => {
  const url = r.request().url();
  if (url.startsWith('data:') || url.startsWith('blob:') || url.includes(`127.0.0.1:${port}`) || url.includes(`localhost:${port}`)) return r.continue();
  if (r.request().method() !== 'GET') return r.abort();
  const f = path.join(CACHE, crypto.createHash('sha1').update(url).digest('hex'));
  if (!fs.existsSync(f)) {
    if (ONLY_KEPT) return r.abort();
    if (!inflight.has(f)) inflight.set(f, (async () => {
      const x = await fetch(url).catch(() => null);
      if (!x || !x.ok) return false;
      fs.writeFileSync(`${f}.type`, x.headers.get('content-type') ?? 'application/octet-stream');
      fs.writeFileSync(`${f}.tmp`, Buffer.from(await x.arrayBuffer()));
      fs.renameSync(`${f}.tmp`, f);
      return true;
    })().finally(() => inflight.delete(f)));
    if (!await inflight.get(f)) return r.abort();
  }
  return r.fulfill({ status: 200, body: fs.readFileSync(f), headers: { 'content-type': fs.readFileSync(`${f}.type`, 'utf8'), 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' } });
};

function wav(pcm, sr) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(3, 20); h.writeUInt16LE(2, 22);
  h.writeUInt32LE(sr, 24); h.writeUInt32LE(sr * 8, 28); h.writeUInt16LE(8, 32); h.writeUInt16LE(32, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

let next = 0;
async function worker() {
  const browser = await chromium.launch({ headless: true, args: ['--mute-audio', '--disable-audio-output', '--autoplay-policy=no-user-gesture-required', '--site-per-process', '--no-sandbox', '--disable-gpu'] });
  let chunks = [];
  const fresh = async () => {
    const context = await browser.newContext();
    await context.route('**/*', route);
    const page = await context.newPage();
    await page.exposeBinding('__renderChunk', async (_s, b64) => { chunks.push(Buffer.from(b64, 'base64')); });
    await page.goto(`http://localhost:${port}/render.html`, { timeout: 120_000 });
    await page.waitForFunction(() => window.__shawarmaReady === true, null, { timeout: 120_000 });
    return { context, page };
  };
  let cur = await fresh(), used = 0;
  while (next < jobs.length) {
    const j = jobs[next++], t = Date.now();
    chunks = [];
    try {
      const s = await Promise.race([
        cur.page.evaluate((x) => window.__shawarmaRender(x), { code: j.code, cycles: j.cycles, maxSeconds: j.maxSeconds, sampleRate: RATE }),
        new Promise((_, no) => setTimeout(() => no(new Error('render took over 180 s')), 180_000)),
      ]);
      fs.mkdirSync(path.dirname(j.out), { recursive: true });
      fs.writeFileSync(j.out, wav(Buffer.concat(chunks), s.sampleRate));
      console.log(JSON.stringify({ out: j.out, ok: true, seconds: s.seconds, missing: s.missing, renderMs: Date.now() - t }));
      if (++used < 40) continue;
    } catch (e) {
      console.log(JSON.stringify({ out: j.out, ok: false, error: String(e?.message ?? e).split('\n')[0], renderMs: Date.now() - t }));
    }
    await cur.context.close().catch(() => {});
    cur = await fresh(); used = 0;
  }
  await browser.close().catch(() => {});
}
await Promise.all(Array.from({ length: Number(workersArg ?? 4) }, worker));
files.server.close();
process.exit(0);
