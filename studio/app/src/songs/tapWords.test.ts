// The words for a friend's taps ("Pass the track"): what the page and the maker's card say a set of taps changed.
import { expect, test } from 'vitest';
import { soundLabel, tapWords } from './tapWords';
import { friendWords } from '../friend/words';

const TAVERN = `setcpm(96/4)
const drums = s("bd*2, [~ sd]*2, hh*4").gain(.4)
const lute = note("c3 e3 g3 e3").s("gm_acoustic_guitar_nylon")
const flute = note("<g4 a4 c5>").s("gm_flute")
stack(drums, lute, flute)
`;
const TAPS = { muted: ['const:flute'], sounds: { 'const:lute': 'oud', 'const:drums': 'kit808' }, tempo: 104 };

test('sounds of the swap list have names a person reads; any other sound is named from its code name', () => {
  expect(soundLabel('oud')).toBe('Oud');
  expect(soundLabel('gm_acoustic_guitar_nylon')).toBe('Guitar');
  expect(soundLabel('kit808')).toBe('808 drums');
  expect(soundLabel('gm_kalimba')).toBe('Kalimba');
});

test('what the taps change: swaps, parts off, then the tempo; the long list says the tempo in numbers', () => {
  const w = tapWords(TAVERN, TAPS);
  expect(w.list).toEqual(['808 drums in place of classic drums', 'oud in place of guitar', 'flute off', 'faster']);
  expect(w.long.at(-1)).toBe('faster: 104 BPM (was 96)');
  expect(w.parts).toEqual(w.list.slice(0, 3));
  expect(w.bpm).toBe(104);
  expect(tapWords(TAVERN, { muted: [], sounds: {}, tempo: 80 }).list).toEqual(['slower']);
  expect(tapWords(TAVERN, { muted: [], sounds: {}, tempo: null })).toMatchObject({ list: [], bpm: 96 });
});

test('the maker\'s card: a version made by taps says the taps; one made in words names the parts that differ, never the friend\'s words', () => {
  const base = { id: 'aaaaaaaaaaaa', madeAt: '2026-11-10T00:00:00Z', by: null, seen: false, baseCode: TAVERN };
  const tapped = friendWords({ ...base, code: 'x', taps: TAPS });
  expect(tapped.long).toEqual(['808 drums in place of classic drums', 'oud in place of guitar', 'flute off', 'faster: 104 BPM (was 96)']);
  expect(tapped.short.at(-1)).toBe('104\u00a0BPM');   // the number and its unit stay on one line
  const typed = friendWords({ ...base, taps: null, code: TAVERN.replace('setcpm(96/4)', 'setcpm(120/4)').replace('c3 e3 g3 e3', 'c3 g3').replace('const flute = note("<g4 a4 c5>").s("gm_flute")\n', '').replace(', flute)', ')') });
  expect(typed.long).toEqual(['guitar changed', 'flute taken out', 'faster: 120 BPM (was 96)']);
  expect(typed.bpm).toBe(120);
  // nothing that can be named: a plain line
  expect(friendWords({ ...base, taps: null, code: `${TAVERN}// a note\n` }).long).toEqual(['a small change']);
});
