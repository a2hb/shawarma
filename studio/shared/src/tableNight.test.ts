import { expect, test } from 'vitest';
import { copyNight, nightFromHash, nightToHash, parseNight, sharedNight, type Night } from './tableNight';

const night: Night = { v: 1, id: 'n1', name: 'Friday', at: 5, folder: 'Curse', themes: [{ id: 't', name: 'Mira', kind: 'hero', steps: [[0, 1], [4, 2]] }],
  scenes: [{ id: '1', src: { ready: 'tavern/tavern' }, note: 'The barkeep is the thief' }, { id: '2', src: { ready: 'dungeon/fight' }, name: 'معركة الجسر' }, { id: '3', src: { own: 'My boss' } }] };

test('a night is kept as it is; what is not known is dropped, what is broken is refused', () => {
  expect(parseNight(structuredClone(night))).toEqual(night);
  expect(parseNight({ ...night, scenes: [{ id: '1', src: { ready: 'nowhere/x' } }] })!.scenes).toEqual([]);
  expect(parseNight({ ...night, scenes: [{ id: '1', src: { own: '' } }] })!.scenes).toEqual([]);
  for (const bad of [null, {}, { ...night, v: 2 }, { ...night, id: 'a b' }, { ...night, scenes: 3 }, { ...night, scenes: [{ id: '<x>', src: {} }] }]) expect(parseNight(bad)).toBeNull();
});
test('a shared link carries the ready scenes and the themes, in any language, never a private note or an own scene', () => {
  const back = nightFromHash(`#${nightToHash(night)}`)!;
  expect(back.scenes.map((s) => s.name ?? s.src)).toEqual([{ ready: 'tavern/tavern' }, 'معركة الجسر']);
  expect(back.themes).toEqual(night.themes);
  expect(JSON.stringify(back)).not.toMatch(/thief|boss/);
  expect(nightFromHash('#night=%%%')).toBeNull();
  expect(nightFromHash('#dungeon')).toBeNull();
});
test('last week again: same scenes, new id, last week\'s notes only when asked', () => {
  const c = copyNight(night, 'n2', 'Friday 2', 9);
  expect(c).toMatchObject({ id: 'n2', name: 'Friday 2', at: 9 });
  expect(c.scenes.some((s) => s.note)).toBe(false);
  expect(copyNight(night, 'n2', 'x', 9, true).scenes[0].note).toBe('The barkeep is the thief');
});

test('a scene may carry its own ambience and up to three effects; what is not known is dropped', () => {
  const n = parseNight({ ...night, scenes: [{ id: '1', src: { ready: 'sea/harbour' }, amb: { sea: 0.4, crickets: 2, song: 1, wind: 'x' }, fx: ['bell', 'bell', 'laser', 'door', 'wolf', 'coins'] }, { id: '2', src: { ready: 'sea/sail' }, amb: {}, fx: [] }] })!;
  expect(n.scenes[0]).toEqual({ id: '1', src: { ready: 'sea/harbour' }, amb: { sea: 0.4, crickets: 1 }, fx: ['bell', 'door', 'wolf'] });
  // quiet on purpose is kept (no ambience at all); no effects is the same as none said
  expect(n.scenes[1]).toEqual({ id: '2', src: { ready: 'sea/sail' }, amb: {} });
});
test('what another game master gets: names, music, ambience, effects and themes; never a note, the folder, the night\'s own id or when it was made', () => {
  const s = sharedNight({ ...night, scenes: [{ ...night.scenes[0], amb: { fire: 0.4 }, fx: ['door'] }, night.scenes[2]] });
  expect(s).toEqual({ v: 1, id: 'shared', name: 'Friday', at: 0, themes: night.themes, scenes: [{ id: 's0', src: { ready: 'tavern/tavern' }, amb: { fire: 0.4 }, fx: ['door'] }] });
  expect(JSON.stringify(s)).not.toMatch(/thief|Curse|n1/);
});
