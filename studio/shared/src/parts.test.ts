import { expect, test } from 'vitest';
import { muteParts, partChanges, partLanes, songParts } from './parts';

const HOUSE = `setcpm(31)
const drums = s("bd*4, [~ cp]*2").gain(.36)
const bass = note("c2 c3").s("sawtooth").lpf(700)
const stabs = note("<[c4,eb4,g4]>").s("piano")
const unused = s("hh*8")
arrange([4, drums], [8, stack(drums, bass, stabs)])
`;

test('consts used later are the parts, by name; muting one plays silence in its place', () => {
  expect(songParts(HOUSE).map((p) => p.name)).toEqual(['drums', 'bass', 'stabs']);
  const muted = muteParts(HOUSE, new Set(['const:bass']));
  expect(muted).toContain('const bass = silence\n');
  expect(muted).toContain('const drums = s("bd*4');
});

test('$: and named blocks: names from the label or the sound; muting adds the _ prefix', () => {
  const code = `$: s("bd sd")\n$: note("c3 e3").s("sawtooth")\nlead: note("g4").s("piano")\n_$: s("hh*8")\n`;
  const parts = songParts(code);
  expect(parts.map((p) => p.name)).toEqual(['drums', 'sawtooth', 'lead']);
  expect(muteParts(code, new Set([parts[0].id, parts[2].id]))).toBe(`_$: s("bd sd")\n$: note("c3 e3").s("sawtooth")\n_lead: note("g4").s("piano")\n_$: s("hh*8")\n`);
});

test('a stack(...) song: its arguments are the parts; one-pattern songs and broken code have none', () => {
  const code = `stack(\n  s("bd sd"),\n  note("c3").s("sawtooth"),\n  note("g3").s("sawtooth")\n).room(.3)\n`;
  expect(songParts(code).map((p) => p.name)).toEqual(['drums', 'sawtooth 1', 'sawtooth 2']);
  expect(muteParts(code, new Set(['stack:0']))).toContain('stack(\n  silence,\n');
  expect(songParts('s("bd sd")')).toEqual([]);
  expect(songParts('stack(')).toEqual([]);
  expect(songParts(`s("bd").bank("808")`)).toEqual([]);
});

test('lanes: which part plays in which section, through named sections too; no arrange() is one section', () => {
  expect(partLanes(HOUSE).plays).toEqual([[true, true], [false, true], [false, true]]);
  const named = `const drums = s("bd sd")\nconst bass = note("c2").s("sawtooth")\nconst groove = stack(drums, bass)\narrange([4, drums], [4, groove])\n`;
  expect(partLanes(named).plays).toEqual([[true, true], [false, true]]);
  expect(partLanes(`stack(s("bd"), note("c3").s("sawtooth"))`)).toMatchObject({ sections: 1, plays: [[true], [true]] });
});

test('partChanges: parts a proposed change adds, changes and removes, matched by name', () => {
  const after = HOUSE.replace('const stabs = note("<[c4,eb4,g4]>").s("piano")\n', '')
    .replace('lpf(700)', 'lpf(900)')
    .replace('const unused', 'const lead = note("g4 a4").s("triangle")\nconst unused')
    .replace('stack(drums, bass, stabs)', 'stack(drums, bass, lead)');
  const c = partChanges(HOUSE, after);
  expect([...c.added]).toEqual(['lead']);
  expect([...c.changed]).toEqual(['bass']);
  expect(c.removed.map((p) => p.name)).toEqual(['stabs']);
  // nothing changed: nothing marked
  const same = partChanges(HOUSE, HOUSE);
  expect([same.added.size, same.changed.size, same.removed.length]).toEqual([0, 0, 0]);
});

test('partChanges: blocks ($: and named) compare their whole statement', () => {
  const before = `$: s("bd sd")\nlead: note("g4").s("piano")\n`;
  const after = `$: s("bd sd cp")\nlead: note("g4").s("piano")\nbass: note("c2").s("sawtooth")\n`;
  const c = partChanges(before, after);
  expect([...c.added]).toEqual(['bass']);
  // the $: block is named after its sound ("drums") in both
  expect([...c.changed]).toEqual(['drums']);
  expect(c.removed).toEqual([]);
});
