// Makes the light copies of the recorded sounds (studio/shared/src/lightSounds.ts says what they are) and checks
// each one against its original. Run it once after deploy/fetch-samples.mts; it needs
// ffmpeg and no network.
//
//   tsx deploy/light-sounds.mts <packs folder>            makes what is missing, then stops
//   tsx deploy/light-sounds.mts <packs folder> --report   also prints every measurement as one JSON line per file
//   tsx deploy/light-sounds.mts --kits <kits folder>      our own kits: writes <kits>/light (run by hand, committed)
//   tsx deploy/light-sounds.mts --kits <kits folder> --check   checks the committed copies, writes nothing
//
// The originals are never changed, and everything made is under <packs>/light-1, so deleting that folder and
// light-1.json undoes it. The list is written last (and now and then on the way), one rename at a time: a visitor never
// sees a copy that is not whole. It stops, and says so, when the disk has less than LIGHT_MIN_FREE_GB (7) left.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KITS_FLAC, KITS_WAV, LENGTH_TAG, LIGHT_FOLDER, LIGHT_LIST, lightPath, originalLength, type LightKind, type LightList, type LightZone } from '../studio/shared/src/lightSounds';
import { soundPacksFor } from '../studio/shared/src/soundPacks';
import { checkGmFile, gitBlobId, gmFirstFonts, GM_PIN, type GmPin } from './fetch-samples.mjs';

export { gitBlobId as gitId };

const RATE = 48_000;   // Opus works at 48 kHz, whatever it was given
/** Bits a second by channels: the first passes the check for most sounds (a tenth of a WAV); the second is for the rest. */
const BITRATES = { 1: [96_000, 192_000], 2: [160_000, 320_000] } as const;
const MAX_SECONDS = 60;

// ---------------------------------------------------------------- reading and making

export interface WavInfo { channels: number; rate: number; bits: number; frames: number }
/** What a WAV says of itself, or null when it is not plain PCM (or float) with a whole number of frames. */
export function wavInfo(b: Buffer): WavInfo | null {
  if (b.length < 44 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') return null;
  let fmt: Omit<WavInfo, 'frames'> | null = null, align = 0;
  for (let at = 12; at + 8 <= b.length;) {
    const id = b.toString('latin1', at, at + 4), size = b.readUInt32LE(at + 4);
    if (id === 'fmt ' && size >= 16 && at + 24 <= b.length) { fmt = { channels: b.readUInt16LE(at + 10), rate: b.readUInt32LE(at + 12), bits: b.readUInt16LE(at + 22) }; align = b.readUInt16LE(at + 20); }
    if (id === 'data') {
      if (!fmt || !align || !fmt.rate) return null;
      return { ...fmt, frames: Math.floor(Math.min(size, b.length - at - 8) / align) };
    }
    at += 8 + size + (size & 1);
  }
  return null;
}

const FF = ['-hide_banner', '-nostdin', '-v', 'error', '-threads', '1'];
function run(args: string[], input?: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', [...FF, ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    let err = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), 120_000);
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    p.stdin.on('error', () => {});
    p.on('error', reject);
    p.on('close', (code) => { clearTimeout(timer); if (code === 0) resolve(Buffer.concat(out)); else reject(new Error(`ffmpeg: ${err.trim() || `ended with ${code}`}`)); });
    p.stdin.end(input);
  });
}

/** A sound file as float samples at 48 kHz, one array a channel. */
export async function decode(file: Buffer, channels: number): Promise<Float32Array[]> {
  const raw = await run(['-i', 'pipe:0', '-map', '0:a:0', '-ac', String(channels), '-ar', String(RATE), '-f', 'f32le', 'pipe:1'], file);
  const n = Math.floor(raw.length / 4 / channels);
  const all = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + n * channels * 4));
  return Array.from({ length: channels }, (_, c) => { const x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = all[i * channels + c]; return x; });
}

