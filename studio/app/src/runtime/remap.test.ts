import { expect, test } from 'vitest';
import { fromProgram, muteParts, songParts, soloProgram } from '@shawarma/shared';
import { buildPosMap, mapRange } from './remap';

const doc = 'setcpm(30)\narrange([2, s("bd sd")], [2, s("hh*8")])';

test('identity for the plain document', () => {
  const m = buildPosMap(doc, doc);
  expect(m(5)).toBe(5);
  expect(m(doc.length + 1)).toBeNull();
});

test('run selection: locations in the appended copy map back to the selected source', () => {
  const sel = { from: doc.indexOf('s("hh*8")'), to: doc.indexOf('s("hh*8")') + 's("hh*8")'.length };
  const prog = soloProgram(doc, sel);
  const m = buildPosMap(prog, doc, sel);
  const inCopy = prog.lastIndexOf('hh*8');
  expect(m(inCopy)).toBe(doc.indexOf('hh*8'));
  expect(mapRange(m, inCopy, inCopy + 2)).toEqual([doc.indexOf('hh*8'), doc.indexOf('hh*8') + 2]);
  expect(m(doc.length + 1)).toBeNull();   // the ";(" glue maps nowhere
});

test('play-from programs map without an explicit origin (heuristic copy search)', () => {
  const prog = fromProgram(doc, 2);
  const m = buildPosMap(prog, doc);
  const inCopy = prog.lastIndexOf('"bd sd"');
  expect(m(inCopy)).toBe(doc.indexOf('"bd sd"'));
  expect(buildPosMap('other', doc)(1)).toBeNull();
});

const song = 'setcpm(60)\nconst drums = s("bd sd hh*4")\nconst bass = note("c2 g2").s("sawtooth")\nstack(drums, bass)\n';

test("Shawarma's change: unchanged lines map, a changed line keeps its start and end", () => {
  const changed = song.replace('"bd sd hh*4"', '"bd sd cp hh*4"').replace('setcpm(60)', 'setcpm(60)\n// faster hats');
  const m = buildPosMap(changed, song);
  const at = (text: string, from: string) => from.indexOf(text);
  // a whole unchanged line, after a line was added above it
  expect(mapRange(m, at('"c2 g2"', changed), at('"c2 g2"', changed) + 7)).toEqual([at('"c2 g2"', song), at('"c2 g2"', song) + 7]);
  // the start of the changed line ("bd sd") and its end ("hh*4")
  expect(mapRange(m, at('bd sd', changed), at('bd sd', changed) + 5)).toEqual([at('bd sd', song), at('bd sd', song) + 5]);
  expect(mapRange(m, at('hh*4', changed), at('hh*4', changed) + 4)).toEqual([at('hh*4', song), at('hh*4', song) + 4]);
  // the new characters map nowhere
  expect(mapRange(m, at(' cp', changed) + 1, at(' cp', changed) + 3)).toBeNull();
  expect(m(at('faster', changed))).toBeNull();
});

test("Shawarma's change played from a section: the appended copy maps through the change to the document", () => {
  const changed = song.replace('"c2 g2"', '"c2 g2 c3"');
  const prog = fromProgram(changed, 2);
  const m = buildPosMap(prog, song);
  const inCopy = prog.lastIndexOf('stack(drums, bass)');
  expect(mapRange(m, inCopy, inCopy + 5)).toEqual([song.indexOf('stack(drums, bass)'), song.indexOf('stack(drums, bass)') + 5]);
});

test('a part muted: the other parts still map', () => {
  const bass = songParts(song).find((p) => p.name === 'bass')!;
  const muted = muteParts(song, new Set([bass.id]));
  expect(muted).not.toBe(song);
  const m = buildPosMap(muted, song);
  const at = muted.indexOf('"bd sd hh*4"');
  expect(mapRange(m, at, at + 12)).toEqual([song.indexOf('"bd sd hh*4"'), song.indexOf('"bd sd hh*4"') + 12]);
});
