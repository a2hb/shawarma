import { expect, test } from 'vitest';
import { SongTenancy } from './songTenancy';

test("a song opened after another song's code ran gets a fresh runtime document", () => {
  const t = new SongTenancy();
  expect(t.open('mine')).toBe(false);          // first song: the new document is fine
  t.ran();
  expect(t.open('mine')).toBe(false);          // the same song again: keep it
  expect(t.open('remix')).toBe(true);          // another song: replace the document
  t.fresh();
  t.ran();                                     // the remix's code runs in the new one
  expect(t.open('mine')).toBe(true);           // back to my song: the remix's document goes
  t.fresh();
  expect(t.open('mine')).toBe(false);          // nothing ran in the new one yet
});

test('opening songs without playing any keeps the document; code from two songs in one document always replaces it', () => {
  const t = new SongTenancy();
  expect(t.open('a')).toBe(false);
  expect(t.open('b')).toBe(false);             // nothing ran yet
  t.ran();                                     // b's code
  t.open('c');                                 // the app did not replace it (say, during an album export) ...
  t.ran();                                     // ... and c's code ran too
  expect(t.open('b')).toBe(true);
  expect(t.open('c')).toBe(true);
});

test('the epoch changes with the open song, so a request asked for under the old song can be dropped', () => {
  const t = new SongTenancy();
  t.open('a');
  const e = t.epoch;
  t.open('a');
  expect(t.epoch).toBe(e);
  t.open('b');
  expect(t.epoch).not.toBe(e);
});
