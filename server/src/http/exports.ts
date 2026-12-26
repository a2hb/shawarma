import { randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Context, Hono } from 'hono';
import { z } from 'zod';
import { dbToGain, levelGainDb, Limiter, LoudnessMeter } from '@shawarma/shared';
import type { AppEnv } from '../auth/context';
import { slugify, type ProjectStore } from '../projects/store';
import type { Taken } from '../billing/entitlements';
import { spawnFfmpeg } from '../render/ffmpeg';
import { CLIP_MAX_SEC } from '../clips/plan';
import { EXPORT_BODY_LIMIT, EXPORT_CHUNK_LIMIT } from './guard';

// Exports arrive as raw float32 PCM, streamed to disk (never buffered in memory) in offset-checked
// chunks: POST /exports/start {name} -> {uploadId}; PUT /exports/:uploadId/f32?offset=N (repeat);
// POST /exports/:uploadId/finish (normalise -> 24-bit WAV + MP3 [+ small copy]) or DELETE /exports/:uploadId.
// Each upload has its own temp file (CACHE_DIR/uploads/<uploadId>), so concurrent exports never share files.

const FFMPEG_BASE_TIMEOUT_MS = 60_000;
/** Size budget for the optional small MP3 copy: under 20 MB whether MB means 10^6 or 2^20 bytes. */
export const SMALL_TARGET_BYTES = 19.5e6;
const MP3_BITRATES_K = [320, 256, 224, 192, 160, 128, 112, 96, 80, 64];
const MIN_SMALL_K = 64;

export class PayloadTooLargeError extends Error {}

export interface SmallPlan { kbps: number; channels: 1 | 2; fits: boolean; estimatedBytes: number }

/**
 * Bitrate for the small copy: the highest standard CBR MP3 bitrate whose size for `durationSec`
 * stays under SMALL_TARGET_BYTES (1 % kept for headers/padding). Never below 64k; when even 64k is
 * too big the copy is made mono at 64k and `fits` is false so the caller can report it.
 */
export function smallMp3Plan(durationSec: number): SmallPlan {
  const d = Math.max(durationSec, 0.001);
  const bytes = (k: number) => Math.ceil((k * 1000 / 8) * d);
  const budget = SMALL_TARGET_BYTES * 0.99;
  const k = MP3_BITRATES_K.find((b) => bytes(b) <= budget);
  if (k !== undefined) return { kbps: k, channels: 2, fits: true, estimatedBytes: bytes(k) };
  return { kbps: MIN_SMALL_K, channels: 1, fits: bytes(MIN_SMALL_K) <= SMALL_TARGET_BYTES, estimatedBytes: bytes(MIN_SMALL_K) };
}

/** Duration of a PCM WAV from its header (walks the RIFF chunks; trusts the file size if the data size is unset). */
export async function wavDurationSec(file: string): Promise<number> {
  const fh = await fs.open(file, 'r');
  try {
    const { size } = await fh.stat();
    const head = Buffer.alloc(Math.min(size, 64 * 1024));
    await fh.read(head, 0, head.length, 0);
    if (head.length < 12 || head.toString('ascii', 0, 4) !== 'RIFF' || head.toString('ascii', 8, 12) !== 'WAVE') throw new Error('not a WAV file');
    let o = 12;
    let byteRate = 0;
    while (o + 8 <= head.length) {
      const id = head.toString('ascii', o, o + 4);
      const len = head.readUInt32LE(o + 4);
      if (id === 'fmt ') byteRate = head.readUInt32LE(o + 16);
      if (id === 'data') {
        if (!byteRate) break;
        const dataBytes = len === 0 || len === 0xffffffff ? size - (o + 8) : Math.min(len, size - (o + 8));
        return dataBytes / byteRate;
      }
      o += 8 + len + (len % 2);
    }
    throw new Error('WAV has no fmt/data chunk');
  } finally {
    await fh.close();
  }
}

/** The credit line saved in a download's tags and offered to paste under a video. */
import { CREDIT_LINE } from '@shawarma/shared';
export { CREDIT_LINE };
/** What a download's tags say: the track's name, the maker's nickname (none: no artist tag) and the credit line. */
export interface Credit { title: string; artist: string | null; comment: string }

/**
 * ffmpeg's tag arguments for a file it writes: the credit's title, artist and comment, or (`null`) no tags at all, so
 * nothing from the input (the WAV's own INFO) carries over. Values are single arguments (never a shell): any text is fine.
 */
export function metadataArgs(m: Credit | null | undefined): string[] {
  if (!m) return ['-map_metadata', '-1'];
  const clean = (v: string) => v.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 200);
  return ['-map_metadata', '-1', '-metadata', `title=${clean(m.title)}`, ...(m.artist ? ['-metadata', `artist=${clean(m.artist)}`] : []), '-metadata', `comment=${clean(m.comment)}`];
}

function ffmpegMp3(wav: string, mp3: string, opts: { kbps: number; channels?: 1 | 2; timeoutMs: number; meta?: Credit | null }) {
  const args = ['-y', '-loglevel', 'error', '-protocol_whitelist', 'file', '-f', 'wav', '-i', wav, '-c:a', 'libmp3lame', '-b:a', `${opts.kbps}k`];
  if (opts.channels === 1) args.push('-ac', '1');
  // ID3v2.3: the tag version every player and file manager reads
  args.push(...metadataArgs(opts.meta), '-id3v2_version', '3', mp3);
  return new Promise<void>((resolve, reject) => {
    const p = spawnFfmpeg(args);
    let stderr = '';
    p.stderr?.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
    const timer = setTimeout(() => { p.kill('SIGKILL'); reject(new Error('ffmpeg timed out')); }, opts.timeoutMs);
    p.on('exit', (c) => {
      clearTimeout(timer);
      if (c === 0) resolve();
      else reject(new Error(`ffmpeg exited ${c}: ${stderr.trim().slice(-500)}`));
    });
    p.on('error', (e) => {
      clearTimeout(timer);
      reject((e as NodeJS.ErrnoException).code === 'ENOENT' ? new Error('ffmpeg not found on PATH') : new Error(`ffmpeg failed: ${e.message}`));
    });
  });
}

