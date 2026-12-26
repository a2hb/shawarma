// Files that repeat with no gap, for the game files (gamePack.ts). All audio here is interleaved stereo float32 at
// SAMPLE_RATE in memory: a loop is a minute at most (23 MB).
//   WAV  16-bit, with a `smpl` chunk that says where the loop starts and ends (Godot, Unity, GameMaker, FMOD, Wwise)
//   OGG  Vorbis, with LOOPSTART and LOOPLENGTH tags in samples (RPG Maker and others)
//   MP3  for the web player; an MP3 has no clean edges, so the loop's own sound is padded on around it (`padded`)
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnFfmpeg } from './ffmpeg';
import { SAMPLE_RATE } from './partsPack';

export interface Loop { start: number; length: number }

export async function readPcm(file: string): Promise<Float32Array> {
  const b = await fs.readFile(file);
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length - (b.length % 8)));
}

/** A 16-bit stereo WAV; `loop` in samples: the smpl chunk's end is the last sample that plays, as the format says. */
export function wav16(pcm: Float32Array, gain: number, loop?: Loop): Buffer {
  const data = pcm.length * 2;
  const out = Buffer.alloc(44 + data + (loop ? 68 : 0));
  out.write('RIFF', 0); out.writeUInt32LE(out.length - 8, 4); out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(2, 22);
  out.writeUInt32LE(SAMPLE_RATE, 24); out.writeUInt32LE(SAMPLE_RATE * 4, 28); out.writeUInt16LE(4, 32); out.writeUInt16LE(16, 34);
  out.write('data', 36); out.writeUInt32LE(data, 40);
  for (let i = 0; i < pcm.length; i++) out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm[i] * gain * 32767))), 44 + i * 2);
  if (loop) {
    let o = 44 + data;
    out.write('smpl', o); out.writeUInt32LE(60, o + 4);
    o += 8;
    out.writeUInt32LE(Math.round(1e9 / SAMPLE_RATE), o + 8);   // nanoseconds a sample
    out.writeUInt32LE(60, o + 12);                              // the key it plays at its own speed: middle C
    out.writeUInt32LE(1, o + 28);                               // one loop, forward, for ever
    out.writeUInt32LE(loop.start, o + 44); out.writeUInt32LE(loop.start + loop.length - 1, o + 48);
  }
  return out;
}

export function ffmpeg(args: string[], timeoutMs = 120_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawnFfmpeg(args);
    let out = ''; let err = '';
    p.stdout?.on('data', (d) => { out += d; });
    p.stderr?.on('data', (d) => { err = (err + d).slice(-2000); });
    const timer = setTimeout(() => { p.kill('SIGKILL'); reject(new Error('ffmpeg timed out')); }, timeoutMs);
    p.on('error', (e) => { clearTimeout(timer); reject(new Error(`ffmpeg failed: ${e.message}`)); });
    p.on('close', (c) => { clearTimeout(timer); if (c === 0) resolve(out); else reject(new Error(`ffmpeg exited ${c}: ${err.trim().slice(-500)}`)); });
  });
}

let vorbis: Promise<string[]> | null = null;
/** libvorbis where ffmpeg has it (the server's); else ffmpeg's own Vorbis encoder (a developer's Mac). */
const vorbisArgs = () => (vorbis ??= ffmpeg(['-hide_banner', '-encoders']).then((o) => (/\blibvorbis\b/.test(o) ? ['-c:a', 'libvorbis', '-q:a', '6'] : ['-c:a', 'vorbis', '-strict', '-2', '-b:a', '192k'])));

const tag = (v: string) => v.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 200);

export async function toOgg(wav: string, ogg: string, title: string, loop?: Loop): Promise<void> {
  await ffmpeg(['-y', '-loglevel', 'error', '-i', wav, ...await vorbisArgs(), '-map_metadata', '-1', '-fflags', '+bitexact', '-metadata', `title=${tag(title)}`,
    ...(loop ? ['-metadata', `LOOPSTART=${loop.start}`, '-metadata', `LOOPLENGTH=${loop.length}`] : []), ogg]);
}
export const toMp3 = (wav: string, mp3: string, title: string, kbps = 160) =>
  ffmpeg(['-y', '-loglevel', 'error', '-i', wav, '-c:a', 'libmp3lame', '-b:a', `${kbps}k`, '-map_metadata', '-1', '-metadata', `title=${tag(title)}`, '-id3v2_version', '3', mp3]);

