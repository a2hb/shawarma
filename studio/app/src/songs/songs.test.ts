import { describe, expect, test } from 'vitest';
import { openSpecial } from '../projects/openLink';
import { midiOf, rowKey } from './roll';
import { keepVersionHref, remixHref, songIdOf, versionIdOf } from './SongPage';

describe('song pages', () => {
  test('ids in /s/<id> paths: the server\'s alphabet only', () => {
    expect(songIdOf('/s/k3x9ab')).toBe('k3x9ab');
    expect(songIdOf('/s/k3x9ab/')).toBe('k3x9ab');
    for (const p of ['/s/', '/s/K3X9AB', '/s/abc', '/s/k3x9ab/x', '/s/l0l0l0', '/song/k3x9ab']) expect(songIdOf(p)).toBeNull();
  });
  test('Remix goes through /open, which signs in when needed', () => {
    expect(remixHref('k3x9ab')).toBe('/open?share=k3x9ab');
    expect(openSpecial('/open', '?share=k3x9ab')).toEqual({ share: 'k3x9ab' });
    expect(openSpecial('/open', '?demo=busier')).toBeNull();   // the home page's demo is gone
    expect(openSpecial('/open', '?share=<x>')).toBeNull();
    expect(openSpecial('/', '?share=k3x9ab')).toBeNull();
  });
});

describe('a friend\'s version of a shared track', () => {
  test('its page is /s/<id>/v/<version id>: both ids from the server\'s alphabets only', () => {
    expect(songIdOf('/s/k3x9ab/v/abcdef123456')).toBe('k3x9ab');
    expect(versionIdOf('/s/k3x9ab/v/abcdef123456')).toBe('abcdef123456');
    expect(versionIdOf('/s/k3x9ab/v/abcdef123456/')).toBe('abcdef123456');
    expect(versionIdOf('/s/k3x9ab')).toBeNull();
    for (const p of ['/s/k3x9ab/v/', '/s/k3x9ab/v/short', '/s/k3x9ab/v/ABCDEF123456', '/s/k3x9ab/v/abcdef123456/x', '/s/k3x9ab/x/abcdef123456', '/s/k3x9ab/v/<script>12']) {
      expect(songIdOf(p)).toBeNull();
      expect(versionIdOf(p)).toBeNull();
    }
  });
  test('"Keep my version" goes through /open like a remix, with the version named; anything else in its place is dropped', () => {
    expect(keepVersionHref('k3x9ab', 'abcdef123456')).toBe('/open?share=k3x9ab&v=abcdef123456');
    expect(openSpecial('/open', '?share=k3x9ab&v=abcdef123456')).toEqual({ share: 'k3x9ab', version: 'abcdef123456' });
    expect(openSpecial('/open', '?share=k3x9ab&v=<x>')).toEqual({ share: 'k3x9ab' });
    expect(openSpecial('/open', '?share=k3x9ab&v=../../x')).toEqual({ share: 'k3x9ab' });
    expect(openSpecial('/open', '?v=abcdef123456')).toBeNull();
  });
});

describe('the roll', () => {
  test('note names and numbers to MIDI', () => {
    expect(midiOf('c4')).toBe(60);
    expect(midiOf('a4')).toBe(69);
    expect(midiOf('eb3')).toBe(51);
    expect(midiOf('f#2')).toBe(42);
    expect(midiOf('c')).toBe(48);
    expect(midiOf(64)).toBe(64);
    expect(midiOf('bd')).toBeNull();
    expect(midiOf(undefined)).toBeNull();
  });
  test('notes sit on their pitch, drums on a stable row per sound', () => {
    expect(rowKey({ begin: 0, end: 1, locs: [], value: { note: 'c4', s: 'piano' } })).toEqual({ pitched: true, key: 60 });
    const bd = rowKey({ begin: 0, end: 1, locs: [], value: { s: 'bd' } });
    expect(bd.pitched).toBe(false);
    expect(rowKey({ begin: 2, end: 3, locs: [], value: { s: 'bd', n: 1 } })).toEqual(bd);
  });
});
