// Shawarma's own drum kits, synthesised (no recordings, so nobody's licence to respect): an 808-style kit,
// a 909-style kit, a darbuka and a riq. Writes public/kits/<kit>/<sound>.wav and public/kits/shawarma-kits.json
// (a Strudel sample map: `.bank("808")` + s("bd") plays 808_bd). Deterministic: the same files every run.
//   node scripts/make-kits.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SR = 44100;
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/kits');

// ---- tiny DSP kit -------------------------------------------------------------------------------------
let seed = 1;
const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 * 2 - 1; };
const buf = (sec) => new Float32Array(Math.round(sec * SR));
const exp = (t, tau) => Math.exp(-t / tau);
/** One-pole low-pass / high-pass over a buffer. */
const lp = (x, hz) => { const a = 1 - Math.exp(-2 * Math.PI * hz / SR); let y = 0; return x.map((v) => (y += a * (v - y))); };
const hp = (x, hz) => { const l = lp(x, hz); return x.map((v, i) => v - l[i]); };
/** Resonant band-pass (two-pole). */
const bp = (x, hz, q) => {
  const w = 2 * Math.PI * hz / SR, r = Math.exp(-w / (2 * q)), b1 = 2 * r * Math.cos(w), b2 = -r * r, g = (1 - r * r) / 2;
  let y1 = 0, y2 = 0;
  return x.map((v) => { const y = g * v + b1 * y1 + b2 * y2; y2 = y1; y1 = y; return y; });
};
const mix = (...xs) => { const n = Math.max(...xs.map((x) => x.length)); const o = new Float32Array(n); for (const x of xs) x.forEach((v, i) => { o[i] += v; }); return o; };
const gain = (x, g) => x.map((v) => v * g);
const sat = (x, d) => x.map((v) => Math.tanh(v * d) / Math.tanh(d));
const norm = (x, peak = 0.89) => { let m = 0; for (const v of x) m = Math.max(m, Math.abs(v)); return m ? gain(x, peak / m) : x; };
/** The last quarter fades out smoothly, so a sound never ends in a cut. */
const fadeOut = (x) => { const n = Math.round(x.length / 4); return x.map((v, i) => (i > x.length - n ? v * 0.5 * (1 + Math.cos(Math.PI * (i - (x.length - n)) / n)) : v)); };
/** A sine whose pitch glides from f0 to f1 (time constant tau), with an amplitude decay. */
const sweep = (sec, f0, f1, tau, decay) => { const o = buf(sec); let ph = 0; for (let i = 0; i < o.length; i++) { const t = i / SR; ph += 2 * Math.PI * (f1 + (f0 - f1) * exp(t, tau)) / SR; o[i] = Math.sin(ph) * exp(t, decay); } return o; };
const noise = (sec, decay, attack = 0) => { const o = buf(sec); for (let i = 0; i < o.length; i++) { const t = i / SR; o[i] = rand() * exp(t, decay) * (attack ? Math.min(1, t / attack) : 1); } return o; };
const square = (sec, hz, decay) => { const o = buf(sec); for (let i = 0; i < o.length; i++) { const t = i / SR; o[i] = (Math.sin(2 * Math.PI * hz * t) >= 0 ? 1 : -1) * exp(t, decay); } return o; };
/** 808-style metal: six detuned square waves, band-passed (cymbals, hats). */
const metal = (sec, decay, centre) => { const fs = [205.3, 304.4, 369.6, 522.7, 540.0, 800.0]; return bp(mix(...fs.map((f) => square(sec, f * 1.0, decay))), centre, 1.2); };
const claps = (sec, centre) => { const o = buf(sec); for (let i = 0; i < o.length; i++) { const t = i / SR; const burst = [0, 0.011, 0.022].some((s) => t >= s && t < s + 0.009) ? 1 : 0; o[i] = rand() * (burst ? 0.9 : exp(t - 0.022, 0.08) * (t > 0.022 ? 1 : 0)); } return bp(o, centre, 1.4); };

