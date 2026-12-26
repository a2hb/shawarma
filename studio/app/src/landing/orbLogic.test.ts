// The home page's orb as plain rules (landing/orbLogic.ts): which level a pull reaches, where each part's ring lies, and
// what a visitor's own track may show. The page itself: home.test.tsx; in browsers: e2e-hosted/homeOrb.spec.ts.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { LEVEL_RADIUS, LOOP_SEC, NOTE_NEAR, PULL_MAX, PULL_MIN, ROAD, clampPull, isHit, joining, pullLevel, ringGroups, ringsSvg, type RingPart } from './orbLogic';

const PUBLIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public');

describe('pulling the edge', () => {
  test('a pull reaches the level whose ring it covers; the edge rests on a level', () => {
    expect([170, 288, 289, 432, 433, 492].map(pullLevel)).toEqual([0, 0, 1, 1, 2, 2]);
    expect(LEVEL_RADIUS.map(pullLevel)).toEqual([0, 1, 2]);
  });
  test('the stylesheet rests the edge on the same places', () => {
    const css = readFileSync(path.join(PUBLIC, '../src/landing/home.css'), 'utf8');
    for (const r of LEVEL_RADIUS) expect(css).toContain(`--r: calc(${r} / 500);`);
  });
  test('the edge never leaves the orb, in or out', () => {
    expect(clampPull(10)).toBe(PULL_MIN);
    expect(clampPull(900)).toBe(PULL_MAX);
    expect(PULL_MAX).toBeLessThanOrEqual(500);
  });
  test('what joins between what is heard and what was asked', () => {
    expect(joining(ROAD, 0, 2)).toEqual(['lead', 'low', 'drums']);
    expect(joining(ROAD, 1, 2)).toEqual(['drums']);
    expect(joining(ROAD, 2, 0)).toEqual([]);
  });
});

describe('the example track\'s rings', () => {
  test('four parts over three levels, one turn is the loop the files play', () => {
    expect(ROAD.map((p) => [p.id, p.level])).toEqual([['pad', 0], ['lead', 1], ['low', 1], ['drums', 2]]);
    const list = JSON.parse(readFileSync(path.join(PUBLIC, 'game/track.json'), 'utf8')) as { title: string; tracks: { theme: { frames: number; bars: number; layers: string[] } } };
    expect(list.title).toBe('The long road');
    expect(list.tracks.theme.layers).toEqual(['calm.mp3', 'tense.mp3', 'fight.mp3']);
    expect(LOOP_SEC).toBeCloseTo(list.tracks.theme.frames / 48000, 6);
    expect(list.tracks.theme.bars).toBe(4);
  });
  test('its real notes: 4 chords, 32 melody notes, 16 bass notes, 48 hits, all inside one turn', () => {
    expect(ROAD.map((p) => p.notes.length)).toEqual([4, 32, 16, 48]);
    for (const p of ROAD) for (const n of p.notes) { expect(n.at).toBeGreaterThanOrEqual(0); expect(n.at + n.len).toBeLessThanOrEqual(1.0001); }
  });
  test('every ring lies inside the edge of its own level and outside the level before it', () => {
    for (const g of ringGroups(ROAD)) {
      expect(g.outer, g.id).toBeLessThanOrEqual(LEVEL_RADIUS[g.level]);
      if (g.level) expect(g.inner, g.id).toBeGreaterThanOrEqual(LEVEL_RADIUS[g.level - 1]);
    }
  });
});

describe('rings of any track', () => {
  const part = (id: string, level: 0 | 1 | 2, kind: RingPart['kind'], n = 4): RingPart => ({ id, level, kind, notes: Array.from({ length: n }, (_, i) => ({ at: i / n, len: 1 / n, pitch: kind === 'drums' ? null : 60 + i })) });
  test('parts of one level share its band and never lie on each other', () => {
    const g = ringGroups([part('a', 0, 'chords'), part('b', 1, 'melody'), part('c', 1, 'bass'), part('d', 1, 'melody'), part('e', 2, 'drums')]);
    const sorted = [...g].sort((x, y) => x.inner - y.inner);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i].inner).toBeGreaterThanOrEqual(sorted[i - 1].outer - 0.001);
  });
  test('without levels (too few parts to make three) the parts use the whole orb', () => {
    const g = ringGroups([part('a', 0, 'melody'), part('b', 0, 'drums')], false);
    expect(Math.max(...g.map((x) => x.outer))).toBeGreaterThan(LEVEL_RADIUS[1]);
  });
  test('the drawing has numbers only (a part\'s id is the page\'s own, never the code\'s words)', () => {
    const svg = ringsSvg([part('"><script>', 0, 'melody')]);
    expect(svg).not.toContain('<script');
    expect(svg).not.toMatch(/NaN|undefined|Infinity/);
  });
});

test('a note is lit while the hand passes it, also over the join', () => {
  expect(isHit(0.5, 0.5)).toBe(true);
  expect(isHit(0.5 + NOTE_NEAR * 0.9, 0.5)).toBe(true);
  expect(isHit(0.5 + NOTE_NEAR * 1.1, 0.5)).toBe(false);
  expect(isHit(0.001, 0.999)).toBe(true);
  expect(isHit(0.49, 0.5)).toBe(false);
});
