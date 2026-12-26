// The share-card cache does not grow for good: old cards and cards past the cap are removed.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { pruneShareCards, shareCardPng } from './card';
import { tempDir } from '../testing/tmp';

let dir: string;
let oldPath: string | undefined;
beforeEach(async () => {
  dir = await tempDir('cards-');
  // a stand-in ffmpeg that writes a small file as its output (its last argument)
  const bin = path.join(dir, 'bin');
  await fs.mkdir(bin);
  await fs.writeFile(path.join(bin, 'ffmpeg'), '#!/bin/sh\nfor last; do :; done\nprintf png > "$last"\n', { mode: 0o755 });
  oldPath = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${oldPath}`;
});
afterEach(async () => { process.env.PATH = oldPath; await fs.rm(dir, { recursive: true, force: true }); });

const DAY = 24 * 60 * 60 * 1000;
async function card(cards: string, name: string, ageMs: number) {
  const f = path.join(cards, name);
  await fs.writeFile(f, 'x');
  const t = new Date(Date.now() - ageMs);
  await fs.utimes(f, t, t);
}

test('cards older than the limit, and the oldest past the cap, are removed', async () => {
  const cards = path.join(dir, 'share-cards');
  await fs.mkdir(cards);
  await card(cards, 'old.png', 40 * DAY);
  await card(cards, 'a.png', 1 * DAY);
  await card(cards, 'b.png', 2 * DAY);
  await card(cards, 'c.png', 3 * DAY);
  await card(cards, 'x.png.1.tmp.png', 40 * DAY);   // being drawn: left alone
  const gone = await pruneShareCards(cards, { maxAgeMs: 30 * DAY, maxFiles: 2 });
  expect(gone.sort()).toEqual(['c.png', 'old.png']);
  expect((await fs.readdir(cards)).sort()).toEqual(['a.png', 'b.png', 'x.png.1.tmp.png']);
});

test('drawing a new card prunes the cache', async () => {
  const cards = path.join(dir, 'share-cards');
  await fs.mkdir(cards);
  await card(cards, 'stale.png', 365 * DAY);
  expect(await shareCardPng(dir, 'k1', { name: 'Song', maker: null, code: 's("bd")' })).not.toBeNull();
  const left = await fs.readdir(cards);
  expect(left).not.toContain('stale.png');
  expect(left.filter((n) => n.endsWith('.png'))).toHaveLength(1);
});
