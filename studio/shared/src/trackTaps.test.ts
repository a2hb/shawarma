// The tap controls of a person's own track (trackTaps.ts): every tap is an edit of the track's code, or it is not offered.
import { expect, test } from 'vitest';
import { applyTap, soloPartCode, trackControls, type TrackTap } from './trackTaps';

const TRACK = `setcpm(26) // 104 BPM

const drums = stack(
  s("bd*4").bank("909").gain(.6),
  s("hh*8").bank("909").gain(.45)
)
const bass = note("<d2 bb1 f2 c2>").s("sawtooth").lpf(320).gain(.3)
const chords = note("<[d3,f3,a3] [bb2,d3,f3]>")
  .s("piano").gain(.4)   // soft
const lead = note("<62 63.5 65 67>").s("ney").gain(.4)

arrange(
  [4, stack(drums, bass)],           // intro
  [8, stack(drums, bass, chords, lead)],
)
`;
const part = (code: string, id: string) => trackControls(code).parts.find((p) => p.id === id)!;
const tap = (code: string, ...taps: TrackTap[]) => taps.reduce((c, x) => { const next = applyTap(c, x); expect(next, JSON.stringify(x)).not.toBeNull(); return next!; }, code);

test('what a normal track offers', () => {
  const c = trackControls(TRACK);
  expect(c.tempo).toMatchObject({ bpm: 104 });
  expect(c.key).toEqual({ at: 0, min: -6, max: 6 });
  expect(c.parts.map((p) => [p.id, p.role, p.canMute, p.muted, p.level?.at])).toEqual([
    ['const:drums', 'drums', true, false, 100], ['const:bass', 'bass', true, false, 100], ['const:chords', 'chords', true, false, 100], ['const:lead', 'lead', true, false, 100],
  ]);
});

test('tempo: the number in the code, and the comment beside it', () => {
  expect(tap(TRACK, { kind: 'tempo', bpm: 110 }).split('\n')[0]).toBe('setcpm(110/4) // 110 BPM');
  expect(tap('s("bd*4")\n', { kind: 'tempo', bpm: 90 })).toBe('setcpm(90/4)\ns("bd*4")\n');
  // a tempo the code works out for itself is not offered
  const own = 'const t = 100\nsetcpm(t/4)\ns("bd*4")';
  expect(trackControls(own).tempo).toBeNull();
  expect(applyTap(own, { kind: 'tempo', bpm: 90 })).toBeNull();
});

test('key: pitched parts move, drums stay, and back to 0 is the code as it was', () => {
  const up = tap(TRACK, { kind: 'key', at: 2 });
  expect(up).toContain('.lpf(320).gain(.3).add(note(2))');
  expect(up).toContain('.s("piano").gain(.4).add(note(2))   // soft');
  expect(up).toContain('.s("ney").gain(.4).add(note(2))');
  expect(up.match(/\.add\(note\(\d\)\)/g)).toHaveLength(3);
  expect(trackControls(up).key!.at).toBe(2);
  expect(tap(up, { kind: 'key', at: -1 })).toContain('.add(note(-1))');
  expect(tap(up, { kind: 'key', at: -1 }, { kind: 'key', at: 0 })).toBe(TRACK);
});

test('key: a part the chat added later moves with the others', () => {
  const later = tap(TRACK, { kind: 'key', at: 2 }).replace('arrange(', 'const pad = note("e3").s("sine")\narrange(').replace('chords, lead', 'chords, lead, pad');
  expect(trackControls(later).key!.at).toBe(2);
  expect(tap(later, { kind: 'key', at: 3 })).toContain('note("e3").s("sine").add(note(1))');
});