/** The light copy of a WAV: Ogg Opus with the original's length written in it. The same input gives the same bytes. */
export function encode(wav: Buffer, info: WavInfo, bitrate: number): Promise<Buffer> {
  return run(['-i', 'pipe:0', '-map', '0:a:0', '-map_metadata', '-1', '-c:a', 'libopus', '-b:a', String(bitrate), '-vbr', 'on', '-compression_level', '10',
    '-application', 'audio', '-ar', String(RATE), '-metadata', `${LENGTH_TAG}=${info.frames}/${info.rate}`, '-fflags', '+bitexact', '-flags:a', '+bitexact', '-f', 'ogg', 'pipe:1'], wav);
}

/** The samples themselves, at their own rate and depth. */
const samplesOf = (file: Buffer) => run(['-i', 'pipe:0', '-map', '0:a:0', '-f', 's32le', '-c:a', 'pcm_s32le', 'pipe:1'], file);
/** A FLAC copy, or null when a single sample of it differs. */
export async function encodeExact(wav: Buffer, info: WavInfo): Promise<Buffer | null> {
  const copy = await run(['-i', 'pipe:0', '-map', '0:a:0', '-map_metadata', '-1', '-c:a', 'flac', '-compression_level', '8', '-fflags', '+bitexact', '-flags:a', '+bitexact', '-f', 'flac', 'pipe:1'], wav);
  if (copy.toString('latin1', 0, 4) !== 'fLaC') return null;
  // written to a pipe, ffmpeg leaves the length in the header at 0: it goes in here (STREAMINFO, the low 32 of its 36 bits)
  copy.writeUInt32BE(info.frames, 22);
  const [a, b] = [await samplesOf(wav), await samplesOf(copy)];
  return a.length === info.frames * info.channels * 4 && a.equals(b) ? copy : null;
}

// ---------------------------------------------------------------- the check

export interface Measured {
  /** Samples at 48 kHz the copy is longer (+) or shorter (-) than it should be. */
  length: number;
  /** Samples at 48 kHz the copy is late (+) or early (-), by the parts of the wave that carry the attack. */
  lag: number;
  /** How far outside the original's own attack the copy's attack falls, ms. */
  attackMs: number;
  /** Sound before the original starts, dB under the peak. */
  before: number;
  /** Loudness, copy minus original, dB; and of the loudest single sample. */
  level: number; peak: number;
  /** The largest difference of a third-octave band, dB, 40 Hz to 18 kHz: the bands an ear can find beside the loudest one
   *  (within 45 dB of it, each weighed as the ear hears it, the A curve). */
  band: number;
  /** What the original holds above 19.5 kHz, dB under the whole: a copy has nothing there. */
  above: number;
  /** The largest difference of loudness in any 10 ms, dB, where the sound is within 30 dB of its loudest 10 ms. */
  moment: number;
  /** The difference of the two waves under 5 kHz, dB under the sound. */
  wave: number;
  /** A loop's seam: how much the step from the last sample to the first one changed, dB under the peak. */
  seam: number;
}
/** What a copy must keep. Everything outside stays WAV. */
export const LIMITS = { length: 1, lag: 0.5, attackMs: 1, before: -45, level: 0.3, peak: 1.5, band: 1, above: -30, moment: 1.5, wave: -20, seam: -30 } as const;

/** The ear's own weighing of a frequency (IEC 61672 A curve), dB. */
export const aWeight = (f: number) => 2 + 20 * Math.log10((12194 ** 2 * f ** 4) / ((f * f + 20.6 ** 2) * Math.sqrt((f * f + 107.7 ** 2) * (f * f + 737.9 ** 2)) * (f * f + 12194 ** 2)));
const dB = (power: number) => 10 * Math.log10(Math.max(power, 1e-20));
const sum2 = (x: Float32Array, a = 0, b = x.length) => { let s = 0; for (let i = Math.max(0, a); i < Math.min(b, x.length); i++) s += x[i] * x[i]; return s; };