/** The loop with `pad` samples of itself in front and after, so any `frames` in a row inside it repeat with no gap. */
export function padded(pcm: Float32Array, pad: number): Float32Array {
  const n = pcm.length / 2;
  const out = new Float32Array((n + 2 * pad) * 2);
  for (let i = -pad; i < n + pad; i++) {
    const from = ((i % n) + n) % n;
    out[(i + pad) * 2] = pcm[from * 2]; out[(i + pad) * 2 + 1] = pcm[from * 2 + 1];
  }
  return out;
}

/** Exactly `frames` long: cut, or filled with silence. */
export function sizedTo(pcm: Float32Array, frames: number): Float32Array {
  if (pcm.length === frames * 2) return pcm;
  const out = new Float32Array(frames * 2);
  out.set(pcm.subarray(0, frames * 2));
  return out;
}

/** `intro` with its last `ms` blended into the loop's own last `ms`: the step from intro to loop is then the loop's own seam. */
export function leadInto(intro: Float32Array, loop: Float32Array, ms = 15): Float32Array {
  const out = intro.slice();
  const n = Math.min(Math.round((SAMPLE_RATE * ms) / 1000), intro.length / 2, loop.length / 2);
  for (let i = 0; i < n; i++) {
    const g = (i + 1) / n;
    for (let c = 0; c < 2; c++) {
      const o = out.length - (n - i) * 2 + c;
      out[o] = out[o] * (1 - g) + loop[loop.length - (n - i) * 2 + c] * g;
    }
  }
  return out;
}

export function fadeEdges(pcm: Float32Array, inMs: number, outMs: number): Float32Array {
  const n = pcm.length / 2;
  const a = Math.min(n, Math.round((SAMPLE_RATE * inMs) / 1000)); const b = Math.min(n, Math.round((SAMPLE_RATE * outMs) / 1000));
  for (let i = 0; i < a; i++) { pcm[2 * i] *= i / a; pcm[2 * i + 1] *= i / a; }
  for (let i = 0; i < b; i++) { pcm[2 * (n - 1 - i)] *= i / b; pcm[2 * (n - 1 - i) + 1] *= i / b; }
  return pcm;
}

export function joined(...list: Float32Array[]): Float32Array {
  const out = new Float32Array(list.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of list) { out.set(p, at); at += p.length; }
  return out;
}

export const addUp = (...list: Float32Array[]): Float32Array => {
  const out = list[0].slice();
  for (const p of list.slice(1)) for (let i = 0; i < out.length; i++) out[i] += p[i];
  return out;
};
export const peakOf = (pcm: Float32Array) => { let p = 0; for (let i = 0; i < pcm.length; i++) { const a = Math.abs(pcm[i]); if (a > p) p = a; } return p; };

/** The step from a loop's last sample to its first, beside the steps inside it. `ratio` 1 or less: no bigger than the loop's loudest thousandth. */
export function seamOf(pcm: Float32Array): { seam: number; inside: number; ratio: number } {
  const n = pcm.length / 2;
  const steps = new Float32Array(n - 1);
  for (let i = 1; i < n; i++) steps[i - 1] = Math.max(Math.abs(pcm[2 * i] - pcm[2 * i - 2]), Math.abs(pcm[2 * i + 1] - pcm[2 * i - 1]));
  const seam = Math.max(Math.abs(pcm[0] - pcm[2 * n - 2]), Math.abs(pcm[1] - pcm[2 * n - 1]));
  const inside = steps.sort()[Math.floor((n - 1) * 0.999)];
  return { seam, inside, ratio: seam / Math.max(inside, 1e-9) };
}

export const wavFile = (dir: string, name: string) => path.join(dir, `${name}.wav`);
