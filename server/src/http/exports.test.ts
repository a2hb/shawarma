import { LoudnessMeter } from '@shawarma/shared';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { SMALL_TARGET_BYTES, smallMp3Plan, wavDurationSec } from './exports';
import { tempDir } from '../testing/tmp';

test('small copy keeps 320k while it fits, then steps down through standard bitrates', () => {
  expect(smallMp3Plan(8)).toMatchObject({ kbps: 320, channels: 2, fits: true });
  expect(smallMp3Plan(480)).toMatchObject({ kbps: 320, fits: true });            // 8 min: 19.2 MB
  expect(smallMp3Plan(17 * 60)).toMatchObject({ kbps: 128, channels: 2, fits: true }); // 17 min: 16.3 MB
  expect(smallMp3Plan(30 * 60)).toMatchObject({ kbps: 80, channels: 2, fits: true });
  for (const d of [8, 60, 300, 600, 1000, 1500, 2400]) {
    const p = smallMp3Plan(d);
    expect(p.estimatedBytes, `${d}s`).toBeLessThan(SMALL_TARGET_BYTES);
    expect(p.kbps).toBeGreaterThanOrEqual(64);
  }
});

test('never below 64k: past ~40 min the copy goes mono 64k and reports that it does not fit', () => {
  const p = smallMp3Plan(60 * 60);
  expect(p).toMatchObject({ kbps: 64, channels: 1, fits: false });
  expect(p.estimatedBytes).toBeGreaterThan(SMALL_TARGET_BYTES);
});

test('wavDurationSec reads the data chunk against the byte rate', async () => {
  const dir = await tempDir('wav-');
  const f = path.join(dir, 'a.wav');
  const frames = 48000 * 2;
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + frames * 6, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22);
  h.writeUInt32LE(48000, 24); h.writeUInt32LE(48000 * 6, 28); h.writeUInt16LE(6, 32); h.writeUInt16LE(24, 34);
  h.write('data', 36); h.writeUInt32LE(frames * 6, 40);
  await fs.writeFile(f, Buffer.concat([h, Buffer.alloc(frames * 6)]));
  expect(await wavDurationSec(f)).toBeCloseTo(2, 6);
});

test('f32ToWav24 normalises to -1 dBFS from the tracked peak, writes 24-bit PCM of the exact length', async () => {
  const { PeakTracker, f32ToWav24, normaliseGain, scanF32Peak } = await import('./exports');
  const dir = await tempDir('f32-');
  const src = path.join(dir, 'a.f32'), dst = path.join(dir, 'a.wav');
  const frames = 3 * (1 << 18) + 7;                       // spans several read blocks, odd tail
  const f = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i++) { f[2 * i] = Math.sin(i / 50) * 2.5; f[2 * i + 1] = -Math.cos(i / 70) * 0.3; }
  f[12345] = -3.2;                                         // negative peak
  await fs.writeFile(src, Buffer.from(f.buffer));
  // peak tracked over arbitrary byte pieces equals a scan of the file
  const t = new PeakTracker();
  const bytes = Buffer.from(f.buffer);
  for (let i = 0; i < bytes.length; i += 1001) t.push(bytes.subarray(i, i + 1001));
  expect(t.peak).toBeCloseTo(3.2, 5);
  expect(await scanF32Peak(src)).toBe(t.peak);
  const { frames: written } = await f32ToWav24(src, dst, { channels: 2, sampleRate: 48000, gain: normaliseGain(t.peak, -1) });
  expect(written).toBe(frames);
  const out = await fs.readFile(dst);
  expect(out.toString('ascii', 0, 4)).toBe('RIFF');
  expect(out.readUInt16LE(22)).toBe(2);
  expect(out.readUInt32LE(24)).toBe(48000);
  expect(out.readUInt16LE(34)).toBe(24);
  expect(out.readUInt32LE(40)).toBe(frames * 2 * 3);
  expect(out.length).toBe(44 + frames * 2 * 3);
  let max = 0;
  for (let o = 44; o < out.length; o += 3) max = Math.max(max, Math.abs(out.readIntLE(o, 3)));
  const peakDb = 20 * Math.log10(max / 0x800000);
  expect(Math.abs(peakDb - -1)).toBeLessThan(0.05);
  // a sample lands where the gain says
  const k = normaliseGain(t.peak, -1);
  expect(out.readIntLE(44 + 2 * 3, 3) / 0x7fffff).toBeCloseTo(f[2] * k, 5);
});

test('silence is written as zeros (gain 1), not NaN', async () => {
  const { f32ToWav24, normaliseGain } = await import('./exports');
  const dir = await tempDir('f32-');
  const src = path.join(dir, 'a.f32'), dst = path.join(dir, 'a.wav');
  await fs.writeFile(src, Buffer.alloc(8 * 100));
  await f32ToWav24(src, dst, { channels: 2, sampleRate: 44100, gain: normaliseGain(0, -1) });
  const out = await fs.readFile(dst);
  expect(out.subarray(44).every((b) => b === 0)).toBe(true);
  expect(out.readUInt32LE(40)).toBe(600);
});

