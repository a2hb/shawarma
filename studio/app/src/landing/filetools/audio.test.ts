// The file tools' audio rules (loop, length, loudness): measured on made-up sounds whose answers are known.
import { describe, expect, test } from 'vitest';
import { LoudnessMeter } from '@shawarma/shared/src/loudness';
import { checkSeam, fixLoop, joinFade, quietCut, suggest, trimSilence, type Audio } from './loop';
import { loudParts, readRate, readWav, wavParts } from './wav';
import { features, bestJoin, lineUp } from './features';
import { planLength, renderPlan, LENGTH_MAX_SECONDS } from './length';
import { bringTo, measure } from './level';
import { zip } from './zip';

const RATE = 44100;
const make = (seconds: number, f: (t: number, i: number) => number, rate = RATE): Audio => {
  const x = new Float32Array(Math.round(seconds * rate));
  for (let i = 0; i < x.length; i++) x[i] = f(i / rate, i);
  return { rate, ch: [x, x.slice()] };
};
const sine = (hz: number, g = 0.5) => (t: number) => g * Math.sin(2 * Math.PI * hz * t);
const top = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const join = (parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
/** A tune of plucked notes, one every `beat` seconds, repeating every `notes.length` beats. */
const NOTES = [220, 330, 277, 440, 247, 370, 294, 494, 208, 311, 262, 415, 233, 349, 392, 523];
const tune = (beat = 0.5, notes = NOTES) => (t: number) => { const n = Math.floor(t / beat); const u = t - n * beat; return 0.4 * Math.exp(-5 * u) * Math.sin(2 * Math.PI * notes[n % notes.length] * u); };

describe('the seam: what is heard where the end meets the start', () => {
  test('whole turns of a tone: clean', () => {
    const a = make(1, sine(441));
    expect(checkSeam(a, 0, a.ch[0].length)).toMatchObject({ verdict: 'clean' });
    expect(checkSeam(a, 0, a.ch[0].length).silenceMs).toBeLessThan(0.1);
  });
  test('a quarter turn too much: a click, with its size', () => {
    const a = make(1 + 1 / 441 / 4, sine(441));
    const s = checkSeam(a, 0, a.ch[0].length);
    expect(s.verdict).toBe('click');
    expect(s.jump).toBeGreaterThan(0.4);
  });
  test('silence at both ends (an MP3\'s padding): a gap, in milliseconds', () => {
    const a = make(1.05, (t) => (t < 0.02 || t >= 1.02 ? 0 : sine(441)(t - 0.02)));
    const s = checkSeam(a, 0, a.ch[0].length);
    expect(s.verdict).toBe('gap');
    expect(s.silenceMs).toBeGreaterThan(47);
    expect(s.silenceMs).toBeLessThan(53);
  });
  test('a fade at the end: the track ends, it does not loop', () => {
    const a = make(4, (t) => sine(441)(t) * (t > 2.5 ? Math.max(0.002, (4 - t) / 1.5) : 1));
    expect(checkSeam(a, 0, a.ch[0].length).verdict).toBe('ends');
  });
  test('all silence is not called a clean loop', () => {
    const a = make(1, () => 0);
    expect(checkSeam(a, 0, a.ch[0].length).verdict).toBe('silent');
  });
});

describe('the fixes', () => {
  test('silence at the ends is cut off, and nothing else', () => {
    const a = make(1.05, (t) => (t < 0.02 || t >= 1.02 ? 0 : sine(441)(t - 0.02)));
    const { start, end } = trimSilence(a);
    expect(Math.abs(start / RATE - 0.02)).toBeLessThan(0.001);
    expect(Math.abs(end / RATE - 1.02)).toBeLessThan(0.001);
    expect(checkSeam(a, start, end).verdict).toBe('clean');
  });
  test('a cut at a quiet point: a click becomes clean, the length moves under 10 ms each side', () => {
    const a = make(1 + 1 / 441 / 4, sine(441));
    const n = a.ch[0].length;
    const c = quietCut(a, 0, n);
    expect(checkSeam(a, c.start, c.end).verdict).toBe('clean');
    expect(Math.abs(c.start) + Math.abs(n - c.end)).toBeLessThan(0.02 * RATE);
  });
  test('a crossfade with sound before the loop keeps the exact length, so the beat stays', () => {
    const a = make(3, sine(441.7));
    const [s, e] = [RATE, 2 * RATE + 25];
    const r = joinFade(a, s, e, 50);
    expect(r.shorter).toBe(0);
    expect(r.ch[0].length).toBe(e - s);
    expect(checkSeam({ rate: RATE, ch: r.ch }, 0, r.ch[0].length).verdict).toBe('clean');
  });
  test('a crossfade with sound only after the loop keeps the exact length too', () => {
    const a = make(3, sine(441.7));
    const r = joinFade(a, 0, RATE + 25, 50);
    expect(r.shorter).toBe(0);
    expect(r.ch[0].length).toBe(RATE + 25);
    expect(checkSeam({ rate: RATE, ch: r.ch }, 0, r.ch[0].length).verdict).toBe('clean');
  });
  test('a crossfade of the whole file has no spare sound: it says how much shorter it gets', () => {
    const a = make(1 + 1 / 441 / 4, sine(441));
    const n = a.ch[0].length;
    const r = joinFade(a, 0, n, 50);
    expect(r.shorter).toBe(Math.round(0.05 * RATE));
    expect(r.ch[0].length).toBe(n - r.shorter);
    expect(checkSeam({ rate: RATE, ch: r.ch }, 0, r.ch[0].length).verdict).toBe('clean');
  });
  test('a crossfade never makes the sound louder than it was', () => {
    const a = make(3, sine(441, 0.9));
    const r = joinFade(a, RATE, 2 * RATE, 200);
    expect(top(r.ch[0])).toBeLessThan(0.93);
  });
});

describe('what the tool suggests', () => {
  const none = () => null;
  test('the lightest fix that is clean', () => {
    const len = (a: Audio) => a.ch[0].length;
    const clean = make(1, sine(441));
    expect(suggest(clean, none)).toEqual({ start: 0, end: len(clean), fix: 'as-is' });
    const padded = suggest(make(1.05, (t) => (t < 0.02 || t >= 1.02 ? 0 : sine(441)(t - 0.02))), none);
    expect(padded.fix).toBe('as-is');
    expect(padded.start).toBeGreaterThan(800);
    expect(suggest(make(1 + 1 / 441 / 4, sine(441)), none).fix).toBe('quiet');
  });
  test('a rest in the beat is not cut away', () => {
    const a = make(2, (t) => (t < 1.7 ? sine(441)(t) : 0));
    const s = suggest(a, none);
    expect([s.start, s.end, s.fix]).toEqual([0, a.ch[0].length, 'as-is']);
  });
  test('a track that fades out loops between its two most alike places', () => {
    const t = tune();
    const a = make(24, (x) => t(x) * (x > 20 ? Math.max(0, (24 - x) / 4) : 1));
    const f = features(a);
    const s = suggest(a, () => { const j = bestJoin(f, 4, 22); return j && lineUp(a, f, j); });
    expect(s.fix).toBe('fade');
    expect(((s.end - s.start) / RATE) % 8).toBeCloseTo(0, 1);
    const r = fixLoop(a, s.start, s.end, s.fix, 40);
    expect(r.seam.verdict).toBe('clean');
    expect(r.shorter).toBe(0);
  });
  test('the opening can stay only where the loop\'s start is untouched', () => {
    const a = make(4, sine(441.7));
    expect(fixLoop(a, RATE, 3 * RATE, 'fade', 40).intro).toBe(true);
    expect(fixLoop(a, 0, 3 * RATE, 'fade', 40).intro).toBe(false);
  });
});

describe('WAV files', () => {
  test('what is written is read back, with its loop points', () => {
    const a = make(0.5, sine(300));
    const bytes = join(wavParts(a.ch, RATE, { start: 100, end: 20000 }));
    const r = readWav(bytes)!;
    expect(r.rate).toBe(RATE);
    expect(r.ch).toHaveLength(2);
    expect(r.ch[0].length).toBe(a.ch[0].length);
    expect(Math.max(...r.ch[0].map((v, i) => Math.abs(v - a.ch[0][i])))).toBeLessThan(1 / 32000);
    expect(r.loop).toEqual({ start: 100, end: 20000 });
    // the sizes in the header are the file's
    expect(new DataView(bytes.buffer).getUint32(4, true)).toBe(bytes.length - 8);
  });
  test('24-bit and float files are read', () => {
    const header = (bits: number, fmt: number, data: Uint8Array) => {
      const b = new Uint8Array(44 + data.length); const v = new DataView(b.buffer);
      b.set([82, 73, 70, 70], 0); v.setUint32(4, b.length - 8, true); b.set([87, 65, 86, 69, 102, 109, 116, 32], 8);
      v.setUint32(16, 16, true); v.setUint16(20, fmt, true); v.setUint16(22, 1, true); v.setUint32(24, 48000, true);
      v.setUint32(28, 48000 * (bits / 8), true); v.setUint16(32, bits / 8, true); v.setUint16(34, bits, true);
      b.set([100, 97, 116, 97], 36); v.setUint32(40, data.length, true); b.set(data, 44); return b;
    };
    expect(readWav(header(24, 1, new Uint8Array([0, 0, 64, 0, 0, 192])))!.ch[0]).toEqual(new Float32Array([0.5, -0.5]));
    expect(readWav(header(32, 3, new Uint8Array(new Float32Array([0.25, -0.75]).buffer)))!.ch[0]).toEqual(new Float32Array([0.25, -0.75]));
    expect(readWav(new Uint8Array([1, 2, 3]))).toBeNull();
    // a header that promises more than the file holds gives what is there
    const cut = header(24, 1, new Uint8Array([0, 0, 64, 0, 0, 192])); new DataView(cut.buffer).setUint32(40, 9999, true);
    expect(readWav(cut)!.ch[0].length).toBe(2);
  });
  test('the sample rate is read from the file, so nothing is resampled on the way in', () => {
    const wav = join(wavParts([new Float32Array(10)], 22050));
    expect(readRate(wav)).toBe(22050);
    expect(readRate(new Uint8Array([0xff, 0xfb, 0x90, 0x00]))).toBe(44100);   // MPEG 1 layer 3
    expect(readRate(new Uint8Array([0xff, 0xfb, 0x94, 0x00]))).toBe(48000);
    const id3 = new Uint8Array(40); id3.set([73, 68, 51, 3, 0, 0, 0, 0, 0, 10]); id3.set([0xff, 0xfb, 0x94, 0], 20);
    expect(readRate(id3)).toBe(48000);
    const ogg = new Uint8Array(60); ogg.set([79, 103, 103, 83]); ogg[26] = 1; ogg.set([1, 118, 111, 114, 98, 105, 115], 28); new DataView(ogg.buffer).setUint32(40, 32000, true);
    expect(readRate(ogg)).toBe(32000);
    expect(readRate(new Uint8Array([1, 2, 3, 4]))).toBeNull();
  });
  test('loudParts: the shape for the waveform', () => {
    const w = loudParts(make(1, (t) => (t < 0.5 ? 0 : 0.8)), 10);
    expect(w).toHaveLength(10);
    expect(w[0]).toBe(0); expect(w[9]).toBeCloseTo(0.8);
  });
});

describe('longer and shorter', () => {
  const song = make(24, tune());   // 3 turns of an 8 s tune
  const f = features(song);
  test('finds that the tune repeats every 8 seconds', () => {
    const j = bestJoin(f, 6, 10)!;
    expect(Math.abs(j.lag / f.fps - 8)).toBeLessThan(0.11);
    expect(j.score).toBeGreaterThan(0.95);
  });
  test('longer with its own ending: whole turns are added, and the end is the track\'s own', () => {
    const p = planLength(song, f, 40, 'own');
    expect(Math.abs(p.seconds - 40)).toBeLessThan(1.5);
    expect(p.pieces.at(-1)!.to).toBe(song.ch[0].length);
    expect(p.pieces[0].from).toBe(0);
    for (let i = 1; i < p.pieces.length; i++) {
      const lag = (p.pieces[i - 1].to - p.pieces[i].from) / RATE;
      expect(Math.abs(lag / 8 - Math.round(lag / 8)) * 8).toBeLessThan(0.02);
    }
  });
  test('shorter with its own ending: whole turns are taken out', () => {
    const p = planLength(song, f, 16, 'own');
    expect(Math.abs(p.seconds - 16)).toBeLessThan(0.1);
    expect(p.pieces).toHaveLength(2);
    expect(p.pieces[1].to).toBe(song.ch[0].length);
  });
  test('with a fade the length is exact, to the sample, longer or shorter', () => {
    for (const target of [10, 30, 61.5, 600]) {
      const p = planLength(song, f, target, 'fade');
      let n = 0; let last = 1;
      for (const part of renderPlan(song, p)) { n += part[0].length; last = part[0].at(-1)!; }
      expect(n, `${target}`).toBe(Math.round(target * RATE));
      expect(Math.abs(last)).toBeLessThan(0.001);
    }
  });
  test('the joins do not click', () => {
    const p = planLength(song, f, 40, 'own');
    const x = [...renderPlan(song, p)].flatMap((part) => [part[0]]);
    let worst = 0; let before = 0;
    for (const part of x) for (const v of part) { worst = Math.max(worst, Math.abs(v - before)); before = v; }
    let own = 0; for (let i = 1; i < song.ch[0].length; i++) own = Math.max(own, Math.abs(song.ch[0][i] - song.ch[0][i - 1]));
    expect(worst).toBeLessThan(own * 1.6);
  });
  test('a very short file is repeated whole; an hour is the most', () => {
    const blip = make(1, sine(440));
    const p = planLength(blip, features(blip), 5, 'fade');
    expect(p.seconds).toBe(5);
    expect(LENGTH_MAX_SECONDS).toBe(3600);
    expect(planLength(blip, features(blip), 99999, 'fade').seconds).toBe(3600);
  });
});

describe('loudness', () => {
  test('a full-scale 997 Hz tone in both channels reads 0 LUFS (BS.1770\'s own check)', () => {
    const m = measure(make(5, sine(997, 1)));
    expect(m.lufs).toBeCloseTo(0, 1);
    expect(m.peakDb).toBeGreaterThan(-0.1);
  });
  test('peaks between the samples are found', () => {
    // a tone at a quarter of the rate, 45 degrees off: its samples are 3 dB under its real top
    const m = measure(make(1, (_t, i) => 0.5 * Math.sin((Math.PI / 2) * i + Math.PI / 4)));
    expect(m.peakDb).toBeGreaterThan(-6.4);
    expect(m.peakDb).toBeLessThan(-5.7);
  });
  test('brought to a level: it measures that level, and no peak passes the ceiling', () => {
    const quiet = make(4, sine(500, 0.05));
    const r = bringTo(quiet, -16);
    const m = new LoudnessMeter(RATE); m.push(r.ch);
    expect(m.integrated()).toBeCloseTo(-16, 0);
    expect(r.ch[0].length).toBe(quiet.ch[0].length);
    const spiky = make(4, (t) => (t % 0.5 < 0.01 ? 0.9 : 0.02) * Math.sin(2 * Math.PI * 300 * t));
    const up = bringTo(spiky, -14);
    expect(top(up.ch[0])).toBeLessThanOrEqual(10 ** (-1 / 20) + 1e-6);
    expect(up.turnedDown).toBe(true);
  });
  test('silence stays silence', () => {
    const s = make(1, () => 0);
    expect(measure(s).lufs).toBe(-Infinity);
    expect(top(bringTo(s, -14).ch[0])).toBe(0);
  });
});

test('the zip: a name in Arabic, sizes and checksums a reader accepts', () => {
  const z = join(zip([{ name: 'a.txt', parts: [new TextEncoder().encode('hello '), new TextEncoder().encode('world')] }, { name: 'لحن.wav', parts: [new Uint8Array(3)] }]));
  const v = new DataView(z.buffer);
  expect(v.getUint32(0, true)).toBe(0x04034b50);
  expect(v.getUint32(14, true)).toBe(0x0d4a1185);   // CRC-32 of "hello world"
  expect(v.getUint32(18, true)).toBe(11);
  expect(v.getUint16(6, true) & 0x800).toBe(0x800);
  expect(v.getUint32(z.length - 22, true)).toBe(0x06054b50);
  expect(v.getUint16(z.length - 22 + 10, true)).toBe(2);
});