/** Streams a request body into `file` (from byte `start`), counting bytes; aborts with PayloadTooLargeError past `limit`. */
export async function streamToFile(body: ReadableStream<Uint8Array> | null, file: string, opts: { start?: number; limit: number; onData?: (b: Buffer) => void }): Promise<number> {
  const start = opts.start ?? 0;
  const out = createWriteStream(file, start > 0 ? { flags: 'r+', start } : { flags: 'w' });
  let n = 0;
  const count = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      n += chunk.length;
      if (n > opts.limit) cb(new PayloadTooLargeError(`request body larger than ${opts.limit} bytes`));
      else { opts.onData?.(chunk); cb(null, chunk); }
    },
  });
  // pipeline owns every stream's 'error' (open failures included), so nothing is ever unhandled
  const src = body ? Readable.fromWeb(body as import('node:stream/web').ReadableStream<Uint8Array>) : Readable.from([]);
  await pipeline(src, count, out);
  return n;
}

/**
 * Export file stem: 1-100 letters, digits, '_', '-' or '.', not starting or ending with '.' and without
 * '..' (so `<name>.wav` etc. always pass the project store's own file-name check).
 */
export const EXPORT_NAME = /^(?!.*\.\.)(?!.*\.$)[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,99}$/u;
const startBody = z.object({
  name: z.string().regex(EXPORT_NAME, 'export name must be 1-100 letters, digits, "_", "-" or "." and not start with "."').optional(),
  /** The video for TikTok: the upload must end as a video (finish with `video`), never as a WAV and MP3. */
  clip: z.literal(true).optional(),
}).strict();

/** Export file stem for a project when none is given: a slug of its id (any folder name works), else "song". */
export function defaultExportName(projectId: string): string {
  const slug = slugify(projectId).slice(0, 100);
  return EXPORT_NAME.test(slug) ? slug : 'song';
}
const finishBody = z.object({
  format: z.literal('f32'),
  sampleRate: z.number().int().min(8000).max(384000),
  channels: z.union([z.literal(1), z.literal(2)]),
  small: z.boolean().optional(),
  /** A clip export: the uploaded video (H.264 Annex B, or VP8/VP9 in IVF) plus this audio become one MP4. */
  video: z.object({ codec: z.enum(['h264', 'ivf']), fps: z.number().int().min(1).max(60) }).strict().optional(),
  /** The credit line in the file's tags (default on; off only where opts.credit says the person may). */
  credit: z.boolean().optional(),
}).strict();

/**
 * The clip's MP4: the browser's video and the normalised audio. H.264 is copied as it is; VP8/VP9 (browsers
 * without an H.264 encoder) is re-encoded to H.264, which is what TikTok and phones expect.
 */
export function ffmpegMp4Args(video: string, codec: 'h264' | 'ivf', fps: number, wav: string, mp4: string, meta?: Credit | null): string[] {
  // the video is the person's own upload: its format is forced (never guessed from its content, so a text
  // playlist, SDP or concat file is never opened as one) and ffmpeg may read local files only
  const local = ['-protocol_whitelist', 'file'];
  const input = codec === 'h264' ? [...local, '-framerate', String(fps), '-f', 'h264', '-i', video] : [...local, '-f', 'ivf', '-i', video];
  // raw H.264 carries no timestamps: frame N is at N/fps (the browser encodes without B-frames, so decode order is play order)
  const encode = codec === 'h264' ? ['-c:v', 'copy', '-bsf:v', `setts=ts=N/(${fps}*TB)`] : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p'];
  // a clip is never longer than CLIP_MAX_SEC, whatever was uploaded
  return ['-y', '-loglevel', 'error', ...input, ...local, '-f', 'wav', '-i', wav, '-map', '0:v:0', '-map', '1:a:0', ...encode, '-c:a', 'aac', '-b:a', '192k', '-shortest', '-t', String(CLIP_MAX_SEC), ...(meta === undefined ? [] : metadataArgs(meta)), '-movflags', '+faststart', '-f', 'mp4', mp4];
}

function ffmpegRun(args: string[], timeoutMs: number) {
  return new Promise<void>((resolve, reject) => {
    const p = spawnFfmpeg(args);
    let stderr = '';
    p.stderr?.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
    const timer = setTimeout(() => { p.kill('SIGKILL'); reject(new Error('ffmpeg timed out')); }, timeoutMs);
    p.on('exit', (c) => {
      clearTimeout(timer);
      if (c === 0) resolve();
      else reject(new Error(`ffmpeg exited ${c}: ${stderr.trim().slice(-500)}`));
    });
    p.on('error', (e) => {
      clearTimeout(timer);
      reject((e as NodeJS.ErrnoException).code === 'ENOENT' ? new Error('ffmpeg not found on PATH') : new Error(`ffmpeg failed: ${e.message}`));
    });
  });
}

/** Exports are normalised to this peak. */
export const NORMALISE_DB = -1;
export const normaliseGain = (peak: number, targetDb: number) => (peak > 0 ? 10 ** (targetDb / 20) / peak : 1);

/** Running |max| over little-endian float32 bytes arriving in arbitrary pieces; NaN and ±Infinity are ignored. */
export class PeakTracker {
  peak = 0;
  bytes = 0;
  private carry = Buffer.alloc(0);
  push(b: Buffer) {
    this.bytes += b.length;
    const buf = this.carry.length ? Buffer.concat([this.carry, b]) : b;
    const n = Math.floor(buf.length / 4);
    const f = new Float32Array(n);
    Buffer.from(f.buffer).set(buf.subarray(0, n * 4));
    let p = this.peak;
    for (let i = 0; i < n; i++) { const a = Math.abs(f[i]); if (a > p && a !== Infinity) p = a; } // NaN never wins
    this.peak = p;
    this.carry = Buffer.from(buf.subarray(n * 4));
  }
}

export async function scanF32Peak(file: string): Promise<number> {
  const t = new PeakTracker();
  for await (const b of createReadStream(file, { highWaterMark: 1 << 20 })) t.push(b as Buffer);
  return t.peak;
}

/**
 * The loudness of interleaved float32 PCM in a file (BS.1770, gated: shared/loudness.ts) and its sample peak, read
 * once from the disk. What a download or a render is levelled by.
 */
export async function scanF32Level(file: string, channels: number, sampleRate: number): Promise<{ lufs: number; peak: number }> {
  const m = new LoudnessMeter(sampleRate);
  let carry = Buffer.alloc(0);
  for await (const b of createReadStream(file, { highWaterMark: 1 << 20 })) {
    const buf = carry.length ? Buffer.concat([carry, b as Buffer]) : (b as Buffer);
    const frames = Math.floor(buf.length / (4 * channels));
    const f = new Float32Array(frames * channels);
    Buffer.from(f.buffer).set(buf.subarray(0, frames * channels * 4));
    const chs = Array.from({ length: channels }, (_, c) => { const x = new Float32Array(frames); for (let i = 0; i < frames; i++) x[i] = f[i * channels + c]; return x; });
    m.push(chs);
    carry = Buffer.from(buf.subarray(frames * channels * 4));
  }
  return { lufs: m.integrated(), peak: m.peak };
}

