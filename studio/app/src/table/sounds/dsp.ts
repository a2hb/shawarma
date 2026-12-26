// Small sound-making parts for the game table's ambience and effects: plain arithmetic on arrays, seeded, so every
// sound is made in the browser, needs no file and no network, and is the same each time. Mono in, stereo out.

export type Rand = () => number;
/** A random number maker from a seed (mulberry32). */
export function rand(seed: number): Rand {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const TAU = Math.PI * 2;
export const buf = (sec: number, sr: number) => new Float32Array(Math.max(1, Math.round(sec * sr)));
export const white = (n: number, r: Rand) => { const o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = r() * 2 - 1; return o; };
export const brown = (n: number, r: Rand) => { const o = new Float32Array(n); let y = 0; for (let i = 0; i < n; i++) { y = y * 0.995 + (r() * 2 - 1) * 0.1; o[i] = y; } return o; };

/** A two-pole filter whose pitch may move: `hz` is a number or a function of the place (0 to 1). In place. */
export function filter(x: Float32Array, kind: 'low' | 'high' | 'band', hz: number | ((p: number) => number), sr: number, q = 0.7, wrap = false): Float32Array {
  let lo = 0, bd = 0;
  const n = x.length;
  let f = 0;
  const at = typeof hz === 'number' ? () => hz : hz;
  const run = (write: boolean) => {
    for (let i = 0; i < n; i++) {
      if ((i & 31) === 0) f = Math.tan(Math.PI * Math.min(0.45, Math.max(5, at(i / n)) / sr));
      const g = 1 / (1 + f * (f + 1 / q));
      const hp = (x[i] - (1 / q + f) * bd - lo) * g;
      const b = f * hp + bd;
      const l = f * b + lo;
      bd = f * hp + b;
      lo = f * b + l;
      if (write) x[i] = kind === 'low' ? l : kind === 'high' ? hp : b / q;
    }
  };
  // a loop: run it once first, so its end leads into its start
  if (wrap) run(false);
  run(true);
  return x;
}
/** Times a shape: attack, then an exponential fall (`fall`: seconds to -60 dB). In place. */
export function shape(x: Float32Array, sr: number, attack: number, fall: number): Float32Array {
  const a = Math.max(1, attack * sr), k = Math.log(1000) / (fall * sr);
  for (let i = 0; i < x.length; i++) x[i] *= Math.min(1, i / a) * Math.exp(-k * i);
  return x;
}
export function times(x: Float32Array, by: number | ((p: number) => number)): Float32Array {
  if (typeof by === 'number') for (let i = 0; i < x.length; i++) x[i] *= by; else for (let i = 0; i < x.length; i++) x[i] *= by(i / x.length);
  return x;
}
/** Adds `x` to `to` from `sec` on; `wrap`: what runs over the end comes in at the start (a loop). */
export function add(to: Float32Array, x: Float32Array, sec: number, sr: number, gain = 1, wrap = false): Float32Array {
  const at = Math.round(sec * sr);
  for (let i = 0; i < x.length; i++) { let j = at + i; if (j >= to.length) { if (!wrap) break; j %= to.length; } to[j] += x[i] * gain; }
  return to;
}
/** A tone whose pitch may move, with harmonics (their levels). */
export function tone(sec: number, sr: number, hz: number | ((p: number) => number), harmonics: number[] = [1]): Float32Array {
  const o = buf(sec, sr);
  const at = typeof hz === 'number' ? () => hz : hz;
  let ph = 0;
  for (let i = 0; i < o.length; i++) {
    const f = at(i / o.length);
    ph += (TAU * f) / sr;
    let y = 0;
    for (let h = 0; h < harmonics.length; h++) if (f * (h + 1) < sr * 0.45) y += harmonics[h] * Math.sin(ph * (h + 1));
    o[i] = y;
  }
  return o;
}
/** Something struck: tones of their own pitch, level and fall (a bell, a blade, a glass). */
export function struck(sec: number, sr: number, parts: [hz: number, gain: number, fall: number][], r: Rand): Float32Array {
  const o = buf(sec, sr);
  for (const [hz, g, fall] of parts) {
    if (hz > sr * 0.45) continue;
    const ph = r() * TAU, k = Math.log(1000) / (fall * sr), w = (TAU * hz) / sr;
    for (let i = 0; i < o.length; i++) { const e = Math.exp(-k * i); if (e < 1e-4) break; o[i] += g * e * Math.sin(ph + w * i); }
  }
  return o;
}
/** A room round a mono sound: two channels, each with its own echoes that thicken and darken. */
export function room(x: Float32Array, sr: number, wet: number, fall = 1.6, wrap = false): [Float32Array, Float32Array] {
  const side = (combs: number[], all: number[]) => {
    const n = x.length, sum = new Float32Array(n);
    for (const ms of combs) {
      const d = Math.round((ms / 1000) * sr), g = 10 ** ((-3 * ms) / 1000 / fall);
      const line = new Float32Array(d);
      let j = 0, lp = 0;
      for (let pass = wrap ? 0 : 1; pass < 2; pass++) for (let i = 0; i < n; i++) { const y = line[j]; lp += (y - lp) * 0.45; line[j] = x[i] + lp * g; if (pass) sum[i] += y * 0.25; if (++j === d) j = 0; }
    }
    for (const ms of all) {
      const d = Math.round((ms / 1000) * sr), line = new Float32Array(d);
      let j = 0;
      for (let pass = wrap ? 0 : 1; pass < 2; pass++) for (let i = 0; i < n; i++) { const y = line[j], v = sum[i] + y * 0.6; if (pass) sum[i] = y - v * 0.6; line[j] = v; if (++j === d) j = 0; }
    }
    for (let i = 0; i < n; i++) sum[i] = x[i] * (1 - wet * 0.4) + sum[i] * wet;
    return sum;
  };
  return [side([29.7, 37.1, 41.1, 43.7], [5, 1.7]), side([30.9, 35.9, 42.3, 45.1], [5.3, 1.9])];
}
/** Brings the loudest place to `peak`, with a few ms of fade at the end so nothing clicks. In place. */
export function finish(ch: Float32Array[], peak: number, sr: number, loop = false): Float32Array[] {
  let top = 0;
  for (const c of ch) for (let i = 0; i < c.length; i++) top = Math.max(top, Math.abs(c[i]));
  const g = top > 0 ? peak / top : 0, tail = Math.round(sr * 0.03);
  for (const c of ch) { for (let i = 0; i < c.length; i++) c[i] *= g; if (!loop) for (let i = 0; i < tail && i < c.length; i++) c[c.length - 1 - i] *= i / tail; }
  return ch;
}
