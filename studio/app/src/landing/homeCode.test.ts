// The home page's code section (landing/homeCode.ts): the lines are the real code of the three recordings it plays.
import { expect, test } from 'vitest';
import { SWAP_SONGS } from './made/songs/swap';
import { CODE_LINES, CODE_PARTS, SWAPS, lineText } from './homeCode';
import { clipSrc } from './learn/audio';

const songs = SWAP_SONGS.flatMap((s) => ('own' in s ? [s.own] : []));
const squash = (s: string) => s.replace(/\s+/g, '');

test('three versions, each a recording the site ships, in the order they were asked', () => {
  expect(SWAPS.map((s) => s.clip)).toEqual(songs.map((s) => s.id));
  for (const s of SWAPS) expect(clipSrc(s.clip), s.clip).toBeTruthy();
});
test('every line shown stands in that version\'s code (the end of a line may be left out)', () => {
  SWAPS.forEach((_, v) => {
    for (const line of CODE_LINES) expect(squash(songs[v].code), `${line.part} ${v}`).toContain(squash(lineText(line, v)));
  });
});
test('one line changes at a time, and it is the one marked', () => {
  for (let v = 1; v < SWAPS.length; v++) {
    const changed = CODE_LINES.filter((l) => lineText(l, v) !== lineText(l, v - 1)).map((l) => l.part);
    expect(changed).toEqual([SWAPS[v].part]);
  }
});
test('every line has its ring, and every ring its line', () => {
  expect(CODE_PARTS.map((p) => p.id).sort()).toEqual(CODE_LINES.map((l) => l.part).sort());
});