// ---- the kits ------------------------------------------------------------------------------------------
const KITS = {
  808: {
    bd: () => sat(sweep(1.2, 160, 49, 0.03, 0.45), 1.6),
    sd: () => mix(gain(sweep(0.35, 330, 185, 0.02, 0.07), 0.7), gain(hp(noise(0.35, 0.09), 1800), 0.8)),
    hh: () => hp(metal(0.12, 0.022, 9000), 6000),
    oh: () => hp(metal(0.6, 0.18, 9000), 6000),
    cp: () => claps(0.45, 1100),
    cb: () => bp(mix(square(0.4, 540, 0.12), square(0.4, 800, 0.12)), 700, 2),
    rim: () => mix(bp(noise(0.06, 0.008), 1700, 3), gain(sweep(0.06, 1700, 1700, 1, 0.01), 0.5)),
    lt: () => sweep(0.6, 120, 82, 0.05, 0.2),
    mt: () => sweep(0.5, 170, 120, 0.05, 0.17),
    ht: () => sweep(0.45, 240, 170, 0.05, 0.14),
    cr: () => hp(metal(1.6, 0.6, 7000), 4000),
  },
  909: {
    bd: () => mix(sat(sweep(0.7, 210, 52, 0.018, 0.22), 2.2), gain(hp(noise(0.02, 0.003), 2500), 0.5)),
    sd: () => mix(gain(sweep(0.3, 260, 190, 0.015, 0.06), 0.55), gain(bp(noise(0.3, 0.12), 4500, 0.7), 1.1)),
    hh: () => hp(mix(metal(0.09, 0.018, 10000), gain(noise(0.09, 0.02), 0.4)), 7000),
    oh: () => hp(mix(metal(0.5, 0.15, 10000), gain(noise(0.5, 0.14), 0.4)), 7000),
    cp: () => claps(0.4, 1400),
    rim: () => mix(bp(noise(0.05, 0.006), 2200, 4), gain(sweep(0.05, 2200, 2200, 1, 0.008), 0.5)),
    lt: () => mix(sweep(0.5, 140, 90, 0.04, 0.18), gain(lp(noise(0.05, 0.01), 3000), 0.3)),
    mt: () => mix(sweep(0.45, 200, 130, 0.04, 0.15), gain(lp(noise(0.05, 0.01), 3000), 0.3)),
    ht: () => mix(sweep(0.4, 270, 180, 0.04, 0.12), gain(lp(noise(0.05, 0.01), 3000), 0.3)),
    cr: () => hp(mix(metal(2.0, 0.8, 8000), gain(noise(2.0, 0.7), 0.5)), 4500),
    rd: () => hp(mix(metal(1.4, 0.5, 6000), gain(bp(noise(1.4, 0.4), 9000, 2), 0.3)), 3000),
  },
  // the goblet drum: doum (the deep centre), tek and ka (the rim, right and left hand), slap
  darbuka: {
    doum: () => mix(sweep(0.7, 115, 88, 0.03, 0.28), gain(bp(noise(0.05, 0.012), 400, 2), 0.25)),
    tek: () => mix(gain(bp(noise(0.14, 0.02), 2800, 3), 1), gain(sweep(0.14, 640, 610, 0.5, 0.035), 0.45)),
    ka: () => mix(gain(bp(noise(0.12, 0.016), 2400, 3), 0.7), gain(sweep(0.12, 590, 570, 0.5, 0.03), 0.35)),
    slap: () => mix(gain(bp(noise(0.2, 0.03), 1500, 1.5), 1), gain(sweep(0.2, 300, 280, 0.5, 0.05), 0.5)),
  },
  // the frame drum with jingles
  riq: {
    jingle: () => hp(mix(...[3800, 5200, 6900, 8800].map((f) => bp(noise(0.3, 0.07), f, 18))), 2500),
    doum: () => mix(sweep(0.4, 180, 150, 0.03, 0.12), gain(hp(mix(...[4200, 6100].map((f) => bp(noise(0.25, 0.05), f, 14))), 2500), 0.5)),
    tek: () => mix(gain(bp(noise(0.15, 0.02), 3000, 3), 0.8), gain(hp(mix(...[3800, 5200, 6900].map((f) => bp(noise(0.25, 0.06), f, 16))), 2500), 0.9)),
  },
};

