// What a file made to an exact length sounds like at its end, in numbers (no ears: nobody listened).
//  - length: how far the file is from the seconds asked for.
//  - cut: the level of the last 50 ms against the loud part of the track. A track cut at a bar line is still loud there.
//  - click: the size of the very last sample (a file that stops above zero clicks).
//  - landing: a new hit where the end starts, against the track's own level just before it.
//  - ring: how much the level falls from the landing to the last tenth of the ring. A held end falls all the way.
//  - fade: the level when the end starts, against the loud part. A plain fade is already quiet there.
import fs from 'node:fs';

export interface Wav { rate: number; channels: Float32Array[] }
/** A float32 stereo WAV as render.mjs writes it. */
export function readWav(file: string): Wav {
  const b = fs.readFileSync(file);
  const rate = b.readUInt32LE(24);
  const data = new Float32Array(b.buffer.slice(b.byteOffset + 44, b.byteOffset + b.length));
  const n = data.length >> 1;
  const l = new Float32Array(n), r = new Float32Array(n);
  for (let i = 0; i < n; i++) { l[i] = data[2 * i]; r[i] = data[2 * i + 1]; }
  return { rate, channels: [l, r] };
}
export function writeWav16(file: string, w: Wav): void {
  const n = w.channels[0].length, b = Buffer.alloc(44 + n * 4);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(w.rate, 24); b.writeUInt32LE(w.rate * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) for (let c = 0; c < 2; c++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, w.channels[c][i])) * 32767), 44 + i * 4 + c * 2);
  fs.writeFileSync(file, b);
}

const db = (x: number) => 20 * Math.log10(Math.max(1e-6, x));
export function rms(w: Wav, from: number, to: number): number {
  const a = Math.max(0, Math.round(from * w.rate)), b = Math.min(w.channels[0].length, Math.round(to * w.rate));
  let s = 0;
  for (const c of w.channels) for (let i = a; i < b; i++) s += c[i] * c[i];
  return Math.sqrt(s / Math.max(1, (b - a) * w.channels.length));
}
/** The loud part: the 80th percentile of 200 ms windows. */
export function loudPart(w: Wav): number {
  const len = w.channels[0].length / w.rate, all: number[] = [];
  for (let t = 0; t + 0.2 <= len; t += 0.2) all.push(rms(w, t, t + 0.2));
  return all.sort((a, b) => a - b)[Math.floor(all.length * 0.8)] ?? 0;
}

export interface EndMeasure { seconds: number; lengthOff: number; cutDb: number; clickDb: number; startDb: number; riseDb: number; fallDb: number }
/** `ring`: how long the end is, in seconds (0: the track has none; its last 2 s are measured). */
export function measureEnd(w: Wav, asked: number, ring: number): EndMeasure {
  const len = w.channels[0].length / w.rate, loud = loudPart(w);
  const at = len - (ring || Math.min(2, len / 3));
  const span = len - at;
  const land = Math.max(rms(w, at, at + 0.15), rms(w, at + 0.05, at + 0.25));
  const n = w.channels[0].length;
  const last = Math.max(...w.channels.map((c) => Math.abs(c[n - 1])));
  return {
    seconds: len, lengthOff: Math.abs(len - asked),
    cutDb: db(rms(w, len - 0.05, len)) - db(loud), clickDb: db(last),
    startDb: db(land) - db(loud), riseDb: db(land) - db(rms(w, at - 0.1, at)), fallDb: db(land) - db(rms(w, len - span * 0.1, len)),
  };
}
/** The bar a file must clear, each with its reason. */
export function endFaults(m: EndMeasure): string[] {
  const out: string[] = [];
  if (m.lengthOff > 0.1) out.push(`length off by ${m.lengthOff.toFixed(2)} s`);
  if (m.cutDb > -35) out.push(`still at ${m.cutDb.toFixed(0)} dB when it stops (cut)`);
  if (m.clickDb > -50) out.push(`last sample at ${m.clickDb.toFixed(0)} dB (click)`);
  if (m.startDb < -14) out.push(`the end starts at ${m.startDb.toFixed(0)} dB (a fade, not a landing)`);
  if (m.fallDb < 25) out.push(`falls only ${m.fallDb.toFixed(0)} dB (does not ring out)`);
  return out;
}
