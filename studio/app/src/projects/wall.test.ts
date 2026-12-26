import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, expect, test } from 'vitest';
import { loadLang } from '../i18n';
import { readyTracks } from '../landing/homeScrollLogic';
import { MADE_SONGS } from '../landing/made/pages';
import { openRequest } from './openLink';
import { STARTERS } from './starter';
import { HOME_TWELVE, KIND_MIN, WALL_KINDS, wallKinds, wallShown, wallTracks } from './wall';

beforeAll(async () => { await loadLang('ar'); });

const PUBLIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public');

/** How many ready tracks the product ships today. A new one is a new entry in a list AND a recording. */
const SHIPPED = 65;

test(`the wall is the ${SHIPPED} ready tracks the product ships: nothing invented, each one once`, () => {
  const wall = wallTracks('en');
  expect(wall).toHaveLength(SHIPPED);
  expect(new Set(wall.map((x) => x.id)).size).toBe(SHIPPED);
  const shipped = new Set([...STARTERS.map((x) => x.id), ...MADE_SONGS.map((x) => x.id)]);
  for (const x of wall) expect(shipped.has(x.id), x.id).toBe(true);
  // the 4 template cards the screen had, and the guide's party track
  for (const id of ['house', 'ambient', 'maqam', 'breakbeat', 'halloween-party']) expect(wall.some((x) => x.id === id), id).toBe(true);
  // the simple beat is the wall's own button, not a card
  expect(wall.some((x) => x.id === 'empty-beat')).toBe(false);
});

test('every card has a recording that is in the build, its length, and code to copy', () => {
  for (const x of wallTracks('en')) {
    expect(x.src, x.id).toMatch(/^\/learn-audio\/[\w.-]+\.(mp3|m4a|ogg|wav)$/);
    expect(existsSync(path.join(PUBLIC, x.src)), `${x.id}: ${x.src}`).toBe(true);
    expect(x.seconds, x.id).toBeGreaterThanOrEqual(10);
    expect(x.code.trim().length, x.id).toBeGreaterThan(20);
    expect(x.name.trim(), x.id).not.toBe('');
    expect(x.sound.trim(), x.id).not.toBe('');
  }
});

test('"Make it mine" copies what the card played: the same code the open link of that track gives', () => {
  for (const x of wallTracks('en')) expect(openRequest('/open', `?example=${x.id}`)?.code, x.id).toBe(x.code);
});

test('a track that is another one after a change is not a card of its own', () => {
  const variants = MADE_SONGS.filter((s) => s.ask).map((s) => s.id);
  expect(variants.length).toBeGreaterThan(0);
  const wall = new Set(wallTracks('en').map((x) => x.id));
  for (const id of variants) expect(wall.has(id), id).toBe(false);
});

test('the home page\'s twelve come first, in its order', () => {
  expect(HOME_TWELVE).toHaveLength(readyTracks().length);
  expect(wallTracks('en').slice(0, 12).map((x) => x.id)).toEqual([...HOME_TWELVE]);
  // the same recordings' tracks as the home page's rows (a template's row plays its short teaser there)
  expect(readyTracks().map((r) => r.clip.replace(/^teaser-/, ''))).toEqual([...HOME_TWELVE]);
});

test(`a kind gets a chip only with ${KIND_MIN} tracks or more, and every card is of one kind`, () => {
  const wall = wallTracks('en');
  const kinds = wallKinds(wall);
  for (const k of kinds) {
    expect(k.count).toBeGreaterThanOrEqual(KIND_MIN);
    expect(wallShown(wall, k.kind)).toHaveLength(k.count);
  }
  expect(kinds.map((k) => k.kind)).toEqual(['arabic', 'games', 'calm', 'dance', 'video', 'film']);
  // the maqam template, the five Arabic game sets (projects/sets) and,, the Ramadan, maqsum, khaleeji and Hijaz
  // tracks: Arabic gets its chip
  expect(wall.filter((x) => x.kind === 'arabic')).toHaveLength(10);
  expect(wall[0].kind).toBe('arabic');
  for (const x of wall) expect(WALL_KINDS).toContain(x.kind);
  expect(wallShown(wall, null)).toHaveLength(wall.length);
});

test('no name on the wall is about a page instead of the music', () => {
  for (const l of ['en', 'ar'] as const) {
    for (const x of wallTracks(l)) {
      expect(`${x.name} ${x.sound}`, x.id).not.toMatch(/first version|first ask|written by|make_song|write_song|asking claude|agent|النسخة الأولى|الوكيل/i);
    }
  }
});

test('Arabic: every card has Arabic words, and the same tracks in the same order', () => {
  const ar = wallTracks('ar');
  expect(ar.map((x) => x.id)).toEqual(wallTracks('en').map((x) => x.id));
  for (const x of ar) {
    expect(x.name, x.id).toMatch(/[ء-ي]/);
    expect(x.sound, x.id).toMatch(/[ء-ي]/);
  }
});