function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const w = (-2 * Math.PI) / len, half = len >> 1;
    for (let k = 0; k < half; k++) {
      const c = Math.cos(w * k), s = Math.sin(w * k);
      for (let i = k; i < n; i += len) { const j = i + half; const r = re[j] * c - im[j] * s, m = re[j] * s + im[j] * c; re[j] = re[i] - r; im[j] = im[i] - m; re[i] += r; im[i] += m; }
    }
  }
}
const FRAME = 4096;
const HANN = Float64Array.from({ length: FRAME }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME));
/** Power by frequency bin over a whole sound (all channels). */
function spectrum(chs: Float32Array[]): Float64Array {
  const out = new Float64Array(FRAME / 2);
  for (const x of chs) for (let at = -FRAME / 2; at < x.length; at += FRAME / 2) {
    const re = new Float64Array(FRAME), im = new Float64Array(FRAME);
    for (let i = 0; i < FRAME; i++) re[i] = (x[at + i] ?? 0) * HANN[i];
    fft(re, im);
    for (let k = 0; k < FRAME / 2; k++) out[k] += re[k] * re[k] + im[k] * im[k];
  }
  return out;
}
const between = (s: Float64Array, lo: number, hi: number) => { let p = 0; for (let k = Math.max(1, Math.round((lo * FRAME) / RATE)); k < Math.min(s.length, Math.round((hi * FRAME) / RATE)); k++) p += s[k]; return p; };

/** Low-passes by a moving average done three times (the first dip near 5 kHz): enough to compare the waves that carry the pitch. */
function low(x: Float32Array): Float32Array {
  let y = x;
  for (let pass = 0; pass < 3; pass++) {
    const z = new Float32Array(y.length);
    let s = 0;
    for (let i = -4; i < y.length; i++) { s += y[i + 4] ?? 0; s -= y[i - 5] ?? 0; if (i >= 0) z[i] = s / 9; }
    y = z;
  }
  return y;
}

/** Takes away what is under 20 Hz (rumble and a standing offset in some recordings: no ear hears it, Opus drops it). */
function hearable(x: Float32Array): Float32Array {
  const w = (2 * Math.PI * 20) / RATE, al = Math.sin(w) * Math.SQRT1_2, c = Math.cos(w), a0 = 1 + al;
  const b0 = (1 + c) / 2 / a0, b1 = -(1 + c) / a0, a1 = (-2 * c) / a0, a2 = (1 - al) / a0;
  const y = new Float32Array(x.length);
  // (as if the first sample had stood there for ever: an offset makes no step)
  let x1 = x[0] ?? 0, x2 = x1, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = b0 * x[i] + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; }
  return y;
}