test('PeakTracker ignores NaN and ±Infinity; the WAV gets 0 for them', async () => {
  const { PeakTracker, f32ToWav24 } = await import('./exports');
  const f = new Float32Array([0.5, Infinity, -0.25, -Infinity, NaN, -0.75]);
  const t = new PeakTracker();
  t.push(Buffer.from(f.buffer));
  expect(t.peak).toBe(0.75);
  const dir = await tempDir('f32-');
  const src = path.join(dir, 'a.f32'), dst = path.join(dir, 'a.wav');
  await fs.writeFile(src, Buffer.from(f.buffer));
  await f32ToWav24(src, dst, { channels: 2, sampleRate: 48000, gain: 1 });
  const out = await fs.readFile(dst);
  const s = (i: number) => out.readIntLE(44 + i * 3, 3);
  expect([1, 3, 4].map(s)).toEqual([0, 0, 0]);
  expect(s(0)).toBe(Math.round(0.5 * 0x7fffff));
  expect(s(5)).toBe(Math.round(-0.75 * 0x800000));
});

test('f32ToWav24: a failing output stream rejects (no unhandled error) and removes the partial file', async () => {
  const { Writable } = await import('node:stream');
  const { f32ToWav24 } = await import('./exports');
  const dir = await tempDir('f32-');
  const src = path.join(dir, 'a.f32'), dst = path.join(dir, 'a.wav');
  await fs.writeFile(src, Buffer.alloc(8 * 300_000));        // several read blocks
  let writes = 0;
  const failing = () => new Writable({
    write(_c, _e, cb) {
      // the header and one block land, then the disk is full
      if (++writes < 3) { void fs.appendFile(dst, 'x').then(() => cb()); return; }
      cb(Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }));
    },
  });
  await expect(f32ToWav24(src, dst, { channels: 2, sampleRate: 48000, gain: 1, createWriteStream: failing })).rejects.toMatchObject({ code: 'ENOSPC' });
  await expect(fs.stat(dst)).rejects.toMatchObject({ code: 'ENOENT' });
  // an unwritable directory: the open error is caught the same way (root, as in CI, may write anywhere)
  if (process.getuid?.() !== 0) {
    const ro = path.join(dir, 'ro');
    await fs.mkdir(ro, { mode: 0o500 });
    await expect(f32ToWav24(src, path.join(ro, 'b.wav'), { channels: 2, sampleRate: 48000, gain: 1 })).rejects.toMatchObject({ code: 'EACCES' });
  }
  // a vanished source
  await expect(f32ToWav24(path.join(dir, 'gone.f32'), dst, { channels: 2, sampleRate: 48000, gain: 1 })).rejects.toMatchObject({ code: 'ENOENT' });
});

test('an empty upload still makes a valid (empty) WAV', async () => {
  const { f32ToWav24 } = await import('./exports');
  const dir = await tempDir('f32-');
  const src = path.join(dir, 'a.f32'), dst = path.join(dir, 'a.wav');
  await fs.writeFile(src, Buffer.alloc(0));
  await f32ToWav24(src, dst, { channels: 2, sampleRate: 48000, gain: 1 });
  const out = await fs.readFile(dst);
  expect(out.length).toBe(44);
  expect(out.readUInt32LE(40)).toBe(0);
});

test('scrubPaths keeps file names, drops directories', async () => {
  const { scrubPaths } = await import('./exports');
  expect(scrubPaths("ffmpeg exited 1: /Users/me/Songs/x/.abc-song.wav: Invalid data")).toBe('ffmpeg exited 1: .abc-song.wav: Invalid data');
  expect(scrubPaths("EACCES: permission denied, open '/tmp/a b/c.wav'")).not.toContain('/tmp');
  expect(scrubPaths("ffmpeg exited 1: /x/shawarma repl/p/exports/.id-song.wav: bad", ['/x/shawarma repl/p/exports'])).toBe('ffmpeg exited 1: .id-song.wav: bad');
});

test('sweepUploads removes only old, untracked files', async () => {
  const { sweepUploads } = await import('./exports');
  const dir = await tempDir('up-');
  for (const n of ['old', 'kept', 'new']) await fs.writeFile(path.join(dir, n), 'x');
  const past = new Date(Date.now() - 2 * 3600_000);
  await fs.utimes(path.join(dir, 'old'), past, past);
  await fs.utimes(path.join(dir, 'kept'), past, past);
  expect(await sweepUploads(dir, 3600_000, new Set(['kept']))).toEqual(['old']);
  expect((await fs.readdir(dir)).sort()).toEqual(['kept', 'new']);
  expect(await sweepUploads(path.join(dir, 'missing'))).toEqual([]);
});