/**
 * The gain a track gets on its way to a file: to TARGET_LUFS (-14, what streaming plays at), then the limiter keeps
 * its peaks under -1 dBFS. Before every download was only peak-normalised to -1 dBFS, so a track's loudness was
 * whatever its peaks allowed: -6 LUFS and bent by the output ceiling, or quiet.
 */
export const levelGain = (lufs: number) => dbToGain(levelGainDb(lufs));

type WriteStreamFactory = (file: string) => Writable;

/**
 * Streams interleaved float32 PCM from `src` into a 24-bit PCM WAV at `dst`, scaled by `gain` and
 * clamped to ±1 (non-finite samples become 0). Exact length: frames = size / (4 * channels). Memory
 * stays at one read block. Any read/write error rejects (never an unhandled stream 'error') and
 * removes `dst`.
 */
export async function f32ToWav24(src: string, dst: string, o: { channels: number; sampleRate: number; gain: number; limit?: boolean; createWriteStream?: WriteStreamFactory }): Promise<{ frames: number; peak: number; bent: number }> {
  const { size } = await fs.stat(src);
  const frames = Math.floor(size / (4 * o.channels));
  const dataBytes = frames * o.channels * 3;
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + dataBytes, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(o.channels, 22);
  h.writeUInt32LE(o.sampleRate, 24); h.writeUInt32LE(o.sampleRate * o.channels * 3, 28); h.writeUInt16LE(o.channels * 3, 32); h.writeUInt16LE(24, 34);
  h.write('data', 36); h.writeUInt32LE(dataBytes, 40);
  let carry = Buffer.alloc(0);
  let left = frames * o.channels; // samples still to write (ignores a torn trailing frame)
  let headerSent = false;
  let peak = 0;
  const ch = o.channels;
  // with `limit`, after the gain a look-ahead limiter (shared/loudness.ts) keeps every peak under -1 dBFS
  const limiter = o.limit ? new Limiter(o.sampleRate, ch) : null;
  const toBytes = (f: Float32Array, n: number, gain: number) => {
    const pcm = Buffer.allocUnsafe(n * 3);
    for (let i = 0, j = 0; i < n; i++, j += 3) {
      const x0 = f[i];
      let s = Number.isFinite(x0) ? x0 * gain : 0;
      s = s > 1 ? 1 : s < -1 ? -1 : s === s ? s : 0;
      const a = s < 0 ? -s : s;
      if (a > peak) peak = a;
      const x = Math.round(s < 0 ? s * 0x800000 : s * 0x7fffff);
      pcm[j] = x & 0xff; pcm[j + 1] = (x >> 8) & 0xff; pcm[j + 2] = (x >> 16) & 0xff;
    }
    return pcm;
  };
  const limited = (planar: Float32Array[]) => {
    const n = planar[0]?.length ?? 0;
    const f = new Float32Array(n * ch);
    for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) f[i * ch + c] = planar[c][i];
    return toBytes(f, n * ch, 1);
  };
  const toPcm = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      if (!headerSent) { headerSent = true; this.push(h); }
      const buf = carry.length ? Buffer.concat([carry, chunk]) : chunk;
      // whole frames only, so the limiter sees every channel of a frame together
      const n = Math.floor(Math.min(Math.floor(buf.length / 4), left) / ch) * ch;
      const f = new Float32Array(n);
      Buffer.from(f.buffer).set(buf.subarray(0, n * 4));
      left -= n;
      carry = Buffer.from(buf.subarray(n * 4));
      if (!limiter) return cb(null, toBytes(f, n, o.gain));
      const frames = n / ch;
      const planar = Array.from({ length: ch }, (_, c) => { const x = new Float32Array(frames); for (let i = 0; i < frames; i++) { const v = f[i * ch + c]; x[i] = Number.isFinite(v) ? v * o.gain : 0; } return x; });
      cb(null, limited(limiter.process(planar)));
    },
    flush(cb) {
      if (!headerSent) { headerSent = true; this.push(h); }
      cb(null, limiter ? limited(limiter.flush()) : undefined);
    },
  });
  try {
    await pipeline(createReadStream(src, { highWaterMark: 1 << 20 }), toPcm, (o.createWriteStream ?? ((f: string) => createWriteStream(f)))(dst));
  } catch (e) {
    await fs.rm(dst, { force: true });
    throw e;
  }
  return { frames, peak, bent: limiter?.bent ?? 0 };
}

/**
 * Adds the credit to a WAV as a LIST/INFO chunk after its sound (INAM title, IART artist, ICMT comment; what file
 * managers and players read), and sets the RIFF size again. A data chunk of odd size gets its pad byte first.
 */
