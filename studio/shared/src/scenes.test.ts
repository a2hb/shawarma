import { expect, test } from 'vitest';
import { findScenes, hasScenes, isDrumHit, levelGain, openingStrength, sceneFadeSec, sceneLabel, sceneProgram, STRENGTH_DB, switchCycle } from './scenes';
import { loopProgram } from './program';

const SET = `setcpm(60)
const tavern = stack(s("bd ~ sd ~"), note("c3 e3").s("triangle"))
const travel = note("d3 f3").s("sine")
const fight = stack(s("bd*4"), note("e2 g2").s("sawtooth"))
arrange(
  [4, tavern],   // scene: Tavern - warm, slow
  [8, travel],   // scene: Travel · light, walking
  [2, fight],    // Scene: Fight
)
`;

test('the scenes of a set: names, hints and loop bounds from the last arrange()', () => {
  const scenes = findScenes(SET);
  expect(scenes.map((s) => [s.index, s.name, s.hint, s.startCycle, s.cycles])).toEqual([
    [0, 'Tavern', 'warm, slow', 0, 4],
    [1, 'Travel', 'light, walking', 4, 8],
    [2, 'Fight', '', 12, 2],
  ]);
  expect(SET.slice(scenes[1].entry.from, scenes[1].entry.to)).toBe('[8, travel]');
  expect(hasScenes(SET)).toBe(true);
});

test('a scene loops by its own bounds: the program the runtime plays cuts exactly that section', () => {
  const [, travel] = findScenes(SET);
  expect(loopProgram(SET, travel.startCycle, travel.cycles).endsWith('.ribbon(4, 8)')).toBe(true);
});

test('a section without the mark is not a scene, but still counts in the bounds of the ones after it', () => {
  const code = SET.replace('// scene: Tavern - warm, slow', '// intro');
  expect(findScenes(code).map((s) => [s.index, s.name, s.startCycle])).toEqual([[0, 'Travel', 4], [1, 'Fight', 12]]);
});

test('no board: an ordinary arranged track, one scene only, no arrange(), broken code, a length that is not a number', () => {
  expect(findScenes('setcpm(30)\narrange(\n  [8, a], // intro\n  [8, b], // groove\n)')).toEqual([]);
  expect(findScenes('arrange(\n  [8, a], // scene: Tavern\n  [8, b], // groove\n)')).toEqual([]);
  expect(findScenes('// scene: Tavern\ns("bd sd")')).toEqual([]);
  expect(findScenes('arrange([4, a], // scene: A\n [4, b // scene: B')).toEqual([]);
  expect(findScenes('const n = 4\narrange(\n  [n, a], // scene: A\n  [4, b], // scene: B\n)')).toEqual([]);
  expect(hasScenes('s("bd")')).toBe(false);
});

test('scene labels: the mark in any case, a name alone, Arabic names, long words cut', () => {
  expect(sceneLabel('scene: Boss - dark, heavy')).toEqual({ name: 'Boss', hint: 'dark, heavy' });
  expect(sceneLabel('SCENE:Night camp')).toEqual({ name: 'Night camp', hint: '' });
  expect(sceneLabel('scene: الحانة - دافي')).toEqual({ name: 'الحانة', hint: 'دافي' });
  expect(sceneLabel('scene: Half-time - slow')).toEqual({ name: 'Half-time', hint: 'slow' });
  expect(sceneLabel('groove')).toBeNull();
  expect(sceneLabel('scene:')).toBeNull();
  expect(sceneLabel(`scene: ${'x'.repeat(80)}`)!.name).toHaveLength(40);
});

test('a switch lands on the next bar line that is far enough away', () => {
  // one bar a second, 0.2 s of lead
  expect(switchCycle(3.2, 1, 0.2)).toBe(4);
  expect(switchCycle(3.79, 1, 0.2)).toBe(4);
  expect(switchCycle(3.85, 1, 0.2)).toBe(5);   // too close to bar 4: that bar was already handed over
  expect(switchCycle(4, 1, 0)).toBe(4);
  // half a bar a second: the lead is a tenth of a bar
  expect(switchCycle(3.85, 0.5, 0.2)).toBe(4);
  expect(switchCycle(0, 1, 0.2)).toBe(1);
  expect(switchCycle(-1, 1, 0.2)).toBe(0);
});

test('the fade of the scene going out ends before the next bar line', () => {
  expect(sceneFadeSec(0.25, 1.5)).toBe(1.5);   // a 4 s bar: the full fade
  expect(sceneFadeSec(1, 1.5)).toBeCloseTo(0.9);
});

test('the mix: a slider is felt evenly, a calm scene sits under a fight; drum hits are told from notes', () => {
  expect([levelGain(0), levelGain(0.5), levelGain(1), levelGain(7), levelGain(NaN)]).toEqual([0, 0.25, 1, 1, 0]);
  expect(STRENGTH_DB[1]).toBeLessThan(STRENGTH_DB[2]);
  expect(STRENGTH_DB[2]).toBeLessThan(STRENGTH_DB[3]);
  expect(isDrumHit({ s: 'bd' })).toBe(true);
  expect(isDrumHit({ s: 'hh', n: 2 })).toBe(true);
  expect(isDrumHit({ s: 'darbuka_doum' })).toBe(true);
  expect(isDrumHit({ s: 'sd', bank: '808' })).toBe(true);
  expect(isDrumHit({ s: 'x', bank: 'RolandTR909' })).toBe(true);
  expect(isDrumHit({ s: 'sawtooth', note: 'c2' })).toBe(false);
  expect(isDrumHit({ s: 'sine' })).toBe(false);
  expect(isDrumHit({ s: 'bass' })).toBe(false);
  expect(isDrumHit({ s: 'harp' })).toBe(false);
  expect(isDrumHit('bd')).toBe(false);
});

test("a scene's settings: its own tempo and the strength it opens at", () => {
  expect(sceneLabel('scene: Fight - fast drums (tempo 36, opens at 3)')).toEqual({ name: 'Fight', hint: 'fast drums', cpm: 36, opens: 3 });
  expect(sceneLabel('scene: Rest (tempo 14.5)')).toEqual({ name: 'Rest', hint: '', cpm: 14.5 });
  expect(sceneLabel('scene: Inn (old town) - warm')).toEqual({ name: 'Inn (old town)', hint: 'warm' });
  expect(sceneLabel('scene: Rest - soft (tempo 900, opens at 7)')).toEqual({ name: 'Rest', hint: 'soft' });
  expect(findScenes(SET.replace('light, walking', 'light (tempo 20)')).map((s) => s.cpm)).toEqual([undefined, 20, undefined]);
});

test('with no setting a scene opens as its name says: a fight as a fight, a road tense, a tavern calm', () => {
  const at = (name: string, opens?: 1 | 2 | 3 | 4) => openingStrength({ name, hint: '', ...(opens ? { opens } : {}) });
  expect([at('Tavern'), at('Night road'), at('Ambush'), at('The Drowned King'), at('معركة الجسر'), at('السوق'), at('Fight', 1)]).toEqual([1, 2, 3, 3, 3, 1, 1]);
});

test('a scene plays on its own pattern, not a loop cut from the whole track', () => {
  const [, travel] = findScenes(SET);
  expect(sceneProgram(SET, travel).endsWith('\n;(travel)')).toBe(true);
  const inline = SET.replace('[8, travel]', '[8, stack(travel, tavern.gain(.2)),]');
  expect(sceneProgram(inline, findScenes(inline)[1]).endsWith('\n;(stack(travel, tavern.gain(.2)))')).toBe(true);
});
