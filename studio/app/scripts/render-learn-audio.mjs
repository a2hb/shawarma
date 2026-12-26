// Renders the recordings behind the Listen buttons of the /learn pages and the home page: every clip in
// src/landing/learn/audio.ts (the guides' snippets, the cheat sheet's rows, the example songs), with the
// app's own offline export (the song runtime's renderRange) and the hosted sound packs, in a headless
// Chromium. Run it after changing a snippet, then commit public/learn-audio and src/landing/learn/audio.json.
//
//   pnpm -C studio/app learn-audio            # renders what is new or changed, removes what is unused
//   pnpm -C studio/app learn-audio --force    # renders everything again
//
// Each file is named after a hash of its code and render settings, so it can be cached for good, and an
// unchanged snippet is never rendered again. Levels: each clip is brought to about -20 dBFS RMS so the
// buttons play at a similar loudness, never with a peak above -1 dBFS (checked on the decoded MP3).
// Needs ffmpeg with libmp3lame. LEARN_AUDIO_PACKS_URL overrides where the packs come from
// (default https://shawarma.example/packs); LEARN_AUDIO_PORT the port of the Vite server it starts (5193).
// LEARN_AUDIO_WAVS names a folder of recordings made another way (`<key>.wav`, the clip from its start): used in place
// of a render, for a machine that may not load the packs.
// The drum kits (/kits) come through the Vite server from the app's server (SHAWARMA_SERVER_PORT, 8787): run it,
// or serve public/ there with CORS allowed.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { chromium } = createRequire(path.join(appDir, 'package.json'))('@playwright/test');
const outDir = path.join(appDir, 'public/learn-audio');
const manifestFile = path.join(appDir, 'src/landing/learn/audio.json');
const PACKS = process.env.LEARN_AUDIO_PACKS_URL || 'https://shawarma.example/packs';
const PORT = Number(process.env.LEARN_AUDIO_PORT || 5193);
const WAVS = process.env.LEARN_AUDIO_WAVS;
const force = process.argv.includes('--force');

const SAMPLE_RATE = 48000;
const TARGET_RMS_DB = -20;
const CEILING_DB = -1;
/** LAME VBR quality: 7 (about 100 kbps) for the short loops and the home page's teasers, 5 (about 130 kbps) for the example songs. */
const quality = (clip) => (clip.seconds > 20 ? 5 : 7);
/** Fade-out at the cut (seconds): a short one for the loops, a longer one for the songs. */
const fadeOut = (clip) => (clip.seconds ? 2 : 0.25);

const db = (x) => 20 * Math.log10(x);
const fromDb = (d) => 10 ** (d / 20);
const ff = (args, opts = {}) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], { maxBuffer: 1 << 30, ...opts });

function levels(l, r) {
  let peak = 0, sum = 0;
  for (let i = 0; i < l.length; i++) {
    const a = Math.abs(l[i]), b = Math.abs(r[i]);
    if (a > peak) peak = a;
    if (b > peak) peak = b;
    sum += l[i] * l[i] + r[i] * r[i];
  }
  return { peak, rms: Math.sqrt(sum / (2 * l.length || 1)) };
}

/** Interleaved float32 with the gain and fades applied. */
function shape(l, r, clip, gain) {
  const n = l.length;
  const out = new Float32Array(n * 2);
  const outLen = Math.round(fadeOut(clip) * SAMPLE_RATE);
  const inLen = clip.begin > 0 ? Math.round(0.02 * SAMPLE_RATE) : 0;
  for (let i = 0; i < n; i++) {
    let g = gain;
    if (i < inLen) g *= i / inLen;
    if (i >= n - outLen) g *= (n - i) / outLen;
    out[2 * i] = l[i] * g;
    out[2 * i + 1] = r[i] * g;
  }
  return out;
}

/** Encodes to MP3 and returns the peak (dBFS) and length (s) of the decoded file. */
function encode(interleaved, clip, file) {
  const raw = path.join(os.tmpdir(), `learn-audio-${process.pid}.f32`);
  fs.writeFileSync(raw, Buffer.from(interleaved.buffer, interleaved.byteOffset, interleaved.byteLength));
  try {
    ff(['-f', 'f32le', '-ar', String(SAMPLE_RATE), '-ac', '2', '-i', raw, '-ar', '44100', '-c:a', 'libmp3lame', '-q:a', String(quality(clip)),
      '-map_metadata', '-1', '-id3v2_version', '0', '-write_id3v1', '0', '-fflags', '+bitexact', '-flags:a', '+bitexact', file]);
  } finally { fs.rmSync(raw, { force: true }); }
  const pcm = ff(['-i', file, '-f', 'f32le', '-ac', '2', '-']);
  const dec = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4);
  let peak = 0;
  for (const v of dec) if (Math.abs(v) > peak) peak = Math.abs(v);
  return { peakDb: db(peak), seconds: dec.length / 2 / 44100 };
}

