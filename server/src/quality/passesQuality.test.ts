// The one decision about a machine's track: what passes, what is dropped and with which words, and what the render's own
// sound (the assistant's "listen", run on the worker's PCM) adds to it.
import { expect, test } from 'vitest';
import { listenWith } from '../daily/machine';
import type { RenderFn } from '../render';
import type { Rating } from '../rate';
import { judge, passesQuality, reasonLine, type QualityChecks } from './passesQuality';

/** A measured rating (rate/score.ts): 9.4, or what `over` says. */
const rating = (over: Partial<Rating> = {}): Rating => ({ scores: { fit: null, harmony: 10, rhythm: 10, arrangement: 9, mix: 9, loop: null, variety: 9, technical: 10 }, total: 9.4, blocking: [], reasons: [], judged: false, ...over });
const GOOD: QualityChecks = {
  code: { ok: true }, length: { ok: true, seconds: 32 }, silence: { ok: true }, clash: { ok: true }, render: { ok: true }, loudness: { ok: true, peakDb: -6 },
  rating: rating(), similar: { ok: true, score: 0.2 },
};
const say = async (over: Partial<QualityChecks>) => passesQuality({ kind: 'daily', code: 's("bd")', checks: { ...GOOD, ...over } });

test('a track that passes every check passes, with no reason and the rating as its score', async () => {
  expect(await say({})).toEqual({ ok: true, reasons: [], score: 9.4 });
  // a loop has no rating (one part alone): its checks only pass or fail
  expect(await say({ rating: undefined })).toEqual({ ok: true, reasons: [], score: null });
});

test('each failed check drops the track with its reason in plain words', async () => {
  const cases: [Partial<QualityChecks>, RegExp][] = [
    [{ code: { ok: false, why: 'x is not defined' } }, /^It does not play: x is not defined$/],
    [{ length: { ok: false, seconds: 4 } }, /length is out of bounds \(4 s\)/],
    [{ silence: { ok: false } }, /A part is silent/],
    [{ clash: { ok: false, why: 'oud and bass' } }, /Notes or hits clash: oud and bass/],
    [{ render: { ok: false, why: 'missing sounds: oud' } }, /The render failed: missing sounds: oud/],
    [{ loudness: { ok: false } }, /too quiet/],
    [{ rating: rating({ total: 6.2, reasons: [{ dimension: 'mix', points: 4, says: 'too much bass' }] }) }, /^It is rated 6\.2 of 10: too much bass$/],
    [{ rating: rating({ blocking: ['line 3 is written but never heard'] }) }, /^It has a fault: line 3 is written but never heard$/],
    [{ rating: null }, /^It was not rated$/],
    [{ similar: { ok: false, score: 0.97, to: 'Lantern walk' } }, /nearly the same as another track: Lantern walk/],
    [{ licence: { ok: false, refused: ['ney'] } }, /a sound it may not: ney/],
    [{ join: { ok: false, jump: 0.8, step: 0.01 } }, /clicks where it repeats/],
  ];
  for (const [over, words] of cases) {
    const v = await say(over);
    expect(v.ok).toBe(false);
    expect(v.reasons).toHaveLength(1);
    expect(v.reasons[0]).toMatch(words);
  }
});

test('a track nothing has heard is never public', async () => {
  const v = await say({ render: { ok: null }, loudness: { ok: null }, rating: null });
  expect(v).toEqual({ ok: false, reasons: ['It was not rendered, so nothing heard it'], score: null });
});

test('an Arabic track stays inside its maqam: outside notes, much clashing or a check that did not run drop it', async () => {
  const picks = { maqam: 'bayati' as const, rhythm: 'maqsum' as const, lead: 'oud' as const };
  const used = { lead: true, rhythm: true };
  const check = { notes: 32, outside: [], complete: true };
  expect((await say({ arabic: { picks, used, check } })).ok).toBe(true);
  expect((await say({ arabic: { picks, used, check: { ...check, clash: 0.05 } } })).ok).toBe(true);
  expect((await say({ arabic: { picks, used, check: { ...check, outside: [4] } } })).reasons).toEqual(['It has notes outside its maqam']);
  expect((await say({ arabic: { picks, used, check: { ...check, clash: 0.4 } } })).reasons).toEqual(['Its maqam notes clash when they play together']);
  expect((await say({ arabic: { picks, used: null, check: null } })).reasons).toEqual(['The maqam check did not run']);
  // a rhythm alone has no maqam to check
  expect((await say({ arabic: { picks: { rhythm: 'maqsum' }, used: null, check: null } })).ok).toBe(true);
});

test('a judge that cannot answer drops the track, never publishes it; the reasons fit the row\'s one line', async () => {
  const v = await judge(async () => { throw new Error('the rating service is down'); }, { kind: 'daily', code: 'x', checks: GOOD });
  expect(v).toEqual({ ok: false, reasons: ['The quality check did not run: the rating service is down'], score: null });
  expect(reasonLine({ ok: false, reasons: ['a\nb', 'x'.repeat(400)], score: null })).toHaveLength(200);
  expect(reasonLine({ ok: false, reasons: ['a\nb', 'c'], score: null })).toBe('a b; c');
});

/** A render worker that plays `f` (both channels), in pieces that end inside a frame. */
const worker = (seconds: number, f: (t: number) => number): RenderFn => async (_req, o) => {
  const frames = Math.round(seconds * 48000);
  const pcm = Buffer.alloc(frames * 8);
  for (let i = 0; i < frames; i++) { const v = f(i / 48000); pcm.writeFloatLE(v, i * 8); pcm.writeFloatLE(v, i * 8 + 4); }
  for (let at = 0; at < pcm.length; at += 70_001) o.onPcm(pcm.subarray(at, at + 70_001));
  return { sampleRate: 48000, frames, seconds, cps: 0.5, truncated: false, missing: [] };
};
const sine = (hz: number, amp: number) => (t: number) => amp * Math.sin(2 * Math.PI * hz * t);

test('the render is heard as a person\'s listen would hear it: peak, loudness and bands from the worker\'s PCM', async () => {
  const heard = await listenWith(worker(2, (t) => sine(80, 0.3)(t) + sine(1000, 0.2)(t)))('x', 2);
  expect(heard.peak).toBeGreaterThan(0.4);
  expect(heard.audio!.peakDb).toBeCloseTo(20 * Math.log10(heard.peak), 1);
  expect(heard.audio!.tone.bands.bass).toBeGreaterThan(0.4);
  expect(heard.audio!.tone.bands.mid).toBeGreaterThan(0.1);
  // per section, where the track has them; a section past what was played is left out
  const parts = await listenWith(worker(2, (t) => (t < 1 ? sine(80, 0.4)(t) : sine(1000, 0.1)(t))))('x', 2, undefined, [
    { label: 'low', startSec: 0, endSec: 1 } as never, { label: 'high', startSec: 1, endSec: 2 } as never, { label: 'later', startSec: 2, endSec: 4 } as never]);
  expect(parts.audio!.sections.map((s) => s.label)).toEqual(['low', 'high']);
  expect(parts.audio!.sections[0].tone.bands.bass).toBeGreaterThan(parts.audio!.sections[1].tone.bands.bass);
});
