// Friendly names in the sound browser: "bd" means nothing to most people, "Kick" does (the code name stays beside it).
import { expect, test } from 'vitest';
import { buildSections, friendlyName, toSound } from './model';

test('drum codes get the names drummers use; anything else has none', () => {
  expect(friendlyName('bd')).toBe('Kick');
  expect(friendlyName('sd')).toBe('Snare');
  expect(friendlyName('cp')).toBe('Clap');
  expect(friendlyName('hh')).toBe('Hi-hat');
  expect(friendlyName('oh')).toBe('Open hat');   // fits a pad ("Open hi-hat" was cut off)
  expect(friendlyName('rim')).toBe('Rim');
  expect(friendlyName('cr')).toBe('Crash');
  expect(friendlyName('rd')).toBe('Ride');
  expect(friendlyName('lt')).toBe('Low tom');
  expect(friendlyName('mt')).toBe('Mid tom');
  expect(friendlyName('ht')).toBe('High tom');
  expect(friendlyName('cb')).toBe('Cowbell');
  expect(friendlyName('sawtooth')).toBeNull();
  expect(friendlyName('casio')).toBeNull();
});

test('a drum machine sound and a default-kit drum carry the friendly name; a synth does not', () => {
  expect(toSound({ name: 'rolandtr808_bd', type: 'drum-machine', bank: 'RolandTR808', count: 4 }).friendly).toBe('Kick');
  expect(toSound({ name: 'hh', type: 'sample', count: 9 }).friendly).toBe('Hi-hat');
  expect(toSound({ name: 'sawtooth', type: 'synth', count: 1 }).friendly).toBeUndefined();
});

test('a search for the friendly name finds the sound', () => {
  const catalog = [
    { name: 'rolandtr808_cp', type: 'drum-machine' as const, bank: 'RolandTR808', count: 1 },
    { name: 'sawtooth', type: 'synth' as const, count: 1 },
  ];
  const s = buildSections({ catalog, project: [], used: new Set(), query: 'clap', filter: 'all' });
  const found = s.flatMap((x) => [...(x.sounds ?? []), ...(x.groups ?? []).flatMap((g) => g.sounds)]).map((x) => x.name);
  expect(found).toEqual(['rolandtr808_cp']);
});