/** A recording as the renderer's answer: 48 kHz stereo, float32, in base64. */
function readWav(file) {
  const pcm = ff(['-i', file, '-f', 'f32le', '-ac', '2', '-ar', String(SAMPLE_RATE), '-']);
  const x = new Float32Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength));
  const side = (k) => { const o = new Float32Array(x.length / 2); for (let i = 0; i < o.length; i++) o[i] = x[2 * i + k]; return Buffer.from(o.buffer).toString('base64'); };
  return { missing: [], left: side(0), right: side(1) };
}

const vite = await createServer({ root: appDir, logLevel: 'error', server: { port: PORT, strictPort: true, host: '127.0.0.1' } });
await vite.listen();
let browser;
try {
  const { learnClips, clipSpec } = await vite.ssrLoadModule('/src/landing/learn/audio.ts');
  const clips = learnClips();
  const old = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  fs.mkdirSync(outDir, { recursive: true });

  browser = await chromium.launch({ headless: true, args: ['--mute-audio', '--disable-audio-output', '--site-per-process', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome render-learn-audio ShawarmaMonitor/1 (learn-audio)' });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`http://localhost:${PORT}/scripts/learn-audio/render.html?packs=${encodeURIComponent(PACKS)}`);
  await page.waitForFunction(() => typeof window.__renderLearn === 'function', null, { timeout: 120_000 });

  const manifest = {};
  let rendered = 0;
  for (const clip of clips) {
    const hash = createHash('sha256').update(clipSpec(clip)).digest('hex').slice(0, 12);
    const file = `${clip.key}-${hash}.mp3`;
    const target = path.join(outDir, file);
    const prev = old[clip.key];
    // the notes behind the recording (the guides outline them as they sound): [start s, end s, places in the code]
    const notesFile = `${clip.key}-${hash}.notes.json`;
    const notesTarget = path.join(outDir, notesFile);
    const writeNotes = async () => {
      const n = await page.evaluate(({ code, begin, cycles, seconds }) => window.__learnNotes(code, begin, { cycles, seconds }),
        { code: clip.code, begin: clip.begin, cycles: clip.cycles, seconds: clip.seconds });
      fs.writeFileSync(notesTarget, JSON.stringify(n));
    };
    if (!force && prev?.hash === hash && fs.existsSync(target)) {
      if (!fs.existsSync(notesTarget)) await writeNotes();
      manifest[clip.key] = { ...prev, notes: notesFile };
      continue;
    }
    await writeNotes();

    const made = WAVS && path.join(WAVS, `${clip.key}.wav`);
    const r = made && fs.existsSync(made) ? readWav(made) : await page.evaluate(({ code, begin, cycles, seconds }) => window.__renderLearn(code, begin, { cycles, seconds }),
      { code: clip.code, begin: clip.begin, cycles: clip.cycles, seconds: clip.seconds });
    if (r.missing.length) throw new Error(`${clip.key}: sounds not in the hosted packs: ${r.missing.join(', ')}`);
    const decode = (b64) => { const buf = Buffer.from(b64, 'base64'); return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4); };
    const l = decode(r.left), rr = decode(r.right);
    const { peak, rms } = levels(l, rr);
    if (peak < 1e-4) throw new Error(`${clip.key}: the render is silent`);
    let gain = Math.min(fromDb(TARGET_RMS_DB) / rms, fromDb(CEILING_DB) / peak);
    let out;
    // MP3 can overshoot the source's peak a little: lower the gain until the decoded file stays under the ceiling
    for (let tries = 0; ; tries++) {
      out = encode(shape(l, rr, clip, gain), clip, target);
      if (out.peakDb <= CEILING_DB) break;
      if (tries === 5) throw new Error(`${clip.key}: decoded peak ${out.peakDb.toFixed(2)} dBFS stays above ${CEILING_DB}`);
      gain *= fromDb(CEILING_DB - out.peakDb - 0.05);
    }
    manifest[clip.key] = { file, hash, seconds: Math.round(out.seconds * 10) / 10, notes: notesFile };
    rendered++;
    console.log(`${clip.key}: ${out.seconds.toFixed(1)} s, peak ${out.peakDb.toFixed(2)} dBFS, ${(fs.statSync(target).size / 1024).toFixed(0)} KB`);
  }

  const used = new Set(Object.values(manifest).flatMap((m) => [m.file, m.notes]));
  let removed = 0;
  for (const f of fs.readdirSync(outDir)) if (!used.has(f)) { fs.rmSync(path.join(outDir, f)); removed++; }
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
  const bytes = [...used].reduce((n, f) => n + fs.statSync(path.join(outDir, f)).size, 0);
  console.log(`${clips.length} clips: ${rendered} rendered, ${removed} unused files removed, ${(bytes / 1048576).toFixed(2)} MB in public/learn-audio`);
} finally {
  await browser?.close();
  await vite.close();
}
