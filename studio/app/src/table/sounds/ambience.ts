// The ambiences of the game table. Each is two or three loops of different lengths, so together they do not come
// round the same for hours (13.1 s with 17.3 s with 9.7 s: about 37 minutes), and nothing has to run while it plays:
// it goes on under a locked phone. Made here from noise and tones, but for the rain, which is the recording Shawarma
// has.
import type { AmbienceId } from '../ambience/list';
import { add, brown, buf, filter, finish, rand, room, shape, struck, times, tone, white, type Rand } from './dsp';

/** Where each comes from, and under which licence (the repo's record). */
export const AMBIENCE_SOURCES: Record<AmbienceId, { how: string; author: string; licence: string }> = {
  rain: { how: 'two recordings that ship with the app (public/kits/rain)', author: 'see shared/src/soundPacks.ts, the kits pack', licence: 'CC0 1.0' },
  ...Object.fromEntries((['fire', 'crowd', 'thunder', 'wind', 'birds', 'crickets', 'stream', 'sea', 'drips'] as const).map((id) => [id, { how: 'made in code (table/sounds/ambience.ts)', author: 'Shawarma', licence: 'our own' }])),
} as Record<AmbienceId, { how: string; author: string; licence: string }>;

export interface Loop { gain: number; /** a recording of the app's own */ url?: string; sec?: number; make?(sr: number, r: Rand, sec: number): Float32Array[] }

const TAU = Math.PI * 2;
/** A slow swell that ends where it starts: `turns` waves in the loop. */
const swell = (turns: number, depth: number, off = 0) => (p: number) => 1 - depth / 2 + (depth / 2) * Math.sin(TAU * (turns * p + off));
const both = (x: Float32Array, y: Float32Array) => [x, y];
const scatter = (r: Rand, count: number, put: (at: number) => void, sec: number) => { for (let i = 0; i < count; i++) put(((i + r()) / count) * sec); };

