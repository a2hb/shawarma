import { describe, expect, test } from 'vitest';
import { lineAt, LOOP_CYCLES, shortLabels, trackPicture } from './parts';

const TAVERN = `setcpm(24) // 96 BPM

const drums = s("bd ~ [~ bd] ~, ~ sd ~ sd, hh*8").gain(.3)
const lute = note("<[d3 a3 d4 a3] [c3 g3 c4 g3]>*2").s("gm_acoustic_guitar_nylon")
const flute = note("<d5 f5 e5 [d5 c5]>").s("gm_flute").room(.4)

arrange(
  [2, drums],                    // intro
  [4, stack(drums, lute)],       // groove
  [4, stack(drums, lute, flute)] // full
)`;

describe('the picture of a track on its public page', () => {
  test('its parts as rows, its sections as columns with their written lengths', () => {
    const p = trackPicture(TAVERN);
    expect(p.sections).toEqual([{ label: 'intro', start: 0, cycles: 2 }, { label: 'groove', start: 2, cycles: 4 }, { label: 'full', start: 6, cycles: 4 }]);
    expect(p.total).toBe(10);
    expect(p.lanes.map((l) => l.plays)).toEqual([[true, true, true], [false, true, true], [false, false, true]]);
    expect(p.lanes.map((l) => l.name)).toEqual(['Drums', 'Guitar', 'Flute']);
    expect(p.lanes.every((l) => l.mark === null)).toBe(true);
  });
  test('a track with no sections: every part is one whole block, and the line crosses once per loop', () => {
    const p = trackPicture('$: s("bd*4")\n$: note("c3 e3").s("piano")');
    expect(p.sections).toEqual([]);
    expect(p.total).toBe(LOOP_CYCLES);
    expect(p.lanes.map((l) => l.plays)).toEqual([[true], [true]]);
  });
  test('a length that is not a plain number: the sections are even, the parts still sit in the right ones', () => {
    const p = trackPicture(TAVERN.replace('[2, drums]', '[n * 2, drums]'));
    expect(p.sections.map((s) => s.cycles)).toEqual([1, 1, 1]);
    expect(p.total).toBe(3);
    expect(p.lanes[2].plays).toEqual([false, false, true]);
  });
  test('a version of a track: its new and changed parts are marked', () => {
    const version = TAVERN.replace('hh*8', 'hh*16').replace('\n\narrange', '\nconst hand = s("darbuka*4")\n\narrange').replace('stack(drums, lute, flute)', 'stack(drums, lute, flute, hand)');
    const p = trackPicture(version, TAVERN);
    expect(p.lanes.map((l) => l.mark)).toEqual(['changed', null, null, 'new']);
    expect(trackPicture(TAVERN, TAVERN).lanes.every((l) => l.mark === null)).toBe(true);
  });
  test('code that does not parse: no parts, and nothing throws', () => {
    expect(trackPicture('note("c3"')).toEqual({ lanes: [], sections: [], total: LOOP_CYCLES });
  });
  test('the line goes round with the track', () => {
    expect(lineAt(0, 10)).toBe(0);
    expect(lineAt(4.2, 10)).toBeCloseTo(0.42);
    expect(lineAt(14.2, 10)).toBeCloseTo(0.42);
    expect(lineAt(3, 0)).toBe(0);
  });

  test('a version made by taps is drawn on the maker\'s parts: a part turned off keeps its row (off), a swapped one is marked changed', () => {
    const taps = { muted: ['const:flute'], sounds: { 'const:lute': 'oud' }, tempo: 104 };
    const p = trackPicture('whatever the taps made', TAVERN, taps);
    expect(p.lanes.map((l) => l.mark)).toEqual([null, 'changed', 'off']);
    expect(p.lanes.map((l) => l.name)).toEqual(trackPicture(TAVERN).lanes.map((l) => l.name));
    expect(p.sections).toEqual(trackPicture(TAVERN).sections);
  });
});

// A word every label starts with says nothing: it is left out.
describe('section names, short', () => {
  test('a prefix every label shares ("scene:") is dropped; anything else stays as written', () => {
    expect(shortLabels(['scene: Tavern', 'scene: Travel', 'Scene: Boss'])).toEqual(['Tavern', 'Travel', 'Boss']);
    expect(shortLabels(['intro', 'groove', 'full'])).toEqual(['intro', 'groove', 'full']);
    expect(shortLabels(['scene: Tavern', 'outro'])).toEqual(['scene: Tavern', 'outro']);
    expect(shortLabels(['scene: Tavern'])).toEqual(['scene: Tavern']);
    expect(shortLabels(['scene: ', 'scene: Boss'])).toEqual(['scene: ', 'scene: Boss']);
  });
  test('the picture of a board uses the short names', () => {
    const code = `setcpm(30)\nconst a = s("bd")\nconst b = s("sd")\narrange(\n  [2, a], // scene: Tavern\n  [2, b], // scene: Boss\n)`;
    expect(trackPicture(code).sections.map((s) => s.label)).toEqual(['Tavern', 'Boss']);
  });
});