/** Compares a copy with its original, both at 48 kHz. `frames`: the length the copy must have there. */
export function compare(origRaw: Float32Array[], copyRaw: Float32Array[], frames: number): Measured {
  const orig = origRaw.map(hearable), copy = copyRaw.map(hearable);
  const n = orig[0].length;
  const peakOf = (chs: Float32Array[]) => { let p = 0; for (const x of chs) for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > p) p = a; } return p; };
  const peak = peakOf(orig), power = orig.reduce((s, x) => s + sum2(x), 0);
  const length = copy[0].length - frames;
  if (!(peak > 0) || !(power > 0)) return { length, lag: 0, attackMs: 0, before: -200, level: peakOf(copy) > 1e-4 ? 99 : 0, peak: 0, band: 0, above: -200, moment: 0, wave: -200, seam: -200 };

  // late or early: where the two waves fit best, to a part of a sample
  // (steps from sample to sample, not the waves: Opus turns the phase of the deepest bass by a tenth of a millisecond, which no ear finds)
  const steps = (chs: Float32Array[]) => chs.map((x) => { const d = new Float32Array(x.length); for (let i = 1; i < x.length; i++) d[i] = x[i] - x[i - 1]; return d; });
  const [so1, sc1] = [steps(steps(orig)), steps(steps(copy))];
  const fit = (lag: number) => { let s = 0; so1.forEach((x, c) => { const y = sc1[c]; for (let i = Math.max(0, -lag); i < Math.min(n, y.length - lag); i++) s += x[i] * y[i + lag]; }); return s; };
  let best = 0, bestAt = -Infinity;
  const fits = new Map<number, number>();
  for (let l = -48; l <= 48; l++) { const f = fit(l); fits.set(l, f); if (f > bestAt) { bestAt = f; best = l; } }
  const a = fits.get(best - 1), c = fits.get(best + 1);
  const lag = a === undefined || c === undefined ? best : best + (a - c) / (2 * (a - 2 * bestAt + c) || 1);

  // the attack: the first moment the copy passes a part of the peak, against the moments the original passes a little less and a little more
  const envelope = (chs: Float32Array[], i: number) => { let m = 0; for (const x of chs) m = Math.max(m, Math.abs(x[i] ?? 0)); return m; };
  const crosses = (chs: Float32Array[], level: number) => { for (let i = 0; i < chs[0].length; i++) if (envelope(chs, i) >= level) return i; return chs[0].length; };
  let attack = 0;
  for (const part of [0.05, 0.2, 0.5]) {
    const at = crosses(copy, part * peak);
    attack = Math.max(attack, crosses(orig, (part / 1.3) * peak) - at, at - crosses(orig, Math.min(0.99, part * 1.3) * peak));
  }
  const starts = crosses(orig, 0.004 * peak) - 24;
  let early = 0, own = 0;
  for (let i = 0; i < starts; i++) { early = Math.max(early, envelope(copy, i)); own = Math.max(own, envelope(orig, i)); }

  // loudness from moment to moment
  const step = RATE / 100;
  const loud = (chs: Float32Array[], at: number) => chs.reduce((s, x) => s + sum2(x, at, at + step), 0);
  let top = 0;
  for (let at = 0; at + step <= n; at += step) top = Math.max(top, loud(orig, at));
  let moment = 0;
  for (let at = 0; at + step <= n; at += step) { const o = loud(orig, at); if (o > top * 1e-3) moment = Math.max(moment, Math.abs(dB(loud(copy, at)) - dB(o))); }

  const so = spectrum(orig), sc = spectrum(copy);
  const bands: [number, number][] = [];
  for (let f = 40; f < 18_000; f *= 2 ** (1 / 3)) bands.push([f, Math.min(f * 2 ** (1 / 3), 18_000)]);
  const heard = bands.map(([x, y]) => dB(between(so, x, y)) + aWeight(Math.sqrt(x * y)));
  const loudest = Math.max(...heard);
  let band = 0;
  for (const [i, [x, y]] of bands.entries()) { const o = between(so, x, y); if (heard[i] > loudest - 45) band = Math.max(band, Math.abs(dB(between(sc, x, y)) - dB(o))); }

  let off = 0, all = 0, seam = 0;
  origRaw.forEach((x, ch) => { const y = copyRaw[ch]; seam = Math.max(seam, Math.abs((y[Math.min(n, y.length) - 1] - y[0]) - (x[n - 1] - x[0]))); });
  orig.forEach((x, ch) => {
    const y = copy[ch];
    const lx = low(x), ly = low(y);
    for (let i = 0; i < n; i++) { off += (lx[i] - (ly[i] ?? 0)) ** 2; all += lx[i] ** 2; }
  });
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return {
    length, lag: r(lag), attackMs: r((Math.max(0, attack) / RATE) * 1000), before: r(early <= own * 1.5 ? -200 : 20 * Math.log10(early / peak)),
    level: r(dB(copy.reduce((s, x) => s + sum2(x), 0)) - dB(power)), peak: r(20 * Math.log10(peakOf(copy) / peak)),
    band: r(band), above: r(dB(between(so, 19_500, RATE / 2)) - dB(between(so, 20, RATE / 2))), moment: r(moment), wave: r(dB(off) - dB(all)), seam: r(20 * Math.log10(Math.max(seam / peak, 1e-10))),
  };
}

/** What is outside the limits, in words; nothing: the copy may be used. */
export function problems(m: Measured): string[] {
  const out: string[] = [];
  for (const k of ['length', 'lag', 'level', 'peak', 'band', 'moment', 'attackMs'] as const) if (!(Math.abs(m[k]) <= LIMITS[k])) out.push(`${k} ${m[k]}`);
  for (const k of ['before', 'above', 'wave', 'seam'] as const) if (!(m[k] <= LIMITS[k])) out.push(`${k} ${m[k]}`);
  return out;
}

/** The original's length at 48 kHz. */
export const framesAt48 = (i: WavInfo) => Math.round((i.frames * RATE) / i.rate);