const crackle = (count: number): Loop['make'] => (sr, r, sec) => {
  const l = buf(sec, sr), rr = buf(sec, sr);
  scatter(r, count, (at) => {
    const big = r() < 0.12;
    const x = shape(filter(white(Math.round((big ? 0.06 : 0.014) * sr), r), big ? 'band' : 'high', big ? 900 + r() * 900 : 1800 + r() * 2500, sr, 0.8), sr, 0.0005, big ? 0.04 : 0.009);
    const g = (big ? 0.9 : 0.35) * r() ** 1.5, pan = r();
    add(l, x, at, sr, g * (1 - pan * 0.7), true); add(rr, x, at, sr, g * (0.3 + pan * 0.7), true);
  }, sec);
  return both(l, rr);
};
/** Air: noise through a moving band, gusts included. */
const air = (lo: number, hi: number, q: number, turns: number): Loop['make'] => (sr, r, sec) => [0, 0.31].map((off) => {
  const n = Math.round(sec * sr);
  const s = swell(turns, 1, off), s2 = swell(turns * 2 + 1, 0.6, off * 2);
  return times(filter(white(n, r), 'band', (p) => lo + (hi - lo) * s(p) * s2(p), sr, q, true), (p) => 0.35 + 0.65 * s(p) * s2(p));
});
const bed = (hz: number, turns = 1, depth = 0.3): Loop['make'] => (sr, r, sec) => [0, 0.4].map((off) => times(filter(filter(brown(Math.round(sec * sr), r), 'low', hz, sr, 0.7, true), 'high', 35, sr, 0.7, true), swell(turns, depth, off)));
/** A room full of people a wall away: voices with a pitch, syllables and vowels, never a word. */
const voices = (count: number): Loop['make'] => (sr, r, sec) => {
  const l = buf(sec, sr), rr = buf(sec, sr);
  for (let v = 0; v < count; v++) {
    const f0 = r() < 0.55 ? 95 + r() * 45 : 165 + r() * 70, pan = r(), near = 0.35 + 0.65 * r() ** 2;
    let at = r() * 1.5;
    while (at < sec) {
      const syl = 3 + Math.floor(r() * 9);
      for (let k = 0; k < syl; k++) {
        const len = 0.11 + r() * 0.13, up = 1.12 - 0.22 * (k / syl) + 0.08 * r();
        const x = tone(len, sr, f0 * up, [1, 0.8, 0.65, 0.5, 0.42, 0.34, 0.28, 0.22, 0.18, 0.14]);
        const f1 = 280 + r() * 480, f2 = 850 + r() * 1100;
        const a = filter(x.slice(), 'band', f1, sr, 4), b = filter(x, 'band', f2, sr, 6);
        for (let i = 0; i < a.length; i++) { const p = i / a.length; a[i] = (a[i] + 0.5 * b[i]) * Math.sin(Math.PI * p) ** 0.7; }
        add(l, a, at, sr, near * (1 - pan * 0.7), true); add(rr, a, at, sr, near * (0.3 + pan * 0.7), true);
        at += len * (0.9 + r() * 0.35);
      }
      at += 0.4 + r() * 2.6;
    }
  }
  // through the wall, and round the room
  for (const c of [l, rr]) filter(c, 'low', 1300, sr, 0.6, true);
  const [a] = room(l, sr, 0.5, 0.9, true), [, b] = room(rr, sr, 0.5, 0.9, true);
  return both(a, b);
};
const clinks: Loop['make'] = (sr, r, sec) => {
  const o = buf(sec, sr);
  scatter(r, 9, (at) => { const k = 0.85 + r() * 0.5; add(o, struck(0.5, sr, [[1900 * k, 0.4, 0.25], [3100 * k, 0.3, 0.18], [5200 * k, 0.12, 0.1]], r), at, sr, 0.2 + 0.5 * r(), true); if (r() < 0.4) add(o, shape(tone(0.12, sr, 130), sr, 0.002, 0.1), at + 0.3, sr, 0.6, true); }, sec);
  return room(filter(o, 'low', 4200, sr), sr, 0.5, 1, true);
};
const birdsong = (kinds: number): Loop['make'] => (sr, r, sec) => {
  const o = buf(sec, sr);
  for (let b = 0; b < kinds; b++) {
    const base = 2200 + r() * 2600, notes = 2 + Math.floor(r() * 5), up = r() < 0.5 ? 1 : -1, far = 0.25 + 0.75 * r();
    scatter(r, 3 + Math.floor(r() * 3), (at) => { for (let k = 0; k < notes; k++) { const len = 0.06 + r() * 0.09, f = base * (1 + 0.08 * k * up); add(o, times(tone(len, sr, (p) => f * (1 + up * 0.18 * Math.sin(Math.PI * p)), [1, 0.12]), (p) => Math.sin(Math.PI * p) ** 1.5), at + k * (0.11 + 0.03 * r()), sr, 0.3 * far, true); } }, sec);
  }
  return room(o, sr, 0.55, 1.5, true);
};
const crickets = (hz: number, rate: number): Loop['make'] => (sr, _r, sec) => [0, 1].map((side) => {
  const f = hz * (1 + side * 0.021), chirps = Math.round((rate + side * 0.13) * sec);
  // whole numbers of waves in the loop, so it closes
  const x = tone(sec, sr, Math.round(f * sec) / sec, [1, 0.18]);
  return times(x, (p) => { const c = (p * chirps) % 1; return c < 0.42 ? Math.sin((Math.PI * c) / 0.42) ** 0.6 * (0.5 + 0.5 * Math.sin((TAU * c * 5) / 0.42)) * swell(2, 0.5, side * 0.3)(p) : 0; });
});
const bubbles = (count: number): Loop['make'] => (sr, r, sec) => {
  const l = buf(sec, sr), rr = buf(sec, sr);
  scatter(r, count, (at) => { const f = 380 + r() ** 2 * 1700, len = 0.02 + r() * 0.06, pan = r(), g = 0.1 + 0.4 * r(); const x = times(tone(len, sr, (p) => f * (1 + 0.5 * p)), (p) => Math.sin(Math.PI * p) * (1 - p)); add(l, x, at, sr, g * (1 - pan), true); add(rr, x, at, sr, g * pan, true); }, sec);
  return both(l, rr);
};
/** Waves on a shore: each comes in as a rush that brightens, breaks and runs back. */
const waves = (count: number): Loop['make'] => (sr, r, sec) => {
  const out = [buf(sec, sr), buf(sec, sr)];
  scatter(r, count, (at) => { const len = 5 + r() * 2.5, g = 0.55 + 0.45 * r(); for (const o of out) add(o, times(filter(white(Math.round(len * sr), r), 'low', (p) => 260 + 2700 * Math.exp(-(((p - 0.36) / 0.17) ** 2)), sr), (p) => (p < 0.36 ? (p / 0.36) ** 2.2 : ((1 - p) / 0.64) ** 1.6)), at, sr, g, true); }, sec);
  return out;
};
const drops = (count: number): Loop['make'] => (sr, r, sec) => {
  const o = buf(sec, sr);
  scatter(r, count, (at) => { const f = 700 + r() * 1300; add(o, shape(tone(0.14, sr, (p) => f * (1 + 0.9 * p), [1, 0.2]), sr, 0.001, 0.1), at, sr, 0.3 + 0.6 * r(), true); if (r() < 0.5) add(o, shape(tone(0.09, sr, (p) => f * 1.7 * (1 + 0.6 * p)), sr, 0.001, 0.06), at + 0.12, sr, 0.25, true); }, sec);
  return room(o, sr, 0.85, 3.2, true);
};
const rolls = (count: number): Loop['make'] => (sr, r, sec) => {
  const o = buf(sec, sr);
  scatter(r, count, (at) => { const g = 0.5 + 0.5 * r(); for (let k = 0; k < 6; k++) add(o, shape(filter(brown(Math.round(3 * sr), r), 'low', 70 + r() * 90, sr), sr, 0.2 + r() * 0.3, 2.2), at + k * 0.45 * r() + k * 0.2, sr, g / (1 + k * 0.4), true); }, sec);
  return room(o, sr, 0.5, 3, true);
};