test('key: in a part of drums and notes only the notes move; a part made from another moves once', () => {
  const mixed = 'const beat = stack(s("bd*4"), note("c2").s("sine"))\nconst low = beat.gain(.5)\nstack(beat, note("c4").s("piano"))';
  expect(tap(mixed, { kind: 'key', at: 1 })).toBe('const beat = stack(s("bd*4"), note("c2").s("sine").add(note(1)))\nconst low = beat.gain(.5)\nstack(beat, note("c4").s("piano").add(note(1)))');
  const derived = 'const a = note("c4 e4").s("piano")\nconst b = a.add(note(12)).s("sine")\nstack(a, b)';
  expect(tap(derived, { kind: 'key', at: 1 }).match(/\.add\(note\(\d\)\)/g)).toHaveLength(1);
});

test('key is not offered where it could not move every note', () => {
  expect(trackControls('s("bd*4, hh*8")').key).toBeNull();
  expect(trackControls('const f = (x) => note(x).s("piano")\nconst a = f("c4")\nstack(a, note("c2").s("sine"))').key).toBeNull();
  expect(trackControls('stack(freq("220 330").s("sine"), note("c4").s("piano"))').key).toBeNull();
  // a tuned kick is a drum
  expect(trackControls('stack(note("c1").s("bd"), s("hh*8"))').key).toBeNull();
});

test('key: every way to write a note name', () => {
  for (const notes of ['cs3 fs3', 'b c', 'ef4']) expect(tap(`stack(note("${notes}").s("piano"), s("bd"))`, { kind: 'key', at: 1 })).toContain(`note("${notes}").s("piano").add(note(1))`);
});

test('a page with no track offers nothing', () => {
  for (const code of ['', '// nothing yet', 'setcpm(30)']) expect(trackControls(code)).toEqual({ tempo: null, key: null, parts: [] });
});

test('mute is written on the part and taken off again; the last part that plays stays on', () => {
  const off = tap(TRACK, { kind: 'mute', part: 'const:bass', on: true });
  expect(off).toContain('.lpf(320).gain(.3).hush()');
  expect(part(off, 'const:bass').muted).toBe(true);
  expect(tap(off, { kind: 'mute', part: 'const:bass', on: false })).toBe(TRACK);
  const two = 'stack(s("bd*4"), note("c2").s("sine"))';
  const one = tap(two, { kind: 'mute', part: 'stack:0', on: true });
  expect(applyTap(one, { kind: 'mute', part: 'stack:1', on: true })).toBeNull();
});

test('level: a percent of the part as it was made', () => {
  const low = tap(TRACK, { kind: 'level', part: 'const:drums', at: 70 });
  expect(low).toContain('s("hh*8").bank("909").gain(.45)\n).postgain(.7)\n');
  expect(part(low, 'const:drums').level!.at).toBe(70);
  expect(tap(low, { kind: 'level', part: 'const:drums', at: 100 })).toBe(TRACK);
  // a level the code already sets in the middle of a part would be overruled: not offered
  expect(part('const a = s("bd*4").postgain(.5).room(.2)\nconst b = s("hh*8")\nstack(a, b)', 'const:a').level).toBeNull();
});

test('the marks live together, in one order, in any order of taps', () => {
  const all = tap(TRACK, { kind: 'mute', part: 'const:bass', on: true }, { kind: 'level', part: 'const:bass', at: 120 }, { kind: 'key', at: -3 });
  expect(all).toContain('.gain(.3).add(note(-3)).postgain(1.2).hush()');
  expect(tap(all, { kind: 'key', at: 0 }, { kind: 'mute', part: 'const:bass', on: false }, { kind: 'level', part: 'const:bass', at: 100 })).toBe(TRACK);
});

test('sounds that suit the part, Arabic ones among them', () => {
  const c = trackControls(TRACK);
  const options = Object.fromEntries(c.parts.map((p) => [p.role, p.swap!.options]));
  expect(options.bass).toContain('gm_acoustic_bass');
  expect(options.bass).not.toContain('gm_flute');
  expect(options.lead).toEqual(expect.arrayContaining(['oud', 'ney', 'piano']));
  expect(options.chords).toEqual(expect.arrayContaining(['oud', 'gm_string_ensemble_1']));
  expect(options.drums).toEqual(['kit', 'kit808', 'kit909', 'hand']);
  for (const p of c.parts) { expect(p.swap!.options.length).toBeLessThanOrEqual(12); expect(p.swap!.options).toContain(p.swap!.current); }
  expect(tap(TRACK, { kind: 'sound', part: 'const:lead', to: 'oud' })).toContain('note("<62 63.5 65 67>").s("oud")');
  expect(applyTap(TRACK, { kind: 'sound', part: 'const:lead', to: 'gm_gunshot' })).toBeNull();
});