export async function checkCopy(wav: Buffer, copy: Buffer, info: WavInfo): Promise<{ measured: Measured; problems: string[] }> {
  const said = originalLength(copy);
  if (said?.frames !== info.frames || said.rate !== info.rate) throw new Error('the copy does not say the length of its original');
  const measured = compare(await decode(wav, info.channels), await decode(copy, info.channels), framesAt48(info));
  return { measured, problems: problems(measured) };
}

/** Makes one copy and checks it: Opus, else FLAC. `copy` is null when the WAV must stay. `why`: what Opus did not keep. */
export async function lighten(wav: Buffer): Promise<{ copy: Buffer | null; kind: LightKind; why: string[]; measured?: Measured }> {
  const info = wavInfo(wav);
  if (!info || info.frames < 1 || (info.channels !== 1 && info.channels !== 2)) return { copy: null, kind: 'opus', why: ['not a plain mono or stereo WAV'] };
  if (info.frames / info.rate > MAX_SECONDS) return { copy: null, kind: 'opus', why: ['too long'] };
  let why: string[] = [], measured: Measured | undefined;
  for (const bitrate of BITRATES[info.channels]) {
    try {
      const copy = await encode(wav, info, bitrate);
      ({ measured, problems: why } = await checkCopy(wav, copy, info));
      if (!why.length && copy.length < wav.length * 0.5) return { copy, kind: 'opus', why, measured };
    } catch (e) { why = [(e as Error).message.slice(0, 200)]; }
  }
  const exact = await encodeExact(wav, info).catch(() => null);
  return { copy: exact && exact.length < wav.length * 0.8 ? exact : null, kind: 'flac', why, measured };
}

// ---------------------------------------------------------------- GM instruments

/** A soundfont file (`var x={ zones:[{…}] };`) taken apart as text, never run: its key ranges and their MP3s. Null: not as expected. */
export function splitFont(js: string): { zones: LightZone[]; files: Buffer[] } | null {
  const zones: LightZone[] = [], files: Buffer[] = [];
  const body = js.slice(js.indexOf('zones:['));
  if (!body.startsWith('zones:[') || js.split('={').length !== 2) return null;
  for (const m of body.matchAll(/\{([^{}]*)\}/g)) {
    const num = (k: string) => { const v = new RegExp(`(?:^|[\\s,])${k}\\s*:\\s*(-?\\d+(?:\\.\\d+)?)\\s*(?:,|$)`).exec(m[1]); return v ? Number(v[1]) : NaN; };
    const zone = ['originalPitch', 'keyRangeLow', 'keyRangeHigh', 'loopStart', 'loopEnd', 'coarseTune', 'fineTune', 'sampleRate'].map(num);
    const file = /(?:^|[\s,])file\s*:\s*'([A-Za-z0-9+/=]+)'/.exec(m[1]);
    if (!file || zone.some((n) => !Number.isFinite(n)) || /(?:^|[\s,])sample\s*:/.test(m[1])) return null;
    zones.push(zone as LightZone);
    files.push(Buffer.from(file[1], 'base64'));
  }
  // every `{` after `zones:[` is a key range: nothing was passed over
  return zones.length > 0 && zones.length === (body.match(/\{/g) ?? []).length ? { zones, files } : null;
}

// ---------------------------------------------------------------- the job

async function freeGb(dir: string): Promise<number> { const s = await fs.statfs(dir); return (s.bavail * s.bsize) / 1024 ** 3; }
async function put(file: string, body: Buffer | string) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(`${file}.part`, body);
  await fs.rename(`${file}.part`, file);
}
async function wavsUnder(dir: string, rel = ''): Promise<string[]> {
  const out: string[] = [];
  for (const e of await fs.readdir(path.join(dir, rel), { withFileTypes: true }).catch(() => [])) {
    const p = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory() && p !== 'light') out.push(...await wavsUnder(dir, p)) ; else if (e.isFile() && /\.wav$/i.test(e.name) && !e.name.startsWith('._')) out.push(p);
  }
  return out.sort();
}

