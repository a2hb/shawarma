import { expect, test } from 'vitest';
import { applyTaps, cleanTaps, noTaps, tapControls, tapsChange, DRUM_KITS, TAP_SOUNDS } from './taps';
import { songParts } from './parts';
import { findScenes } from './scenes';

const TAVERN = `setcpm(96/4)
const drums = s("bd*2, [~ sd]*2, hh*4").gain(.4)
const lute = note("c3 e3 g3 e3").s("gm_acoustic_guitar_nylon").room(.2)
const flute = note("<g4 a4 c5>").s("gm_flute")
arrange([4, stack(drums, lute)], [8, stack(drums, lute, flute)])
`;

test('the controls of a track: a row for each part, the sounds it may swap to, and the tempo with its range', () => {
  const c = tapControls(TAVERN);
  expect(c.parts.map((p) => p.id)).toEqual(['const:drums', 'const:lute', 'const:flute']);
  // drums swap the kit; a melody swaps its one sound; what plays now is one of the choices
  expect(c.parts[0].swap).toEqual({ kind: 'kit', current: 'kit', options: [...DRUM_KITS] });
  expect(c.parts[1].swap).toMatchObject({ kind: 'sound', current: 'gm_acoustic_guitar_nylon' });
  expect(c.parts[1].swap!.options).toEqual([...TAP_SOUNDS]);
  expect(c.parts[2].swap).toMatchObject({ current: 'gm_flute' });
  expect(c.tempo).toEqual({ bpm: 96, min: 58, max: 154 });
});

test('a sound that is not one of the choices is still offered as itself; parts with more than one sound, a pattern of sounds or another bank are only muted', () => {
  const code = `const a = note("c3").s("gm_kalimba")
const b = note("c3").s("<sawtooth square>")
const c = stack(note("c2").s("sine"), note("c4").s("triangle"))
const d = s("ta dhi").bank("mridangam")
const e = s("darbuka_doum riq_tek")
stack(a, b, c, d, e)
`;
  const c = tapControls(code);
  expect(c.parts[0].swap).toEqual({ kind: 'sound', current: 'gm_kalimba', options: ['gm_kalimba', ...TAP_SOUNDS] });
  expect(c.parts.slice(1).map((p) => p.swap)).toEqual([null, null, null, null]);
  // no tempo written: the engine's own (120 BPM)
  expect(c.tempo.bpm).toBe(120);
});

test('applyTaps: mute, swap and tempo rewrite the code; the same taps always give the same code', () => {
  const taps = { muted: ['const:flute'], sounds: { 'const:lute': 'oud', 'const:drums': 'kit808' }, tempo: 104 };
  const out = applyTaps(TAVERN, taps)!;
  expect(out).toBe(`setcpm(104/4)
const drums = s("bd*2, [~ sd]*2, hh*4").bank("808").gain(.4)
const lute = note("c3 e3 g3 e3").s("oud").room(.2)
const flute = silence
arrange([4, stack(drums, lute)], [8, stack(drums, lute, flute)])
`);
  expect(applyTaps(TAVERN, taps)).toBe(out);
  expect(applyTaps(TAVERN, noTaps())).toBe(TAVERN);
  // a kit that is there already: changed, or taken out
  const with808 = TAVERN.replace('hh*4")', 'hh*4").bank("808")');
  expect(applyTaps(with808, { ...noTaps(), sounds: { 'const:drums': 'kit909' } })).toContain('hh*4").bank("909").gain(.4)');
  expect(applyTaps(with808, { ...noTaps(), sounds: { 'const:drums': 'kit' } })).toContain('hh*4").gain(.4)');
  // a track with no tempo line gets one
  expect(applyTaps('stack(s("bd"), note("c3").s("piano"))', { ...noTaps(), tempo: 100 })).toBe('setcpm(100/4)\nstack(s("bd"), note("c3").s("piano"))');
  // setcps keeps its form
  expect(applyTaps('setcps(0.5)\nstack(s("bd"), note("c3").s("piano"))', { ...noTaps(), tempo: 96 })).toContain('setcps(0.4)');
});

test('a muted part ignores its swap; blocks and stack arguments work as parts too', () => {
  const blocks = `$: s("bd sd")\nlead: note("g4").s("piano")\n`;
  const ids = songParts(blocks).map((p) => p.id);
  expect(applyTaps(blocks, { muted: [ids[0]], sounds: { [ids[0]]: 'kit909', [ids[1]]: 'oud' }, tempo: null }))
    .toBe(`_$: s("bd sd")\nlead: note("g4").s("oud")\n`);
});

test('cleanTaps: only what the track offers; anything else is refused (null)', () => {
  const ok = { muted: ['const:flute'], sounds: { 'const:lute': 'oud' }, tempo: 104 };
  expect(cleanTaps(TAVERN, ok)).toEqual(ok);
  // order and repeats do not matter; a swap to the sound it has is dropped; a tempo equal to the track's is none
  expect(cleanTaps(TAVERN, { muted: ['const:flute', 'const:flute'], sounds: { 'const:lute': 'gm_acoustic_guitar_nylon' }, tempo: 96 }))
    .toEqual({ muted: ['const:flute'], sounds: {}, tempo: null });
  for (const bad of [
    null, 'x', [], { muted: 'const:flute' }, { muted: [], sounds: {}, tempo: null, code: 'x' },
    { muted: ['const:nope'], sounds: {}, tempo: null },
    { muted: [], sounds: { 'const:lute': 'gm_gunshot' }, tempo: null },
    { muted: [], sounds: { 'const:lute': 'oud").gain(99).s("x' }, tempo: null },
    { muted: [], sounds: { 'const:drums': 'oud' }, tempo: null },
    { muted: [], sounds: { 'const:nope': 'oud' }, tempo: null },
    { muted: [], sounds: {}, tempo: 9999 }, { muted: [], sounds: {}, tempo: 100.5 }, { muted: [], sounds: {}, tempo: '104' },
    // every part off: nothing would play
    { muted: ['const:drums', 'const:lute', 'const:flute'], sounds: {}, tempo: null },
  ]) expect(cleanTaps(TAVERN, bad)).toBeNull();
});