// ---- write ---------------------------------------------------------------------------------------------
const wav = (x) => {
  const n = x.length, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767))), 44 + i * 2);
  return b;
};
const map = { _base: 'kits/' };
for (const [kit, sounds] of Object.entries(KITS)) {
  fs.mkdirSync(path.join(out, kit), { recursive: true });
  for (const [name, make] of Object.entries(sounds)) {
    seed = [...`${kit}_${name}`].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);   // per sound, so files are stable
    fs.writeFileSync(path.join(out, kit, `${name}.wav`), wav(fadeOut(norm(make()))));
    map[`${kit}_${name}`] = [`${kit}/${name}.wav`];
  }
}
// recordings kept as files (this script does not make them), CC0 1.0 so no credit is due: oud/*.wav: built from
// three single oud notes (G2, A2, C3) by hammondman on Freesound (sounds 172682, 172683, 172684), CC0 1.0. Each of
// the 11 points (every 3 semitones from c2 to eb4, plus the real g2) is one of those notes, retuned to within 1 cent
// (the recordings were up to 17 cents flat), repitched with its body resonance kept in place (a static EQ that
// undoes the resampling's formant shift), doubled as a real oud's double course (a second string 4 cents sharp, 2.5
// ms later), with the risha's soft low-mid knock (a 6-10 ms noise burst around 320 Hz), a gentle cut over 4 kHz and
// a dip at 2 kHz (no nasal twang), at -17 LUFS, peak under -1 dB, trimmed at -50 dB. The first build's synthesised
// bright pick read as a sitar and is gone. Nothing but the CC0 notes and synthesis: no CC0 or CC BY multi-note oud
// recording was found (Freesound's "Arabic Oud" pack is converted from a Yamaha synthesizer's factory sounds:
// unclear licence, not used). Built by scripts/make-oud.py (numpy/scipy) from the original notes (git: bb971578).
// Keyed by note: superdough repitches any note from the closest key, so no oud note in c2..d4 moves more than 1
// semitone (it was up to 14).
map.oud = Object.fromEntries(['c2', 'eb2', 'fs2', 'g2', 'a2', 'c3', 'eb3', 'fs3', 'a3', 'c4', 'eb4'].map((k) => [k, [`oud/${k}.wav`]]));
// Each was cut from its source, mixed to mono, trimmed (drums: from the hit to -50 dB; notes: one held note),
// retuned to the nearest semitone where it was off, faded in and out, and loudness-matched (drums peak at -1 dB like
// the kits above; notes about -17 LUFS, near the oud). bongo/high, low, mute.wav and conga/high, open, low,
// mute.wav: hits from the Versilian Community Sample Library (VCSL, CC0 1.0, github.com/sgossner/VCSL):
// BongoH_Hit1_v3_rr1, BongoL_Hit1_v3_rr1, BongoH_HitMuted1_v3_rr1; Quinto_HitN_v3_rr1 (high), Conga_HitN_v3_rr1
// (open), Tumba_HitN_v4_rr1 (low), Conga_HitFM_v2_rr1 (mute). VCSL's plain `bongo` and `conga` (every hit, picked
// with n) stay as they are. ney/a4, d5, a5, c6.wav: four notes of "Scale of Huzzam Makam" by ajaysm on Freesound
// (sound 194637), CC BY 4.0: credited on the Terms page (shared/src/soundPacks.ts, the kits' alsoCredit). voice/c4,
// d4, g4, db5.wav: a woman singing single sung syllables, by owstu on Freesound (sounds 628801, 628797, 628800,
// 555984), CC0 1.0. voice/ah, eh, ee, oh, oo.wav: a man singing each vowel on one note (A2), by antoinevg on
// Freesound (sounds 368728, 368727, 368726, 368725, 368729), CC0 1.0. Sung vowels and syllables, not words.
// words/<phrase>.wav (`voice_words`, picked with n in VOICE_WORDS order, shared/src/soundPacks.ts): short sung
// phrases by owstu, pack "Female Vocal Words" on Freesound (sounds 639858 hey, 639864 hey2, 639860 ohno, 639861 of,
// 639872 ofme, 639857 notmine, 639871 youknowjust, 639863 inthecorner, 639859 miracle, 639862 irreversible, 639870
// screen), CC0 1.0, from the public HQ previews. Trimmed at -50 dB, 5 ms fade in, cosine fade out, -17 LUFS, peak at
// most -1 dB, not retuned (each phrase moves in pitch).
for (const name of ['high', 'low', 'mute']) map[`bongo_${name}`] = [`bongo/${name}.wav`];
for (const name of ['high', 'open', 'low', 'mute']) map[`conga_${name}`] = [`conga/${name}.wav`];
map.ney = { a4: ['ney/a4.wav'], d5: ['ney/d5.wav'], a5: ['ney/a5.wav'], c6: ['ney/c6.wav'] };
map.voice = { c4: ['voice/c4.wav'], d4: ['voice/d4.wav'], g4: ['voice/g4.wav'], db5: ['voice/db5.wav'] };
for (const vowel of ['ah', 'eh', 'ee', 'oh', 'oo']) map[`voice_${vowel}`] = { a2: [`voice/${vowel}.wav`] };
map.voice_words = ['hey', 'hey2', 'ohno', 'of', 'ofme', 'notmine', 'youknowjust', 'inthecorner', 'miracle', 'irreversible', 'screen']
  .map((f) => `words/${f}.wav`);
// rain/rain.wav and rain/light.wav (`rain`, `rain_light`): seamless 10 s loops, played with .loop(1). rain: "Rain
// heavy 2 (rural)" by jmbphilmes on Freesound (sound 200272); rain_light: "Light Rain" by soundrecorder7 on
// Freesound (sound 167034); both CC0 1.0, from the public HQ previews. Built by scripts/make-rain.py: high-passed at
// 120 Hz, the steadiest stretch, its tail cross-faded into its head, rain at -17 LUFS and rain_light at -20, peak at
// most -1 dB.
map.rain = ['rain/rain.wav'];
map.rain_light = ['rain/light.wav'];
fs.writeFileSync(path.join(out, 'shawarma-kits.json'), `${JSON.stringify(map, null, 2)}\n`);
console.log(`wrote ${Object.keys(map).length - 1} sounds to ${out}`);