export interface JobResult { made: number; kept: number; refused: number; fonts: number; stopped: string | null }
export interface JobOptions { minFreeGb?: number; pin?: GmPin; /** The soundfonts to split. */ fonts?: string[]; report?(line: object): void; log?(line: string): void; free?(dir: string): Promise<number> }

/** Makes the copies that are missing. Running it again does only what is new. */
export async function makeCopies(packs: string, o: JobOptions = {}): Promise<JobResult> {
  const minFree = o.minFreeGb ?? 7, log = o.log ?? console.log, free = o.free ?? freeGb, pin = o.pin ?? GM_PIN;
  const out = path.join(packs, LIGHT_FOLDER), noteFile = path.join(out, 'refused.json');
  const r: JobResult = { made: 0, kept: 0, refused: 0, fonts: 0, stopped: null };
  // files that did not pass, by the size and time of their original: not tried again until it changes
  const refused: Record<string, { is: string; why: string[] }> = await fs.readFile(noteFile, 'utf8').then(JSON.parse).catch(() => ({}));
  const without: Record<string, Set<string>> = {};
  const flac: Record<string, Set<string>> = {};
  const list: LightList = { v: 1, wav: {}, flac: {}, gm: {} };
  const sorted = (x: Record<string, Set<string>>) => Object.fromEntries(Object.entries(x).map(([f, s]) => [f, [...s].sort()]));
  let written = '';
  const publish = async () => {
    list.wav = sorted(without);
    list.flac = sorted(flac);
    const text = JSON.stringify(list);
    if (text === written) return;
    if (Object.keys(refused).length) await put(noteFile, JSON.stringify(refused, null, 1));
    await put(path.join(packs, LIGHT_LIST), text);
    written = text;
  };
  const full = async () => { const gb = await free(packs); if (gb >= minFree) return false; r.stopped = `only ${gb.toFixed(1)} GB free (${minFree} needed)`; return true; };

  const todo: { folder: string; rel: string; from: string; is: string }[] = [];
  for (const pack of soundPacksFor('hosted').filter((p) => !p.bundled)) {
    const top = pack.folder.split('/')[0];
    const files = await wavsUnder(path.join(packs, top));
    if (!files.length) continue;
    without[top] = new Set();
    flac[top] = new Set();
    for (const rel of files) {
      const from = path.join(packs, top, rel);
      const st = await fs.stat(from);
      const is = `${st.size}/${Math.round(st.mtimeMs)}`;
      const have = async (kind: LightKind) => { const c = await fs.stat(path.join(out, top, lightPath(rel, kind))).catch(() => null); return Boolean(c?.isFile() && c.size > 0 && c.mtimeMs >= st.mtimeMs); };
      if (await have('opus')) { r.kept++; continue; }
      if (await have('flac')) { r.kept++; flac[top].add(rel); continue; }
      without[top].add(rel);
      if (refused[`${top}/${rel}`]?.is === is) r.refused++; else todo.push({ folder: top, rel, from, is });
    }
  }

  // instruments first: quick (nothing is encoded), and most tracks play them. Only the soundfont an instrument plays by
  // itself: the list names every key range, and all 865 soundfonts would make it five times as long for everybody
  const fonts = o.fonts ?? await gmFirstFonts().catch((e: Error) => { log(`light sounds: the instruments stay whole (${e.message.slice(0, 200)})`); return [] as string[]; });
  for (const font of [...fonts].sort()) {
    const body = /^[\w-]+$/.test(font) ? await fs.readFile(path.join(packs, 'gm', `${font}.js`)).catch(() => null) : null;
    const parts = !body || checkGmFile(font, body, pin) ? null : splitFont(body.toString('utf8'));
    if (!parts) continue;
    let whole = true;
    for (const [i, file] of parts.files.entries()) {
      const to = path.join(out, 'gm', font, `${i}.mp3`);
      if ((await fs.stat(to).catch(() => null))?.size === file.length) continue;
      if (await full()) { whole = false; break; }
      await put(to, file);
    }
    if (r.stopped) break;
    if (whole) { list.gm[font] = parts.zones; r.fonts++; }
  }
  await publish();
  log(`light sounds: ${r.fonts} instruments split; ${todo.length} recordings to do, ${r.kept} done before, ${r.refused} stay WAV`);

  for (const [i, t] of todo.entries()) {
    if (r.stopped || await full()) break;
    const { copy, kind, why, measured } = await lighten(await fs.readFile(t.from));
    o.report?.({ file: `${t.folder}/${t.rel}`, bytes: Number(t.is.split('/')[0]), light: copy?.length ?? null, kind: copy ? kind : 'wav', why, ...measured });
    if (copy) { await put(path.join(out, t.folder, lightPath(t.rel, kind)), copy); if (kind === 'flac') flac[t.folder].add(t.rel); without[t.folder].delete(t.rel); r.made++; }
    else { refused[`${t.folder}/${t.rel}`] = { is: t.is, why }; r.refused++; }
    if (i % 100 === 99) { await publish(); log(`light sounds: ${i + 1}/${todo.length}`); }
  }
  if (Object.keys(refused).length) await put(noteFile, JSON.stringify(refused, null, 1));
  await publish();
  log(`light sounds: ${r.made} made, ${r.kept} done before, ${r.refused} stay WAV, ${r.fonts} instruments${r.stopped ? `; stopped: ${r.stopped}` : '; done'}`);
  return r;
}