test('convertPcm: a levelled 24-bit WAV (-14 LUFS) and a 320k MP3 from raw float32, the same conversion as an export', async () => {
  const { convertPcm } = await import('./exports');
  const dir = await tempDir('convert-pcm-');
  try {
    // one second of a 440 Hz tone at half scale, stereo, 48 kHz
    const sr = 48000;
    const f = new Float32Array(sr * 2);
    for (let i = 0; i < sr; i++) f[2 * i] = f[2 * i + 1] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / sr);
    const src = path.join(dir, 'in.f32');
    await fs.writeFile(src, Buffer.from(f.buffer));
    const r = await convertPcm(src, { channels: 2, sampleRate: sr, peak: 0.5, wav: path.join(dir, 'out.wav'), mp3: path.join(dir, 'out.mp3') });
    expect(r.frames).toBe(sr);
    // a half-scale tone measures about -6 LUFS: turned down to -14, its peak (-6 dBFS) lands near -14 dBFS
    expect(r.peakDb).toBeCloseTo(-6.02 + (-14 - r.lufs), 1);
    expect(levelOfWav(await fs.readFile(path.join(dir, 'out.wav')), sr).lufs).toBeCloseTo(-14, 0);
    const wav = await fs.readFile(path.join(dir, 'out.wav'));
    expect(wav.readUInt16LE(34)).toBe(24);
    expect(wav.length).toBe(44 + sr * 2 * 3);
    const mp3 = await fs.readFile(path.join(dir, 'out.mp3'));
    expect(mp3.length).toBeGreaterThan(30_000);   // ~40 KB for a second at 320k
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('convertPcm removes its outputs when the conversion fails', async () => {
  const { convertPcm } = await import('./exports');
  const dir = await tempDir('convert-pcm-');
  try {
    await expect(convertPcm(path.join(dir, 'missing.f32'), { channels: 2, sampleRate: 48000, peak: 1, wav: path.join(dir, 'o.wav'), mp3: path.join(dir, 'o.mp3') })).rejects.toThrow();
    expect(await fs.readdir(dir)).toEqual([]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

/** A 24-bit stereo WAV's loudness (shared/loudness.ts) and peak. */
function levelOfWav(wav: Buffer, sr: number) {
  const n = (wav.length - 44) / 6;
  const l = new Float32Array(n), r = new Float32Array(n);
  const read = (o: number) => { const x = wav[o] | (wav[o + 1] << 8) | (wav[o + 2] << 16); return (x & 0x800000 ? x - 0x1000000 : x) / 0x800000; };
  for (let i = 0; i < n; i++) { l[i] = read(44 + i * 6); r[i] = read(47 + i * 6); }
  const m = new LoudnessMeter(sr);
  m.push([l, r]);
  return { lufs: m.integrated(), peakDb: m.peakDb() };
}

// A download is now levelled to -14 LUFS and limited under -1 dBFS.
test('a loud track (about -6 LUFS, peaks at +5 dBFS) downloads at -14 LUFS, under -1 dBFS, with under 0.5% of samples limited', async () => {
  const { convertPcm, f32ToWav24, levelGain, scanF32Level } = await import('./exports');
  const dir = await tempDir('convert-loud-');
  try {
    const sr = 48000, sec = 8;
    const f = new Float32Array(sr * sec * 2);
    for (let i = 0; i < sr * sec; i++) {
      const t = (i % (sr / 2)) / sr;   // a hit every half second over a held tone
      const x = 1.75 * Math.exp(-t / 0.04) * Math.sin(2 * Math.PI * 80 * t) + 0.45 * Math.sin((2 * Math.PI * 220 * i) / sr);
      f[2 * i] = f[2 * i + 1] = x;
    }
    const src = path.join(dir, 'in.f32');
    await fs.writeFile(src, Buffer.from(f.buffer));
    const before = await scanF32Level(src, 2, sr);
    expect(before.lufs).toBeGreaterThan(-8);
    expect(20 * Math.log10(before.peak)).toBeGreaterThan(4);
    const r = await convertPcm(src, { channels: 2, sampleRate: sr, peak: before.peak, wav: path.join(dir, 'out.wav') });
    const after = levelOfWav(await fs.readFile(path.join(dir, 'out.wav')), sr);
    expect(Math.abs(after.lufs - -14)).toBeLessThanOrEqual(1);
    expect(after.peakDb).toBeLessThanOrEqual(-1 + 0.01);
    expect(r.peakDb).toBeLessThanOrEqual(-1 + 0.01);
    const { bent } = await f32ToWav24(src, path.join(dir, 'again.wav'), { channels: 2, sampleRate: sr, gain: levelGain(before.lufs), limit: true });
    expect(bent / (sr * sec)).toBeLessThan(0.005);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
