// When the maker changed their track since, "Keep theirs" replaces the present version with one that does not hold
// those changes. The card then says so, and its "what changed" words are read against the maker's PRESENT track, not
// the shared one.
import { applyTaps } from '@shawarma/shared';
import { afterAll, expect, test } from 'vitest';
import type { FriendVersion } from '../api';
import { setLang } from '../i18n';
import { changedSinceShare, friendWords } from './words';

afterAll(() => setLang('en'));

const SHARED = `setcpm(96/4)
const drums = s("bd*2, [~ sd]*2, hh*4").gain(.4)
const lute = note("c3 e3 g3 e3").s("triangle")
const flute = note("<g4 a4 c5>").s("sawtooth")
stack(drums, lute, flute)
`;
const TAPS = { muted: ['const:flute'], sounds: {}, tempo: null };
const version = (): FriendVersion => ({ id: 'aaaaaaaaaaaa', madeAt: '2026-11-10T10:00:00.000Z', code: applyTaps(SHARED, TAPS)!, baseCode: SHARED, taps: TAPS, by: null, seen: true });

test('the maker\'s track is as it was shared: nothing is said about a change, and the words are the friend\'s taps', () => {
  setLang('en');
  const v = version();
  expect(changedSinceShare(v, SHARED)).toBe(false);
  expect(friendWords(v, SHARED).long).toEqual(friendWords(v).long);
  expect(friendWords(v).long.join(' ')).toMatch(/flute off/);
});

test('the maker added a part since sharing: the card knows, and says what keeping theirs changes in the PRESENT track (the new part goes)', () => {
  setLang('en');
  const v = version();
  const present = SHARED.replace('stack(drums, lute, flute)', 'const bass = note("c2 g2").s("sine")\nstack(drums, lute, flute, bass)');
  expect(changedSinceShare(v, present)).toBe(true);
  const now = friendWords(v, present).long.join(' | ');
  // against the shared track the taps said only "flute off"; against the present track the maker's own bass goes too
  expect(friendWords(v).long.join(' | ')).not.toMatch(/sine|bass/i);
  expect(now).toMatch(/sine|bass/i);
  expect(now).not.toBe(friendWords(v).long.join(' | '));
  // spacing alone is not a change
  expect(changedSinceShare(v, `${SHARED}\n`)).toBe(false);
});