/** Our own kits: `<kits>/light/<kit>/<sound>.ogg` or `.flac`, committed with the app. `check`: compares what is there. */
export async function makeKits(kits: string, check: boolean): Promise<string[]> {
  const wrong: string[] = [];
  for (const rel of await wavsUnder(kits)) {
    const name = rel.replace(/\.wav$/, '');
    const said = KITS_WAV.includes(name) ? null : KITS_FLAC.includes(name) ? 'flac' : 'opus';
    const wav = await fs.readFile(path.join(kits, rel)), info = wavInfo(wav);
    const at = (kind: LightKind) => path.join(kits, 'light', lightPath(rel, kind));
    if (check) {
      if (!said) continue;
      const copy = await fs.readFile(at(said)).catch(() => null);
      let why = copy && info ? [] as string[] : ['no copy'];
      if (copy && info) why = said === 'opus' ? await checkCopy(wav, copy, info).then((r) => r.problems, (e: Error) => [e.message]) : (await samplesOf(wav)).equals(await samplesOf(copy)) ? [] : ['other samples'];
      if (why.length) wrong.push(`${name}: ${why.join(', ')}`);
      continue;
    }
    const { copy, kind, why, measured } = await lighten(wav);
    for (const k of ['opus', 'flac'] as const) if (copy && k === kind) await put(at(k), copy); else await fs.rm(at(k), { force: true });
    const is = copy ? kind : null;
    if (is !== said) wrong.push(`${name}: is ${is ?? 'wav'} (correct KITS_FLAC / KITS_WAV in studio/shared/src/lightSounds.ts)`);
    console.log(`${name}: ${wav.length} -> ${copy?.length ?? wav.length} ${is ?? 'wav'} ${why.join(', ')} ${JSON.stringify(measured)}`);
  }
  return wrong;
}

async function main() {
  const args = process.argv.slice(2);
  const kits = args.indexOf('--kits');
  if (kits >= 0) {
    if (!args[kits + 1]) { console.error('--kits <folder>'); process.exit(2); }
    const wrong = await makeKits(args[kits + 1], args.includes('--check'));
    if (wrong.length) { console.error(wrong.join('\n')); process.exit(1); }
    return;
  }
  const dir = args[0];
  if (!dir || dir.startsWith('--')) { console.error('usage: tsx deploy/light-sounds.mts <packs folder> [--report]'); process.exit(2); }
  const encoders = await new Promise<string>((ok) => { execFile('ffmpeg', ['-hide_banner', '-encoders'], (_e, out) => ok(String(out ?? ''))); });
  if (!encoders.includes('libopus')) { console.error('light sounds: this ffmpeg cannot make Opus; nothing done'); process.exit(1); }
  const min = Number(process.env.LIGHT_MIN_FREE_GB);
  await makeCopies(dir, { ...(min > 0 ? { minFreeGb: min } : {}), ...(args.includes('--report') ? { report: (l) => console.log(JSON.stringify(l)) } : {}) });
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