export const AMBIENCE_LOOPS: Record<AmbienceId, Loop[]> = {
  fire: [{ gain: 0.5, sec: 11.3, make: crackle(110) }, { gain: 0.42, sec: 7.9, make: crackle(46) }, { gain: 0.32, sec: 13.1, make: bed(260, 3, 0.5) }],
  crowd: [{ gain: 0.62, sec: 17.3, make: voices(13) }, { gain: 0.5, sec: 13.1, make: voices(9) }, { gain: 0.12, sec: 19.7, make: clinks }],
  rain: [{ gain: 0.9, url: '/kits/rain/rain.wav' }, { gain: 0.45, url: '/kits/rain/light.wav' }],
  thunder: [{ gain: 0.9, sec: 41.3, make: rolls(3) }],
  wind: [{ gain: 0.5, sec: 17.3, make: air(180, 900, 1.1, 2) }, { gain: 0.16, sec: 13.1, make: air(700, 1900, 5, 3) }, { gain: 0.35, sec: 11.3, make: bed(180, 2, 0.6) }],
  birds: [{ gain: 0.5, sec: 19.7, make: birdsong(4) }, { gain: 0.38, sec: 23.3, make: birdsong(3) }, { gain: 0.05, sec: 11.3, make: air(1500, 3200, 0.8, 2) }],
  crickets: [{ gain: 0.2, sec: 9.7, make: crickets(4350, 2.3) }, { gain: 0.13, sec: 13.1, make: crickets(3720, 1.7) }],
  stream: [{ gain: 0.34, sec: 9.7, make: air(700, 1500, 0.6, 3) }, { gain: 0.5, sec: 13.1, make: bubbles(420) }],
  sea: [{ gain: 0.7, sec: 23.3, make: waves(4) }, { gain: 0.5, sec: 17.3, make: waves(2) }, { gain: 0.3, sec: 13.1, make: bed(150, 1, 0.5) }],
  drips: [{ gain: 0.6, sec: 17.3, make: drops(9) }, { gain: 0.45, sec: 23.3, make: drops(7) }, { gain: 0.14, sec: 13.1, make: bed(120, 1, 0.4) }],
};

/** One made loop as two channels at `sr` samples a second. */
export function makeLoop(id: AmbienceId, at: number, sr: number): Float32Array[] {
  const l = AMBIENCE_LOOPS[id][at];
  if (!l.make || !l.sec) throw new Error(`${id} ${at} is a recording`);
  return finish(l.make(sr, rand(31 + at * 101 + id.length * 7 + id.charCodeAt(0)), l.sec), 0.8, sr, true);
}
