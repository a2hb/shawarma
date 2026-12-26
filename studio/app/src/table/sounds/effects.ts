// The one-shots of the game table: sixteen sounds of an adventure, each made here from tones and noise. Source and
// licence: written for Shawarma, no recording in them, so there is nothing to license or credit.
import { EFFECT_IDS } from '@shawarma/shared';
import { add, brown, buf, filter, finish, rand, room, shape, struck, times, tone, white, type Rand } from './dsp';

export const EFFECTS = EFFECT_IDS;
export type EffectId = (typeof EFFECTS)[number];
export const isEffectId = (x: unknown): x is EffectId => EFFECTS.includes(x as EffectId);
export const SOURCE = { author: 'Shawarma', licence: 'our own', how: 'made in code (table/sounds/effects.ts)' } as const;

const hit = (sec: number, sr: number, r: Rand, kind: 'low' | 'high' | 'band', hz: number | ((p: number) => number), fall: number, q = 0.7, attack = 0.001) => shape(filter(white(Math.round(sec * sr), r), kind, hz, sr, q), sr, attack, fall);
const thump = (sr: number, from: number, to: number, fall: number) => shape(tone(fall, sr, (p) => to + (from - to) * Math.exp(-p * 14)), sr, 0.002, fall);

type Make = (sr: number, r: Rand) => Float32Array[];
const MAKE: Record<EffectId, Make> = {
  thunder(sr, r) {
    const o = buf(5.5, sr);
    add(o, hit(0.5, sr, r, 'high', 900, 0.35), 0.02, sr, 0.7);
    add(o, hit(0.4, sr, r, 'band', 2200, 0.2, 0.8), 0.11, sr, 0.5);
    for (let i = 0; i < 9; i++) add(o, times(shape(filter(brown(Math.round(2.6 * sr), r), 'low', 90 + r() * 160, sr), sr, 0.05 + r() * 0.12, 1.4 + r() * 1.4), 1.6), 0.05 + i * 0.24 + r() * 0.2, sr, 1 / (1 + i * 0.28));
    return room(o, sr, 0.5, 3);
  },
  door(sr, r) {
    const o = buf(2.6, sr);
    // the hinge sticks and slips: quick clicks through a wooden box, their rate rising and falling
    let at = 0.02;
    while (at < 1.45) { const p = at / 1.45; const rate = 34 + 70 * Math.sin(p * Math.PI) + r() * 14; add(o, struck(0.05, sr, [[620 + 240 * p, 0.5, 0.035], [1180 + 330 * p, 0.35, 0.025], [2300, 0.15, 0.015]], r), at, sr, 0.35 + 0.35 * r()); at += 1 / rate; }
    add(o, thump(sr, 150, 62, 0.5), 1.62, sr, 1.5);
    add(o, hit(0.3, sr, r, 'low', 700, 0.18), 1.62, sr, 1.2);
    add(o, struck(0.3, sr, [[430, 0.4, 0.12], [910, 0.2, 0.08]], r), 1.66, sr, 0.7);
    return room(o, sr, 0.4, 1.4);
  },
  sword(sr, r) {
    const o = buf(2, sr);
    for (const [at, k, g] of [[0, 1, 1], [0.27, 1.13, 0.8]] as const) {
      add(o, hit(0.05, sr, r, 'high', 3000, 0.03), at, sr, 0.8 * g);
      add(o, struck(1.4, sr, [[1270, 0.3, 0.7], [2183, 0.35, 0.9], [3391, 0.32, 0.75], [4637, 0.24, 0.5], [5910, 0.18, 0.35], [7433, 0.12, 0.2], [2211, 0.25, 0.9]].map(([h, a, f]) => [h * k, a, f] as [number, number, number]), r), at, sr, 0.6 * g);
    }
    return room(o, sr, 0.25, 1.1);
  },
  arrow(sr, r) {
    const o = buf(1.3, sr);
    add(o, struck(0.25, sr, [[180, 0.6, 0.12], [365, 0.3, 0.08]], r), 0, sr, 0.8);
    add(o, times(filter(white(Math.round(0.45 * sr), r), 'band', (p) => 2600 - 1500 * p, sr, 1.6), (p) => Math.sin(Math.PI * p) ** 2), 0.05, sr, 0.8);
    add(o, thump(sr, 260, 95, 0.16), 0.5, sr, 1.1);
    add(o, hit(0.08, sr, r, 'low', 1800, 0.05), 0.5, sr, 0.9);
    // the shaft shivers
    add(o, times(tone(0.5, sr, 118, [1, 0.5, 0.3]), (p) => Math.exp(-6 * p) * (0.5 + 0.5 * Math.sin(p * 90))), 0.5, sr, 0.3);
    return room(o, sr, 0.2, 0.9);
  },
  spell(sr, r) {
    const o = buf(3, sr);
    for (let i = 0; i < 26; i++) { const p = i / 26; const hz = [523.25, 587.33, 783.99, 880, 1046.5][i % 5] * 2 ** Math.floor(i / 9); add(o, struck(1, sr, [[hz, 0.3, 0.7], [hz * 2.01, 0.12, 0.4], [hz * 3.02, 0.06, 0.2]], r), p * 1.1 + r() * 0.04, sr, 0.35 + 0.3 * p); }
    add(o, times(filter(white(Math.round(1.6 * sr), r), 'band', (p) => 700 + 6200 * p * p, sr, 3), (p) => p * (1 - p) * 2.4), 0, sr, 0.5);
    return room(o, sr, 0.6, 2.4);
  },
  fireball(sr, r) {
    const o = buf(3.4, sr);
    add(o, times(filter(white(Math.round(0.36 * sr), r), 'band', (p) => 300 + 1500 * p, sr, 1.1), (p) => 0.35 + p ** 2 * 1.3), 0, sr, 0.9);
    add(o, thump(sr, 170, 34, 1.3), 0.34, sr, 1.8);
    add(o, hit(2.4, sr, r, 'low', (p) => 200 + 3800 * Math.exp(-p * 7), 1.5, 0.7, 0.004), 0.34, sr, 1.7);
    for (let i = 0; i < 40; i++) add(o, hit(0.02, sr, r, 'high', 1800, 0.012), 0.6 + r() ** 2 * 2, sr, 0.35 * r());
    return room(o, sr, 0.35, 1.8);
  },
  roar(sr, r) {
    const n = Math.round(2.4 * sr);
    const wob = Array.from({ length: 40 }, () => r());
    const pitch = (p: number) => (58 + 46 * Math.sin(Math.PI * Math.min(1, p * 1.25)) + 14 * wob[Math.floor(p * 39.9)]) * (1 - 0.25 * p);
    const src = tone(2.4, sr, pitch, [1, 0.9, 0.8, 0.75, 0.6, 0.55, 0.5, 0.4, 0.35, 0.3, 0.25, 0.2]);
    const rough = tone(2.4, sr, (p) => 27 + 10 * p), breath = white(n, r);
    for (let i = 0; i < n; i++) src[i] = Math.tanh((src[i] * (0.55 + 0.45 * rough[i]) + breath[i] * 0.9) * 0.8);
    const a = filter(src.slice(), 'band', (p) => 330 + 420 * Math.sin(Math.PI * p), sr, 2.2), b = filter(src.slice(), 'band', (p) => 900 + 700 * Math.sin(Math.PI * p), sr, 3), c = filter(src, 'low', 190, sr);
    const o = buf(3, sr);
    for (let i = 0; i < n; i++) { const p = i / n; o[i] = (a[i] + 0.6 * b[i] + 0.9 * c[i]) * Math.min(1, p * 9) * Math.min(1, (1 - p) * 2.6); }
    return room(o, sr, 0.45, 2);
  },
  bell(sr, r) {
    const f = 196, o = buf(5.5, sr);
    add(o, struck(5.4, sr, [[f * 0.5, 0.5, 5.5], [f, 0.6, 4.6], [f * 1.19, 0.45, 3.6], [f * 1.5, 0.3, 2.6], [f * 2, 0.5, 3], [f * 2.52, 0.2, 1.6], [f * 3.01, 0.2, 1.1], [f * 4.1, 0.14, 0.7], [f * 1.003, 0.4, 4.6]], r), 0.01, sr, 1);
    add(o, hit(0.04, sr, r, 'band', 1400, 0.03, 1), 0, sr, 0.8);
    return room(o, sr, 0.35, 2.6);
  },
  coins(sr, r) {
    const o = buf(1.8, sr);
    for (let i = 0; i < 17; i++) { const k = 0.9 + r() * 0.35; const at = i < 3 ? i * 0.09 : 0.2 + r() ** 1.4 * 1; add(o, struck(0.4, sr, [[3120 * k, 0.4, 0.22], [4870 * k, 0.35, 0.18], [7260 * k, 0.25, 0.1], [9800 * k, 0.15, 0.06]], r), at, sr, 0.3 + 0.5 * r()); }
    add(o, hit(0.3, sr, r, 'low', 500, 0.12), 0.02, sr, 0.35);
    return room(o, sr, 0.18, 0.7);
  },
  heartbeat(sr) {
    const o = buf(5, sr);
    for (let i = 0; i < 5; i++) { add(o, thump(sr, 92, 44, 0.24), i * 0.95, sr, 1); add(o, thump(sr, 76, 38, 0.2), i * 0.95 + 0.27, sr, 0.72); }
    return room(o, sr, 0.15, 0.7);
  },
  horn(sr, r) {
    const o = buf(4.2, sr);
    for (const [k, g] of [[1, 1], [1.004, 0.7], [1.5, 0.45]] as const) {
      const x = tone(3, sr, (p) => 110 * k * (1 - 0.05 * Math.exp(-p * 22)) * (1 + 0.004 * Math.sin(p * 95)), [1, 0.85, 0.75, 0.6, 0.48, 0.36, 0.26, 0.18, 0.12, 0.08]);
      filter(x, 'low', (p) => 320 + 1500 * Math.min(1, p * 7) * (1 - 0.45 * p), sr, 0.9);
      add(o, times(x, (p) => Math.min(1, p * 16) * Math.min(1, (1 - p) * 5)), 0, sr, g);
    }
    add(o, times(filter(white(Math.round(3 * sr), r), 'band', 700, sr, 1), (p) => 0.05 * (1 - p)), 0, sr);
    return room(o, sr, 0.5, 2.8);
  },
  glass(sr, r) {
    const o = buf(1.9, sr);
    add(o, hit(0.12, sr, r, 'high', 2600, 0.09), 0, sr, 1);
    for (let i = 0; i < 46; i++) { const hz = 2300 + r() * 7200; add(o, struck(0.45, sr, [[hz, 0.35, 0.08 + r() * 0.25], [hz * 1.53, 0.2, 0.08]], r), r() ** 2.4 * 1.2, sr, 0.3 + 0.4 * r()); }
    return room(o, sr, 0.25, 0.9);
  },
  wolf(sr, r) {
    const o = buf(4.6, sr);
    const cry = (sec: number, k: number) => {
      const x = tone(sec, sr, (p) => k * (330 + 260 * Math.min(1, p * 5) ** 1.5 - 170 * Math.max(0, (p - 0.62) / 0.38) ** 1.4) * (1 + 0.006 * Math.sin(p * sec * 34)), [1, 0.42, 0.2, 0.07]);
      add(x, times(filter(white(x.length, r), 'band', 900, sr, 2), 0.06), 0, sr);
      return times(x, (p) => Math.min(1, p * 9) * Math.min(1, (1 - p) * 3.4));
    };
    add(o, cry(2.9, 1), 0, sr, 1); add(o, cry(2.2, 1.19), 1.5, sr, 0.33);
    return room(filter(o, 'low', 2600, sr), sr, 0.65, 3);
  },
  dice(sr, r) {
    const o = buf(1.5, sr);
    let at = 0, gap = 0.13;
    for (let i = 0; i < 13; i++) { for (const k of [1, 1.21]) add(o, struck(0.06, sr, [[1450 * k * (0.9 + r() * 0.2), 0.5, 0.03], [2700 * k, 0.35, 0.02], [410, 0.4, 0.04]], r), at + r() * 0.035, sr, (1 - i / 15) * (0.6 + 0.4 * r())); at += gap; gap *= 0.86; }
    return room(o, sr, 0.18, 0.5);
  },
  steps(sr, r) {
    const o = buf(3.6, sr);
    for (let i = 0; i < 6; i++) { const at = i * 0.56 + r() * 0.03, g = 0.55 + i * 0.09; add(o, thump(sr, 120, 58, 0.14), at, sr, g); add(o, hit(0.09, sr, r, 'low', 1100, 0.06), at, sr, 0.5 * g); add(o, hit(0.12, sr, r, 'band', 2400, 0.08, 0.8), at + 0.09, sr, 0.16 * g); }
    return room(o, sr, 0.45, 1.7);
  },
  sting(sr, r) {
    const o = buf(3.2, sr);
    for (const hz of [466.2, 493.9, 698.5, 740, 1046.5, 1108.7]) {
      const x = tone(2.4, sr, (p) => hz * (1 + 0.007 * Math.sin(p * 230 + hz)), [1, 0.6, 0.45, 0.35, 0.25, 0.2]);
      add(o, times(x, (p) => Math.min(1, p * 200) * (0.25 + 0.75 * Math.exp(-p * 7)) * Math.min(1, (1 - p) * 3)), 0, sr, 0.2);
    }
    add(o, thump(sr, 120, 36, 1.2), 0, sr, 1.3);
    add(o, hit(0.4, sr, r, 'band', 3000, 0.2, 0.7), 0, sr, 0.3);
    return room(o, sr, 0.5, 2.2);
  },
};

/** One effect as two channels at `sr` samples a second. */
export function makeEffect(id: EffectId, sr: number): Float32Array[] {
  return finish(MAKE[id](sr, rand(1 + EFFECTS.indexOf(id) * 977)), 0.85, sr);
}