test('drums: every hit changes kit, to hand drums and back', () => {
  expect(part(TRACK, 'const:drums').swap!.current).toBe('kit909');
  expect(tap(TRACK, { kind: 'sound', part: 'const:drums', to: 'kit808' }).match(/bank\("808"\)/g)).toHaveLength(2);
  expect(tap(TRACK, { kind: 'sound', part: 'const:drums', to: 'kit' })).not.toContain('bank');
  const hand = tap(TRACK, { kind: 'sound', part: 'const:drums', to: 'hand' });
  expect(hand).toContain('s("darbuka_doum*4").gain(');
  expect(hand).toContain('s("riq_jingle*8").gain(');
  expect(part(hand, 'const:drums').swap!.current).toBe('hand');
  expect(tap(hand, { kind: 'sound', part: 'const:drums', to: 'kit909' })).toContain('s("bd*4").bank("909")');
  // one bank over the whole part, and two kits in one part
  expect(tap('const d = stack(s("bd*4"), s("hh*8")).bank("808")\nconst b = note("c2").s("sine")\nstack(d, b)', { kind: 'sound', part: 'const:d', to: 'kit909' })).toContain('.bank("909")');
  expect(part('const d = stack(s("bd*4").bank("808"), s("hh*8"))\nconst b = note("c2").s("sine")\nstack(d, b)', 'const:d').swap!.current).toBeNull();
});

test('a part no control can change safely offers none', () => {
  const rain = part('const r = s("rain").loop(1)\nconst b = note("c2").s("sine")\nstack(r, b)', 'const:r');
  expect(rain.swap).toBeNull();
  expect(rain.canMute).toBe(true);
  // not a pattern as far as the code shows (a helper's answer): only what the player always did
  const own = part('const f = (x) => s(x)\nconst a = f(s("bd"))\nconst b = s("hh*8")\nstack(a, b)', 'const:a');
  expect([own.canMute, own.level, own.swap]).toEqual([false, null, null]);
  expect(trackControls('const = broken')).toEqual({ tempo: null, key: null, parts: [] });
  expect(applyTap('const = broken', { kind: 'tempo', bpm: 100 })).toBeNull();
});

test('$: blocks', () => {
  const code = '$: s("bd*4")\n$: note("c2 e2").s("sawtooth")\n';
  const off = tap(code, { kind: 'mute', part: 'label:1', on: true });
  expect(off).toBe('$: s("bd*4")\n$: note("c2 e2").s("sawtooth").hush()\n');
  expect(tap(off, { kind: 'key', at: 5 })).toContain('.s("sawtooth").add(note(5)).hush()');
});

test('solo plays one part, also one that is muted; the code is a copy', () => {
  const off = tap(TRACK, { kind: 'mute', part: 'const:bass', on: true });
  const solo = soloPartCode(off, 'const:bass');
  expect(solo).toContain('const drums = silence');
  expect(solo).toContain('.lpf(320).gain(.3)\n');
});

test('a board: its scenes keep their own tempo, so the track tempo is not offered', () => {
  const board = `setcpm(20)
const a = note("c3").s("oud")
const b = note("c2").s("sine")
arrange(
  [32, stack(a, b)],   // scene: Tavern - warm (tempo 22)
  [32, b],             // scene: Fight - fast (tempo 36)
)`;
  expect(trackControls(board).tempo).toBeNull();
  expect(tap(board, { kind: 'key', at: 1 })).toContain('// scene: Tavern - warm (tempo 22)');
});