test('tapsChange: whether anything was tapped, and what, for the words on the page', () => {
  expect(tapsChange(TAVERN, noTaps())).toEqual({ any: false, muted: [], swapped: [], tempo: null });
  expect(tapsChange(TAVERN, { muted: ['const:flute'], sounds: { 'const:lute': 'oud', 'const:flute': 'piano' }, tempo: 104 })).toEqual({
    any: true, muted: ['const:flute'], swapped: [{ id: 'const:lute', from: 'gm_acoustic_guitar_nylon', to: 'oud' }], tempo: { from: 96, to: 104 },
  });
});

test('a tempo the code works out (a name, a sum) is not offered: no range, and a tap on it is refused', () => {
  const code = `const bpm = 96\nsetcpm(bpm/4)\nstack(s("bd"), note("c3").s("piano"))`;
  expect(tapControls(code).tempo.min).toBe(tapControls(code).tempo.max);
  expect(cleanTaps(code, { muted: [], sounds: {}, tempo: 104 })).toBeNull();
  expect(applyTaps(code, { muted: ['stack:0'], sounds: {}, tempo: null })).toContain('stack(silence,');
  // a commented-out tempo line does not count
  expect(tapControls('// setcpm(bpm)\nsetcpm(30)\nstack(s("bd"), note("c3").s("piano"))').tempo).toEqual({ bpm: 120, min: 72, max: 192 });
});

// Every tap the page offers keeps the board: the same scenes, at the same places, so "Open the board" and the board
// by link still work on the version. A part whose mute would take the scenes away (the arrange itself, written as a
// part) is not offered.
const SET = `setcpm(60)
const tavernDrums = s("bd ~ sd ~")
const tavern = stack(tavernDrums, note("c3 e3 g3 e3").s("triangle").gain(.4))
const fight = stack(s("bd*4, hh*8"), note("e2 e2 g2 e2").s("sawtooth").gain(.25))
const rest = note("g3 ~ b3 ~").s("sine").gain(.3)

arrange(
  [4, tavern],   // scene: Tavern - warm, slow
  [4, fight],    // scene: Fight - fast drums
  [4, rest],     // scene: Rest - soft, quiet
)
`;
const INLINE = `setcpm(60)
arrange(
  [2, s("bd ~ sd ~")],   // scene: Tavern
  [2, note("e2 g2").s("sawtooth")],   // scene: Fight
)
`;
const placed = (code: string) => findScenes(code).map((s) => `${s.name}@${s.startCycle}+${s.cycles}`);

test('a board\'s track: every mute, swap and the tempo keep its scenes where they were', () => {
  for (const code of [SET, INLINE]) {
    const scenes = placed(code);
    expect(scenes.length).toBeGreaterThanOrEqual(2);
    const c = tapControls(code);
    for (const p of c.parts) {
      const muted = applyTaps(code, { muted: [p.id], sounds: {}, tempo: null });
      if (muted !== null) expect(placed(muted), `mute ${p.id}`).toEqual(scenes);
      for (const to of p.swap?.options ?? []) {
        const swapped = applyTaps(code, { muted: [], sounds: { [p.id]: to }, tempo: null });
        if (swapped !== null) expect(placed(swapped), `${p.id} to ${to}`).toEqual(scenes);
      }
    }
    if (c.tempo.max > c.tempo.min) expect(placed(applyTaps(code, { muted: [], sounds: {}, tempo: c.tempo.max })!)).toEqual(scenes);
  }
  // the named parts of the set are all offered (muting one leaves its scene silent, not gone)
  expect(tapControls(SET).parts.map((p) => p.name)).toEqual(['tavernDrums', 'tavern', 'fight', 'rest']);
  expect(findScenes(applyTaps(SET, { muted: ['const:tavern'], sounds: {}, tempo: null })!)).toHaveLength(3);
});

test('a part that holds a board\'s scenes (its arrange() written as a block) is not offered: its mute would silence every scene', () => {
  const blocks = `setcpm(60)
$: arrange(
  [2, s("bd ~ sd ~")],   // scene: Tavern
  [2, note("e2 g2").s("sawtooth")],   // scene: Fight
)
$: s("hh*8")
`;
  const all = songParts(blocks).map((p) => p.id);
  expect(all).toEqual(['label:1', 'label:2']);
  // the hats are offered; the block with the scenes is not, and a tap that names it is refused
  expect(tapControls(blocks).parts.map((p) => p.id)).toEqual(['label:2']);
  expect(cleanTaps(blocks, { muted: ['label:1'], sounds: {}, tempo: null })).toBeNull();
  // the hats are every part on offer, but the scenes still play: muting them is a set of taps like any other
  expect(applyTaps(blocks, { muted: ['label:2'], sounds: {}, tempo: null })).toContain('_$: s("hh*8")');
  expect(applyTaps(blocks, { muted: [], sounds: { 'label:2': 'kit808' }, tempo: null })).toContain('s("hh*8").bank("808")');
  // a track with no scenes keeps every part (the same code with plain comments)
  expect(tapControls(blocks.replace(/scene: /g, '')).parts.map((p) => p.id)).toEqual(['label:1', 'label:2']);
});
