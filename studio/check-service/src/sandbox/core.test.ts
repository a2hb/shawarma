import fs from 'node:fs';
import { expect, test } from 'vitest';
import { evaluateHeadless, MAX_NOTE_ROWS, noteRows } from './core.mjs';

test('evaluates strudel code in node and captures tempo + arrange', async () => {
  const r = await evaluateHeadless('setcpm(30)\narrange([2, s("bd sd")], [1, note("c e g").s("sine")])');
  expect(r.cps).toBe(0.5);
  expect(r.arrangeWeights).toEqual([2, 1]);
  const haps = r.pattern.queryArc(0, 3).filter((h: any) => h.hasOnset());
  expect(haps.length).toBe(2 * 2 + 3);
});

test('slider() works headless and returns its default value', async () => {
  const r = await evaluateHeadless('const L = slider(0.5, 0, 1)\ns("bd").gain(L)');
  expect(r.pattern.queryArc(0, 1)[0].value.gain).toBe(0.5);
});

// glide (studio/shared/src/glide.mjs, Shawarma's own): each note slides in from the note before it, through
// superdough's pitch envelope (penv in semitones, pattack in seconds)
test('.glide(t): each note starts at the previous note and slides to its own over t seconds', async () => {
  const r = await evaluateHeadless('note("c3 e3 g3 g3").s("sawtooth").glide(.1)');
  const at = (c: number) => r.pattern.queryArc(c, c + 1).filter((h: any) => h.hasOnset()).map((h: any) => h.value);
  const first = at(0);
  expect(first[0].penv).toBeUndefined();   // nothing before the first note
  expect(first[1]).toMatchObject({ penv: 4, pattack: 0.1, psustain: 1 });   // c3 -> e3
  expect(first[2]).toMatchObject({ penv: 3, pattack: 0.1 });   // e3 -> g3
  expect(first[3].penv).toBeUndefined();   // the same note again: no slide
  expect(at(1)[0]).toMatchObject({ penv: -7, pattack: 0.1 });   // across the cycle: g3 -> c3
  // a small query window (as the scheduler asks) gives the same answer
  const mid = r.pattern.queryArc(1.25, 1.3).filter((h: any) => h.hasOnset()).map((h: any) => h.value);
  expect(mid[0]).toMatchObject({ penv: 4 });
});

test('.glide: patterned time, numbers and n with a scale; 0 is off; a pitch envelope set by hand wins', async () => {
  const r = await evaluateHeadless('n("0 2").scale("C:major").s("triangle").glide("<.2 0>")');
  const v = (c: number) => r.pattern.queryArc(c, c + 1).filter((h: any) => h.hasOnset()).map((h: any) => h.value);
  expect(v(0)[1]).toMatchObject({ penv: 4, pattack: 0.2 });
  expect(v(1)[1].penv).toBeUndefined();
  const n = await evaluateHeadless('note("60 67").glide(.05)');
  expect(n.pattern.queryArc(0, 1)[1].value).toMatchObject({ penv: 7, pattack: 0.05 });
  const own = await evaluateHeadless('note("c3 e3").set({ penv: 12 }).glide(.1)');
  expect(own.pattern.queryArc(0, 1).map((h: any) => h.value.penv)).toEqual([12, 12]);
  const drums = await evaluateHeadless('s("bd sd").glide(.1)');
  expect(drums.pattern.queryArc(0, 1).map((h: any) => h.value.penv)).toEqual([undefined, undefined]);
});

// the parts pack's MIDI file (server/src/render/partsPack.ts): each note with its key, its length and its sound
test('noteRows: every note with its key as a MIDI number, its length, its sound and how loud it is', async () => {
  const r = await noteRows('setcpm(30)\nstack(note("c3 e3").s("sawtooth").gain(.5), s("bd ~ sd ~").bank("808"), n("0 2").scale("C:minor").s("piano"), note(60.5).s("sine"), freq(440).s("triangle"))', 0, 1);
  expect(r.cps).toBe(0.5);
  expect(r.clipped).toBe(false);
  const of = (sound: string) => r.notes.filter((n) => n[3] === sound);
  expect(of('sawtooth')).toEqual([[0, 0.5, 48, 'sawtooth', 0.5], [0.5, 1, 52, 'sawtooth', 0.5]]);   // c3 = 48, as the engine counts
  expect(of('bd')).toEqual([[0, 0.25, null, 'bd', 1]]);
  expect(of('sd')).toEqual([[0.5, 0.75, null, 'sd', 1]]);
  expect(of('piano').map((n) => n[2])).toEqual([48, 51]);    // scale degrees 0 and 2 of C minor: c3, eb3
  expect(of('sine')[0][2]).toBe(60.5);                       // between two keys: said as it is
  expect(of('triangle')[0][2]).toBe(69);                     // 440 Hz
  expect(r.notes.map((n) => n[0])).toEqual([...r.notes.map((n) => n[0])].sort((a, b) => a - b));
});

test('noteRows: a muted part gives no notes, a note at no volume is left out, and only notes that start in the window count', async () => {
  expect((await noteRows('const a = silence\nconst b = note("c e").s("piano")\nstack(a, b)', 0, 2)).notes).toHaveLength(4);
  expect((await noteRows('note("c e").s("piano").gain("<1 0>")', 0, 2)).notes).toHaveLength(2);
  const long = await noteRows('note("c").s("piano").slow(4)', 1, 3);
  expect(long.notes).toEqual([]);   // its one note starts at cycle 0
  expect((await noteRows('note("c").s("piano").slow(4)', 0, 1)).notes).toEqual([[0, 4, 48, 'piano', 1]]);
});

test('noteRows says so when a limit cut the listing short', async () => {
  const r = await noteRows('s("hh*64")', 0, 400);
  expect(r.clipped).toBe(true);
  expect(r.notes.length).toBe(MAX_NOTE_ROWS);
});

// The notes the engine plays, compared before and after the edit, show the drift.
test('harmonyDrift on the engine\'s own notes: "slower oud" as .slow(2) drifts off the 8-bar chord cycle', async () => {
  const { harmonyDrift } = await import('../../../shared/src/harmony.mjs');
  const read = (n: string) => fs.readFileSync(new URL(`../../fixtures/${n}`, import.meta.url), 'utf8');
  const weights = [8, 16, 16, 8];
  let at = 0;
  const sections = weights.map((cycles) => { const s = { start: at, cycles }; at += cycles; return s; });
  const before = await noteRows(read('oud-line.strudel.js'), 0, at);
  const after = await noteRows(read('oud-line-slowed.strudel.js'), 0, at);
  const drift = harmonyDrift(before.notes, after.notes, sections);
  expect(drift.length).toBe(2);
  expect(drift.every((d) => /oud repeats every 16 bars/.test(d.message))).toBe(true);
  const total = (k: 'before' | 'after') => drift.reduce((n, d) => n + d[k], 0);
  expect(total('before')).toBe(32);
  expect(total('after')).toBe(0);
});
