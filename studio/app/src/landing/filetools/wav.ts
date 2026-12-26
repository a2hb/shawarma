// WAV in and out for the file tools, in the browser: reading keeps every sample as it is in the file (the browser's own
// decoder may resample), writing makes a 16-bit file with loop points where a game engine looks for them (the `smpl` chunk).
// Also the sample rate a file says it has, so that decoding it changes nothing, and the shape for the drawn wave.
import type { Audio } from './loop';

export interface LoopPoints { /** First sample of the loop. */ start: number; /** The one after its last. */ end: number }

const text = (b: Uint8Array, at: number, s: string) => at + s.length <= b.length && [...s].every((c, i) => b[at + i] === c.charCodeAt(0));

export function readWav(b: Uint8Array): (Audio & { loop?: LoopPoints }) | null {
  if (!text(b, 0, 'RIFF') || !text(b, 8, 'WAVE')) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let fmt: { kind: number; n: number; rate: number; bits: number } | null = null;
  let ch: Float32Array[] | null = null;
  let loop: LoopPoints | undefined;
  for (let at = 12; at + 8 <= b.length;) {
    const size = v.getUint32(at + 4, true);
    const from = at + 8;
    if (text(b, at, 'fmt ') && from + 16 <= b.length) {
      const kind = v.getUint16(from, true);
      // the extensible kind names the real one in its first two GUID bytes
      fmt = { kind: kind === 0xfffe && from + 26 <= b.length ? v.getUint16(from + 24, true) : kind, n: v.getUint16(from + 2, true), rate: v.getUint32(from + 4, true), bits: v.getUint16(from + 14, true) };
    } else if (text(b, at, 'data') && fmt) {
      const bytes = fmt.bits / 8;
      if (!fmt.n || !fmt.rate || !((fmt.kind === 1 && [2, 3, 4].includes(bytes)) || (fmt.kind === 3 && bytes === 4))) return null;
      const f = fmt;
      const frames = Math.floor(Math.min(size, b.length - from) / (bytes * f.n));
      const read = f.kind === 3 ? (o: number) => v.getFloat32(o, true)
        : bytes === 2 ? (o: number) => v.getInt16(o, true) / 32768
          : bytes === 3 ? (o: number) => ((v.getUint8(o) | (v.getUint8(o + 1) << 8) | (v.getInt8(o + 2) << 16)) / 8388608)
            : (o: number) => v.getInt32(o, true) / 2147483648;
      ch = Array.from({ length: f.n }, (_, c) => { const x = new Float32Array(frames); for (let i = 0; i < frames; i++) x[i] = read(from + (i * f.n + c) * bytes); return x; });
    } else if (text(b, at, 'smpl') && from + 52 <= b.length && v.getUint32(from + 28, true) > 0) {
      loop = { start: v.getUint32(from + 44, true), end: v.getUint32(from + 48, true) + 1 };
    }
    at = from + size + (size % 2);
  }
  return fmt && ch ? { rate: fmt.rate, ch, ...(loop ? { loop } : {}) } : null;
}

/** The sample rate in the file's own header (WAV, MP3, OGG Vorbis or Opus, FLAC); null when it does not say. */
export function readRate(b: Uint8Array): number | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (text(b, 0, 'RIFF')) { for (let at = 12; at + 16 <= b.length; at += 8 + v.getUint32(at + 4, true)) if (text(b, at, 'fmt ')) return v.getUint32(at + 12, true) || null; return null; }
  if (text(b, 0, 'fLaC') && b.length > 21) return ((b[18] << 12) | (b[19] << 4) | (b[20] >> 4)) || null;
  if (text(b, 0, 'OggS')) {
    const at = 27 + b[26];
    if (text(b, at + 1, 'vorbis') && at + 16 <= b.length) return v.getUint32(at + 12, true) || null;
    return text(b, at, 'OpusHead') ? 48000 : null;
  }
  let at = 0;
  if (text(b, 0, 'ID3') && b.length > 10) at = 10 + ((b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9]);
  for (const stop = Math.min(b.length - 4, at + 8192); at < stop || (at === 0 && b.length === 4); at++) {
    if (b[at] !== 0xff || (b[at + 1] & 0xe0) !== 0xe0) { if (b.length === 4) break; continue; }
    const version = (b[at + 1] >> 3) & 3; const layer = (b[at + 1] >> 1) & 3; const rate = (b[at + 2] >> 2) & 3;
    if (version === 1 || layer !== 1 || rate === 3 || b[at + 2] >> 4 === 15) { if (b.length === 4) break; continue; }
    return [44100, 48000, 32000][rate] / (version === 3 ? 1 : version === 2 ? 2 : 4);
  }
  return null;
}

/** The first 44 bytes. `extra`: bytes that follow the sound (the loop points). */
export function wavHeader(frames: number, channels: number, rate: number, extra = 0): Uint8Array {
  const data = frames * channels * 2;
  const b = new Uint8Array(44); const v = new DataView(b.buffer);
  const put = (at: number, s: string) => { for (let i = 0; i < s.length; i++) b[at + i] = s.charCodeAt(i); };
  put(0, 'RIFF'); v.setUint32(4, 36 + data + extra, true); put(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, channels, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * channels * 2, true); v.setUint16(32, channels * 2, true); v.setUint16(34, 16, true);
  put(36, 'data'); v.setUint32(40, data, true);
  return b;
}

/** Samples as 16-bit, channels side by side. */
export function pcm16(ch: readonly Float32Array[]): Uint8Array {
  const n = ch[0].length;
  const out = new Int16Array(n * ch.length);
  for (let c = 0; c < ch.length; c++) { const x = ch[c]; for (let i = 0; i < n; i++) out[i * ch.length + c] = Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767))); }
  return new Uint8Array(out.buffer);
}

/** The `smpl` chunk: one loop, forward, for ever. Its end is the last sample that plays, as the format says. */
function loopChunk(rate: number, loop: LoopPoints): Uint8Array {
  const b = new Uint8Array(68); const v = new DataView(b.buffer);
  b.set([115, 109, 112, 108]); v.setUint32(4, 60, true);
  v.setUint32(16, Math.round(1e9 / rate), true); v.setUint32(20, 60, true); v.setUint32(36, 1, true);
  v.setUint32(52, loop.start, true); v.setUint32(56, loop.end - 1, true);
  return b;
}

/** A whole 16-bit WAV file, in parts for a Blob. */
export function wavParts(ch: readonly Float32Array[], rate: number, loop?: LoopPoints): Uint8Array[] {
  const tail = loop ? [loopChunk(rate, loop)] : [];
  return [wavHeader(ch[0].length, ch.length, rate, tail.length * 68), pcm16(ch), ...tail];
}

/** The loudest sample in each of `n` equal stretches, for the drawn wave. */
export function loudParts(a: Audio, n: number): number[] {
  const len = a.ch[0].length;
  return Array.from({ length: n }, (_, k) => {
    let p = 0;
    const from = Math.floor((k * len) / n); const to = Math.floor(((k + 1) * len) / n);
    // a long file: every few samples are enough for a picture
    const step = Math.max(1, Math.floor((to - from) / 2000));
    for (const x of a.ch) for (let i = from; i < to; i += step) { const v = Math.abs(x[i]); if (v > p) p = v; }
    return p;
  });
}