export async function appendWavInfo(file: string, m: Credit): Promise<void> {
  const sub = (id: string, text: string) => {
    const body = Buffer.from(`${text.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 200)}\0`, 'utf8');
    const head = Buffer.alloc(8);
    head.write(id, 0, 'latin1'); head.writeUInt32LE(body.length, 4);
    return Buffer.concat([head, body, body.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  };
  const info = Buffer.concat([Buffer.from('INFO', 'latin1'), sub('INAM', m.title), ...(m.artist ? [sub('IART', m.artist)] : []), sub('ICMT', m.comment)]);
  const list = Buffer.alloc(8);
  list.write('LIST', 0, 'latin1'); list.writeUInt32LE(info.length, 4);
  const fh = await fs.open(file, 'r+');
  try {
    let { size } = await fh.stat();
    if (size % 2) { await fh.write(Buffer.alloc(1), 0, 1, size); size += 1; }
    await fh.write(Buffer.concat([list, info]), 0, list.length + info.length, size);
    const riff = Buffer.alloc(4);
    riff.writeUInt32LE(size + list.length + info.length - 8, 0);
    await fh.write(riff, 0, 4, 4);
  } finally { await fh.close(); }
}

/** Files written by `convert`, all under unique temporary names until `commit`. */
async function convert(wav: string, mp3: string, smallMp3: string, small: boolean, meta: Credit | null = null) {
  try {
    // unreadable header: let ffmpeg report the real problem (missing binary, corrupt file)
    const duration = await wavDurationSec(wav).catch(() => null);
    const timeoutMs = FFMPEG_BASE_TIMEOUT_MS + (duration ?? 0) * 1000;
    await ffmpegMp3(wav, mp3, { kbps: 320, timeoutMs, meta });
    if (!small) return {};
    if (duration === null) throw new Error('could not read the WAV duration for the small copy');
    const plan = smallMp3Plan(duration);
    await ffmpegMp3(wav, smallMp3, { kbps: plan.kbps, channels: plan.channels, timeoutMs, meta });
    const bytes = (await fs.stat(smallMp3)).size;
    const note = plan.fits ? undefined : `song is ${Math.round(duration)} s: even mono 64k is ${(bytes / 1e6).toFixed(1)} MB, over the 20 MB target`;
    return { small: { kbps: plan.kbps, channels: plan.channels, bytes, fits: plan.fits && bytes < 20e6, ...(note ? { note } : {}) } };
  } catch (e) {
    await Promise.all([wav, mp3, smallMp3].map((f) => fs.rm(f, { force: true })));
    throw e;
  }
}

/**
 * The same conversion as an export's finish, for PCM that did not come through an upload (the render
 * worker, render/jobs.ts): interleaved float32 in `src`, levelled to -14 LUFS with its peaks limited under -1 dBFS
 * (`peak` is the tracked peak, no longer used for the gain), into a
 * 24-bit WAV at `wav`, and an MP3 (320k) at `mp3` when asked. The caller picks the (temporary) names and
 * moves the files into place; on failure every output is removed.
 */
export async function convertPcm(src: string, o: { channels: 1 | 2; sampleRate: number; peak: number; wav: string; mp3?: string; kbps?: number; meta?: Credit | null }): Promise<{ frames: number; peakDb: number; lufs: number }> {
  try {
    // levelled to -14 LUFS, peaks limited under -1 dBFS (as a download: the finish route below)
    const { lufs } = await scanF32Level(src, o.channels, o.sampleRate);
    const { frames, peak } = await f32ToWav24(src, o.wav, { channels: o.channels, sampleRate: o.sampleRate, gain: levelGain(lufs), limit: true });
    if (o.mp3) await ffmpegMp3(o.wav, o.mp3, { kbps: o.kbps ?? 320, timeoutMs: FFMPEG_BASE_TIMEOUT_MS + (frames / o.sampleRate) * 1000, meta: o.meta ?? null });
    return { frames, peakDb: peak > 0 ? 20 * Math.log10(peak) : -120, lufs };
  } catch (e) {
    await Promise.all([o.wav, o.mp3].filter((f): f is string => Boolean(f)).map((f) => fs.rm(f, { force: true })));
    throw e;
  }
}

// ---- uploads ----

export const UPLOAD_ID = /^[0-9a-f]{32}$/;
export const MAX_CONCURRENT_UPLOADS = 2;
/** A person's earlier upload idle this long is taken as abandoned when they start another export. */
export const SUPERSEDE_IDLE_MS = 60 * 1000;
export const UPLOAD_MAX_AGE_MS = 60 * 60 * 1000;
/**
 * An upload holds one of the server's slots only while it is active: a request is in flight, or real data
 * (MIN_ACTIVE_BYTES or more in one request) arrived in the last ACTIVE_MS. An upload kept open with tiny
 * requests does not keep other people from starting theirs.
 */
export const ACTIVE_MS = 60 * 1000;
export const MIN_ACTIVE_BYTES = 64 * 1024;
/** Whatever its activity, an upload ends this long after its start (a clip is at most 30 s of audio and a short video). */
export const UPLOAD_LIFETIME_MS = 3 * 60 * 60 * 1000;
export const CLIP_UPLOAD_LIFETIME_MS = 15 * 60 * 1000;
/** A finish waits at most this long for a free conversion slot (the server's ffmpeg limit) before it says busy. */
export const FINISH_WAIT_MS = 2 * 60 * 1000;
/** Most float32 audio a clip may upload: CLIP_MAX_SEC (plus a second) at the highest rate, stereo. */
export const CLIP_AUDIO_LIMIT = (CLIP_MAX_SEC + 1) * 384000 * 2 * 4;
export const MIN_FREE_BYTES = 2 * 1024 ** 3;

/** What one person may still store, for an export replacing `replacing` bytes of files with the same name. */
export interface ExportRoom {
  /** Bytes the export's files may take in total. */
  bytes: number;
  /** What to tell the person when the export would not fit. */
  error: string;
  code: string;
  canUpgrade?: boolean;
}

/** WAV (24-bit) bytes for an upload of `f32Bytes` of float32 PCM, header included. */
export const wavBytesFor = (f32Bytes: number) => Math.ceil(f32Bytes / 4) * 3 + 44;
/** How many float32 bytes fit when the WAV may take `bytes`. */
const f32BytesFor = (bytes: number) => Math.max(0, Math.floor((bytes - 44) / 3) * 4);

export interface UploadOptions {
  /** Temp files live here, one per upload, named by the upload id (CACHE_DIR/uploads). */
  dir: string;
  /** Exports in progress (uploading or being converted) on the whole server. */
  maxConcurrent?: number;
  /** Exports in progress per person (hosted mode: 1); unset: no limit per person. */
  maxPerUser?: number;
  /**
   * Hosted mode: the storage the person has left (their plan's storage, and its largest single export).
   * Checked while the upload arrives (the WAV it will become) and again with the real sizes before the
   * files are moved into place. Unset: no quota (local mode).
   */
  room?: (owner: string, replacing: number) => Promise<ExportRoom>;
  /**
   * Hosted mode: the export credit's maker (the nickname; none: no artist tag) and whether this person may turn the
   * credit off (the plan that may hide the video mark). Unset (local mode): no artist, and the switch works.
   */
  credit?: (owner: string, projectId: string) => Promise<{ artist: string | null; canHide: boolean }>;
  /**
   * Hosted mode: what a song download (not a clip) of this track gives the person: `wav` false is MP3 only (Free), and
   * `take` counts the download the moment its files are ready (billing/entitlements.ts takeMp3). Unset: WAV and MP3, no count.
   */
  songFiles?: (owner: string, projectId: string) => Promise<{ wav: boolean; take: () => Promise<Taken> }>;
  /** Hosted mode: refuses a song export (not a clip) of a track the person may not download at all (402). Unset: allowed. */
  songExport?: (owner: string, projectId: string) => Promise<{ error: string; code: string; canUpgrade?: boolean } | null>;
  /** The server is shutting down: new exports are refused. */
  isDraining?: () => boolean;
  maxAgeMs?: number;
  minFreeBytes?: number;
  /** Free-space probe (tests inject one). */
  statfs?: (dir: string) => Promise<{ bavail: number | bigint; bsize: number | bigint }>;
  /** Output stream for the WAV (tests inject failing streams). */
  createWriteStream?: WriteStreamFactory;
  /** Moves a finished file into place (tests inject failures). */
  rename?: (from: string, to: string) => Promise<void>;
  now?: () => number;
}

interface Upload {
  id: string; ownerId: string; projectId: string; name: string; file: string; peak: PeakTracker; size: number; busy: boolean; lastActive: number;
  /** When it started: it ends UPLOAD_LIFETIME_MS (a clip: CLIP_UPLOAD_LIFETIME_MS) later. */
  startedAt: number;
  /** When real data last arrived (MIN_ACTIVE_BYTES or more in one request): it holds a slot for ACTIVE_MS after. */
  lastData: number;
  /** The video for a clip export (Video for TikTok): encoded in the browser, appended like the audio. */
  videoSize: number;
  /** Started as the video for TikTok: it finishes as a video only. */
  clip: boolean;
}
/** The video part of an upload, next to its audio file. */
/** An IVF file starts with "DKIF". */
const isIvf = async (file: string) => {
  const fh = await fs.open(file, 'r');
  try {
    const head = Buffer.alloc(4);
    await fh.read(head, 0, 4, 0);
    return head.toString('latin1') === 'DKIF';
  } finally { await fh.close(); }
};
const videoFileOf = (u: { file: string }) => `${u.file}.video`;
/** Largest video upload (a 30 s 1080x1920 clip is far below this). */
export const VIDEO_UPLOAD_LIMIT = 150 * 1024 * 1024;

/**
 * Deletes upload temp files in `dir` older than `maxAgeMs` (by mtime) that are not in `keep`.
 * Called at server start and on every export start.
 */
export async function sweepUploads(dir: string, maxAgeMs = UPLOAD_MAX_AGE_MS, keep: ReadonlySet<string> = new Set(), now = Date.now()): Promise<string[]> {
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  const removed: string[] = [];
  for (const n of names) {
    if (keep.has(n)) continue;
    const st = await fs.stat(path.join(dir, n)).catch(() => null);
    if (!st || now - st.mtimeMs < maxAgeMs) continue;
    await fs.rm(path.join(dir, n), { force: true, recursive: true });
    removed.push(n);
  }
  return removed;
}

/** Temporary outputs of `finish` in a project's exports/ dir: `.<uploadId>-<name>.wav|.mp3`. */
const LEFTOVER = /^\.([0-9a-f]{32})-.+\.(wav|mp3|mp4|zip)$/;

/**
 * Deletes finish leftovers (a crash mid-conversion) older than `maxAgeMs` in one exports/ dir,
 * except those of uploads still finishing (`busy` ids).
 */
export async function sweepExportLeftovers(exportsDir: string, maxAgeMs = UPLOAD_MAX_AGE_MS, busy: ReadonlySet<string> = new Set(), now = Date.now()): Promise<string[]> {
  const removed: string[] = [];
  for (const n of await fs.readdir(exportsDir).catch(() => [] as string[])) {
    const m = LEFTOVER.exec(n);
    if (!m || busy.has(m[1])) continue;
    const st = await fs.stat(path.join(exportsDir, n)).catch(() => null);
    if (!st?.isFile() || now - st.mtimeMs < maxAgeMs) continue;
    await fs.rm(path.join(exportsDir, n), { force: true });
    removed.push(n);
  }
  return removed;
}

/** sweepExportLeftovers over every project folder in the file store (`<root>/users/<id>/projects/<id>/exports`, server start). */
export async function sweepAllExportLeftovers(filesRoot: string, maxAgeMs = UPLOAD_MAX_AGE_MS): Promise<string[]> {
  const out: string[] = [];
  const dirs = async (d: string) => (await fs.readdir(d, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory()).map((e) => path.join(d, e.name));
  for (const user of await dirs(path.join(filesRoot, 'users'))) {
    for (const project of await dirs(path.join(user, 'projects'))) out.push(...await sweepExportLeftovers(path.join(project, 'exports'), maxAgeMs));
  }
  return out;
}

/** I/O failures become clean JSON errors: 507 when the disk is full, else 500; never an absolute path. */
const ioCode = (e: unknown) => (e as NodeJS.ErrnoException)?.code;
const isDiskFull = (e: unknown) => ioCode(e) === 'ENOSPC' || ioCode(e) === 'EDQUOT';
export function scrubPaths(message: string, roots: string[] = []): string {
  for (const r of roots) message = message.split(r + path.sep).join('').split(r).join('.');
  return message.replace(/(?:[A-Za-z]:)?(?:[\\/][^\s'"`:,;)]+)+/g, (m) => path.basename(m));
}
function ioFailure(c: Context, e: unknown, what: string) {
  if (isDiskFull(e)) return c.json({ error: `${what}: the disk is full` }, 507);
  const code = ioCode(e);
  const msg = typeof code === 'string' && /^E[A-Z]+$/.test(code) ? code : scrubPaths((e as Error)?.message ?? String(e));
  return c.json({ error: `${what}: ${msg}` }, 500);
}

const tooLarge = (c: Context, e: unknown) => (e instanceof PayloadTooLargeError ? c.json({ error: e.message }, 413) : null);

/** Sizes of the files an export named `name` would replace (they are freed when it lands). */
async function existingExportBytes(store: ProjectStore, owner: string, id: string, name: string): Promise<number> {
  let n = 0;
  for (const f of [`${name}.wav`, `${name}.mp3`, `${name}-small.mp3`, `${name}.mp4`]) {
    n += (await fs.stat(await store.exportPath(owner, id, f)).catch(() => null))?.size ?? 0;
  }
  return n;
}

export function registerExportRoutes(app: Hono<AppEnv>, store: ProjectStore, parseJson: <T extends z.ZodTypeAny>(c: Context<AppEnv>, schema: T) => Promise<z.infer<T>>, opts: UploadOptions) {
  const uploads = new Map<string, Upload>();
  // slots: uploads in progress + starts between their check and registration + finishes still converting
  let reserved = 0;
  const reservedBy = new Map<string, number>(); // the same, per person
  const finishing = new Set<string>(); // upload ids being finished
  const finishingOwner = new Map<string, string>(); // upload id being finished -> its owner
  const finishes = new Set<Promise<unknown>>(); // finish requests still converting (graceful shutdown waits)
  const slotsOf = (owner: string) =>
    [...uploads.values()].filter((u) => u.ownerId === owner).length + (reservedBy.get(owner) ?? 0)
    + [...finishingOwner.values()].filter((o) => o === owner).length;
  // project + export name being finished: two finishes of the same name would replace (and, on
  // failure, delete) each other's files, so the second one gets 409
  const finishingNames = new Set<string>();
  const now = opts.now ?? Date.now;
  const maxAgeMs = opts.maxAgeMs ?? UPLOAD_MAX_AGE_MS;
  const statfs = opts.statfs ?? ((d: string) => fs.statfs(d));
  const drop = async (u: Upload) => {
    if (uploads.get(u.id) === u) uploads.delete(u.id);
    await fs.rm(u.file, { force: true });
    await fs.rm(videoFileOf(u), { force: true });
  };
  const lifetimeOf = (u: Upload) => (u.clip ? CLIP_UPLOAD_LIFETIME_MS : UPLOAD_LIFETIME_MS);
  /** Past its lifetime, or idle past maxAgeMs: dropped (a request in flight finishes first). */
  const expired = (u: Upload, t: number) => !u.busy && (t - u.startedAt >= lifetimeOf(u) || t - u.lastActive >= maxAgeMs);
  const expire = async () => {
    const t = now();
    for (const u of [...uploads.values()]) if (expired(u, t)) await drop(u);
  };
  // expired uploads give their slot and temp file back on their own, not only on someone's next start
  const sweeper = setInterval(() => { void expire().catch(() => {}); }, ACTIVE_MS);
  sweeper.unref();
  /** Uploads that hold one of the server's slots now (see ACTIVE_MS). */
  const activeUploads = (t: number) => [...uploads.values()].filter((u) => u.busy || t - u.lastData < ACTIVE_MS).length;
  /** Conversions waiting for a free slot (finish), woken one at a time as conversions end. */
  const waiting: (() => void)[] = [];
  const conversionDone = () => { waiting.shift()?.(); };
  const conversionSlot = async (limit: number): Promise<boolean> => {
    const deadline = Date.now() + FINISH_WAIT_MS;
    while (finishing.size >= limit) {
      const left = deadline - Date.now();
      if (left <= 0) return false;
      let wake!: () => void;
      const woken = new Promise<void>((r) => { wake = r; });
      waiting.push(wake);
      const timer = setTimeout(wake, left);
      await woken;
      clearTimeout(timer);
      const i = waiting.indexOf(wake);
      if (i >= 0) waiting.splice(i, 1);
    }
    return true;
  };
  /** The upload for this project, or an error response. */
  const lookup = (c: Context<AppEnv>): Upload | Response => {
    const uid = c.req.param('uploadId') ?? '';
    if (!UPLOAD_ID.test(uid)) return c.json({ error: 'invalid upload id' }, 400);
    const u = uploads.get(uid);
    if (!u || u.projectId !== c.req.param('id') || u.ownerId !== c.get('user').id) return c.json({ error: 'no such upload (finished, aborted or expired)' }, 404);
    if (u.busy) return c.json({ error: 'another request for this upload is in flight' }, 409);
    if (expired(u, now())) { void drop(u); return c.json({ error: 'no such upload (finished, aborted or expired)' }, 404); }
    return u;
  };

  // start: a fresh upload id and temp file (CACHE_DIR/uploads/<id>); stale uploads are swept first
  app.post('/api/projects/:id/exports/start', async (c) => {
    const id = c.req.param('id');
    const owner = c.get('user').id;
    const body = await parseJson(c, startBody);
    const exportsDir = await store.exportsDir(owner, id);   // 404 for an unknown project
    if (!body.clip && opts.songExport) {
      const refused = await opts.songExport(owner, id);
      if (refused) return c.json(refused, 402);
    }
    const name = body.name ?? defaultExportName(id);
    const t = now();
    await expire();
    try {
      await fs.mkdir(opts.dir, { recursive: true });
      await sweepUploads(opts.dir, maxAgeMs, new Set([...uploads.keys()].flatMap((k) => [k, `${k}.video`])), t);
      await sweepExportLeftovers(exportsDir, maxAgeMs, finishing, t);
    } catch (e) { return ioFailure(c, e, 'could not prepare the upload'); }
    if (opts.isDraining?.()) return c.json({ error: 'Shawarma is restarting. Try the download again in a minute.', code: 'restarting' }, 503);
    if (opts.maxPerUser !== undefined) {
      // an earlier upload of theirs that stopped arriving (tab closed mid-export) gives way to this one
      for (const u of [...uploads.values()]) if (u.ownerId === owner && !u.busy && now() - u.lastActive >= SUPERSEDE_IDLE_MS) await drop(u);
    }
    // the slot is taken synchronously, before any await, so parallel starts cannot all pass the check
    if (opts.maxPerUser !== undefined && slotsOf(owner) >= opts.maxPerUser) {
      return c.json({ error: 'You already have a download running. Wait for it to finish, then try again.', code: 'export_busy' }, 429);
    }
    if (activeUploads(t) + reserved + finishing.size >= (opts.maxConcurrent ?? MAX_CONCURRENT_UPLOADS)) {
      c.header('Retry-After', '60');
      return c.json({ error: 'Shawarma is busy with other downloads right now. Try again in a minute.', code: 'export_busy' }, 429);
    }
    reserved++;
    reservedBy.set(owner, (reservedBy.get(owner) ?? 0) + 1);
    let u: Upload;
    try {
      let free: number;
      try {
        const st = await statfs(opts.dir);
        free = Number(st.bavail) * Number(st.bsize);
      } catch (e) { return ioFailure(c, e, 'could not check free disk space'); }
      const minFree = opts.minFreeBytes ?? MIN_FREE_BYTES;
      if (!(free >= minFree)) return c.json({ error: `not enough free disk space for an export (${(free / 1024 ** 3).toFixed(1)} GB free, ${(minFree / 1024 ** 3).toFixed(0)} GB needed)` }, 507);
      const uploadId = randomBytes(16).toString('hex');
      u = { id: uploadId, ownerId: owner, projectId: id, name, file: path.join(opts.dir, uploadId), peak: new PeakTracker(), size: 0, busy: false, lastActive: t, startedAt: t, lastData: t, videoSize: 0, clip: Boolean(body.clip) };
      try {
        await fs.writeFile(u.file, new Uint8Array(0), { flag: 'wx' });
      } catch (e) { return ioFailure(c, e, 'could not create the upload'); }
    } finally {
      reserved--;
      const left = (reservedBy.get(owner) ?? 1) - 1;
      if (left > 0) reservedBy.set(owner, left); else reservedBy.delete(owner);
    }
    uploads.set(u.id, u);
    return c.json({ uploadId: u.id });
  });

  // append interleaved little-endian float32 at ?offset=<bytes already uploaded>; the peak is tracked
  // while the bytes are written. One request per upload at a time.
  app.put('/api/projects/:id/exports/:uploadId/f32', async (c) => {
    const u = lookup(c);
    if (u instanceof Response) return u;
    const offset = Number(c.req.query('offset') ?? 'NaN');
    if (!Number.isSafeInteger(offset) || offset < 0 || offset % 4 !== 0) return c.json({ error: 'offset must be a non-negative multiple of 4' }, 400);
    if (offset !== u.size) return c.json({ error: `upload is at byte ${u.size}, not ${offset}`, size: u.size }, 409);
    u.busy = true;
    let room: ExportRoom | null = null;
    try {
      // the WAV this upload becomes must fit in the person's storage (the MP3s are checked at finish)
      if (opts.room) {
        room = await opts.room(u.ownerId, await existingExportBytes(store, u.ownerId, u.projectId, u.name));
        if (f32BytesFor(room.bytes) <= offset) throw new PayloadTooLargeError(room.error);
      }
      const quotaLimit = room ? f32BytesFor(room.bytes) - offset : Infinity;
      // a clip's audio is the clip only, never the whole track (song exports are the plan's)
      const clipLimit = u.clip ? CLIP_AUDIO_LIMIT - offset : Infinity;
      const n = await streamToFile(c.req.raw.body, u.file, {
        start: offset, limit: Math.min(EXPORT_CHUNK_LIMIT, EXPORT_BODY_LIMIT - offset, quotaLimit, clipLimit), onData: (b) => u.peak.push(b),
      });
      if (uploads.get(u.id) !== u) { await fs.rm(u.file, { force: true }); return c.json({ error: 'upload was aborted' }, 410); }
      u.size = offset + n;
      if (n >= MIN_ACTIVE_BYTES) u.lastData = now();
      return c.json({ size: u.size });
    } catch (e) {
      // too large, client gone mid-body, or an I/O error: the upload is unusable, drop its temp file
      await drop(u);
      if (room && e instanceof PayloadTooLargeError) {
        return c.json({ error: room.error, code: room.code, ...(room.canUpgrade ? { canUpgrade: true } : {}) }, 413);
      }
      return tooLarge(c, e) ?? ioFailure(c, e, 'upload failed');
    } finally {
      u.busy = false;
      u.lastActive = now();
    }
  });

  // a clip export's video, appended at ?offset=<bytes already uploaded> (encoded in the browser)
  app.put('/api/projects/:id/exports/:uploadId/video', async (c) => {
    const u = lookup(c);
    if (u instanceof Response) return u;
    const offset = Number(c.req.query('offset') ?? 'NaN');
    if (!Number.isSafeInteger(offset) || offset < 0) return c.json({ error: 'offset must be a non-negative whole number' }, 400);
    if (offset !== u.videoSize) return c.json({ error: `video upload is at byte ${u.videoSize}, not ${offset}`, size: u.videoSize }, 409);
    u.busy = true;
    try {
      const n = await streamToFile(c.req.raw.body, videoFileOf(u), { start: offset, limit: Math.min(EXPORT_CHUNK_LIMIT, VIDEO_UPLOAD_LIMIT - offset) });
      if (uploads.get(u.id) !== u) { await fs.rm(videoFileOf(u), { force: true }); return c.json({ error: 'upload was aborted' }, 410); }
      u.videoSize = offset + n;
      if (n >= MIN_ACTIVE_BYTES) u.lastData = now();
      return c.json({ size: u.videoSize });
    } catch (e) {
      await drop(u);
      return tooLarge(c, e) ?? ioFailure(c, e, 'video upload failed');
    } finally {
      u.busy = false;
      u.lastActive = now();
    }
  });

  // abort: always allowed (also while a PUT is running; that PUT then fails with 410)
  app.delete('/api/projects/:id/exports/:uploadId', async (c) => {
    const uid = c.req.param('uploadId');
    if (!UPLOAD_ID.test(uid)) return c.json({ error: 'invalid upload id' }, 400);
    const u = uploads.get(uid);
    if (u && u.projectId === c.req.param('id') && u.ownerId === c.get('user').id) await drop(u);
    return c.json({ ok: true });
  });

  // finish: normalise the float upload to -1 dBFS into a 24-bit WAV (streaming), convert, then move the
  // results into place; the temp file and every partial output are removed whatever happens
  app.post('/api/projects/:id/exports/:uploadId/finish', async (c) => {
    const id = c.req.param('id');
    const { small, sampleRate, channels, video, credit } = await parseJson(c, finishBody);
    const u = lookup(c);
    if (u instanceof Response) return u;
    if (video && u.videoSize === 0) return c.json({ error: 'no video was uploaded for this clip' }, 400);
    if (u.clip && !video) return c.json({ error: 'this upload is for a video: finish it with its video' }, 400);
    if (u.size % (4 * channels) !== 0) return c.json({ error: `upload of ${u.size} bytes is not whole ${channels}-channel float32 frames` }, 400);
    if (u.clip && u.size / (4 * channels * sampleRate) > CLIP_MAX_SEC + 1) {
      return c.json({ error: `A video for TikTok is at most ${CLIP_MAX_SEC} seconds long.`, code: 'clip_too_long' }, 400);
    }
    if (video?.codec === 'ivf' && !(await isIvf(videoFileOf(u)).catch(() => false))) return c.json({ error: 'the video is not an IVF file' }, 400);
    const nameKey = `${u.ownerId}\u0000${id}\u0000${u.name}`;
    if (finishingNames.has(nameKey)) return c.json({ error: `an export named "${u.name}" is being written right now; try again when it is done` }, 409);
    finishingNames.add(nameKey);
    u.busy = true;
    // the server converts at most maxConcurrent exports at once (ffmpeg): wait for a free one
    if (!(await conversionSlot(opts.maxConcurrent ?? MAX_CONCURRENT_UPLOADS))) {
      finishingNames.delete(nameKey);
      u.busy = false;
      u.lastActive = now();
      c.header('Retry-After', '60');
      return c.json({ error: 'Shawarma is busy with other downloads right now. Try again in a minute.', code: 'export_busy' }, 429);
    }
    if (uploads.get(u.id) !== u) { finishingNames.delete(nameKey); return c.json({ error: 'upload was aborted' }, 410); }
    uploads.delete(u.id); // finishing consumes the upload, but keeps its slot until the conversion is done
    finishing.add(u.id);
    finishingOwner.set(u.id, u.ownerId);
    let finished!: () => void;
    const finish = new Promise<void>((r) => { finished = r; });
    finishes.add(finish);
    void finish.then(() => finishes.delete(finish));
    let temps: string[] = [];
    // every path below, a throw included, ends in the finally: temp files removed, slot released
    try {
      // the credit line: the track's name, the maker, "Music: made with shawarma.example"; off only if allowed
      const who = opts.credit ? await opts.credit(u.ownerId, id) : { artist: null, canHide: true };
      const title = (await store.info(u.ownerId, id).catch(() => null))?.name ?? u.name;
      const meta: Credit | null = credit === false && who.canHide ? null : { title, artist: who.artist, comment: CREDIT_LINE };
      const final = { wav: await store.exportPath(u.ownerId, id, `${u.name}.wav`), mp3: await store.exportPath(u.ownerId, id, `${u.name}.mp3`), small: await store.exportPath(u.ownerId, id, `${u.name}-small.mp3`) };
      const tmp = (f: string) => path.join(path.dirname(f), `.${u.id}-${path.basename(f)}`);
      const temp = { wav: tmp(final.wav), mp3: tmp(final.mp3), small: tmp(final.small) };
      temps = [temp.wav, temp.mp3, temp.small];
      // levelled to -14 LUFS, then the limiter keeps the peaks under -1 dBFS (shared/loudness.ts)
      let outPeak = 0;
      try {
        await fs.mkdir(path.dirname(final.wav), { recursive: true });
        const { lufs } = await scanF32Level(u.file, channels, sampleRate);
        outPeak = (await f32ToWav24(u.file, temp.wav, { channels, sampleRate, gain: levelGain(lufs), limit: true, createWriteStream: opts.createWriteStream })).peak;
      } catch (e) {
        return ioFailure(c, e, 'could not write the WAV');
      }
      if (video) {
        // a clip: one MP4 from the video and this audio (no WAV/MP3 of the clip is kept)
        const finalMp4 = await store.exportPath(u.ownerId, id, `${u.name}.mp4`);
        const tempMp4 = tmp(finalMp4);
        temps.push(tempMp4);
        try {
          await ffmpegRun(ffmpegMp4Args(videoFileOf(u), video.codec, video.fps, temp.wav, tempMp4, meta), FFMPEG_BASE_TIMEOUT_MS * 4);
        } catch (e) {
          return c.json({ error: scrubPaths((e as Error).message, [path.dirname(finalMp4), opts.dir]) }, isDiskFull(e) ? 507 : 500);
        }
        if (opts.room) {
          const size = (await fs.stat(tempMp4)).size;
          const room = await opts.room(u.ownerId, await existingExportBytes(store, u.ownerId, id, u.name));
          if (size > room.bytes) return c.json({ error: room.error, code: room.code, ...(room.canUpgrade ? { canUpgrade: true } : {}) }, 413);
        }
        try { await (opts.rename ?? fs.rename)(tempMp4, finalMp4); } catch (e) { return ioFailure(c, e, 'could not move the video into place'); }
        await store.listExports(u.ownerId, id).catch(() => {});
        return c.json({ mp4: path.basename(finalMp4), peakDb: outPeak > 0 ? 20 * Math.log10(outPeak) : -120 });
      }
      // the plan may have changed while the upload arrived: what it gives is asked now, not at the start
      const files = opts.songFiles ? await opts.songFiles(u.ownerId, id) : null;
      let extra: Awaited<ReturnType<typeof convert>>;
      try {
        extra = await convert(temp.wav, temp.mp3, temp.small, Boolean(small), meta);
        if (meta) await appendWavInfo(temp.wav, meta);
      } catch (e) {
        return c.json({ error: scrubPaths((e as Error).message, [path.dirname(final.wav), opts.dir]) }, isDiskFull(e) ? 507 : 500);
      }
      // the real sizes must fit in the person's storage (files of the same name are replaced)
      if (opts.room) {
        const sizes = await Promise.all([...(files?.wav === false ? [] : [temp.wav]), temp.mp3, ...(extra.small ? [temp.small] : [])].map(async (f) => (await fs.stat(f)).size));
        const room = await opts.room(u.ownerId, await existingExportBytes(store, u.ownerId, id, u.name));
        if (sizes.reduce((a, b) => a + b, 0) > room.bytes) {
          return c.json({ error: room.error, code: room.code, ...(room.canUpgrade ? { canUpgrade: true } : {}) }, 413);
        }
      }
      // move the results into place; on failure only what this finish moved is removed (an older export
      // it did not replace stays), and the rest of its temporaries go in the finally below
      const rename = opts.rename ?? fs.rename;
      const moved: string[] = [];
      const taken = files ? await files.take() : null;
      if (taken && !taken.ok) return c.json(taken.refusal, 402);
      try {
        for (const [from, to] of [...(files?.wav === false ? [] : [[temp.wav, final.wav]]), [temp.mp3, final.mp3], ...(extra.small ? [[temp.small, final.small]] : [])]) {
          await rename(from, to);
          moved.push(to);
        }
      } catch (e) {
        await Promise.all(moved.map((f) => fs.rm(f, { force: true })));
        await taken?.undo();
        return ioFailure(c, e, 'could not move the export into place');
      }
      // no small copy this time: a small copy left from an earlier export of this name would not match
      if (!extra.small) await fs.rm(final.small, { force: true }).catch(() => {});
      const peakDb = outPeak > 0 ? 20 * Math.log10(outPeak) : -120;
      await store.listExports(u.ownerId, id).catch(() => {});   // the exports table follows the new files
      // file names only (never the server's own paths); GET /api/projects/:id/export-files/<name> serves each
      return c.json({ ...(files?.wav === false ? {} : { wav: path.basename(final.wav) }), ...(taken?.mp3 ? { freeMp3: taken.mp3 } : {}), mp3: path.basename(final.mp3), ...(extra.small ? { small: { path: path.basename(final.small), ...extra.small } } : {}), peakDb });
    } finally {
      await Promise.all([u.file, videoFileOf(u), ...temps].map((f) => fs.rm(f, { force: true })));
      finishing.delete(u.id);
      finishingOwner.delete(u.id);
      finishingNames.delete(nameKey);
      finished();
      conversionDone();
    }
  });

  return {
    /**
     * Graceful shutdown: drops uploads still arriving (their temp files) and waits up to `timeoutMs`
     * for exports being converted. Returns how many conversions were running.
     */
    async drain(timeoutMs: number): Promise<number> {
      clearInterval(sweeper);
      for (const u of [...uploads.values()]) if (!u.busy) await drop(u);
      const n = finishes.size;
      if (n) await Promise.race([Promise.allSettled([...finishes]), new Promise<void>((r) => setTimeout(r, Math.max(0, timeoutMs)).unref())]);
      return n;
    },
  };
}
