// The round logo for Google's Connected Apps (Gemini's account-linking screen): a square SVG
// with a circular look, at least 500 px, and a 512 px PNG under 1 MB for the console's icon field. Both are made
// from the Shawarma mark (brand/Mark.tsx) and served from public/brand/ (PNG: scripts/brand-assets.mjs).
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { SLICES } from './markPaths';

const BRAND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public/brand');

test('the SVG logo is square, at least 500 px, round, and draws the Shawarma mark', () => {
  const svg = readFileSync(path.join(BRAND, 'shawarma-logo.svg'), 'utf8');
  const w = Number(/<svg[^>]*\swidth="(\d+)"/.exec(svg)?.[1]);
  const h = Number(/<svg[^>]*\sheight="(\d+)"/.exec(svg)?.[1]);
  expect(w).toBe(h);
  expect(w).toBeGreaterThanOrEqual(500);
  expect(svg).toMatch(/viewBox="0 0 64 64"/);
  expect(svg).toMatch(/<circle cx="32" cy="32" r="32"/);
  for (const d of SLICES) expect(svg).toContain(d);
  expect(svg).not.toMatch(/<script|href=/);
});

test('the PNG logo is 512 x 512 and under 1 MB', () => {
  const file = path.join(BRAND, 'shawarma-logo.png');
  const png = readFileSync(file);
  expect(png.subarray(1, 4).toString('latin1')).toBe('PNG');
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([512, 512]);
  expect(statSync(file).size).toBeLessThan(1024 * 1024);
});

test('every icon file and badge draws the same mark as the site', () => {
  for (const f of ['favicon.svg', 'icon.svg', 'brand/shawarma-logo.svg', 'brand/music-made-with-shawarma-light.svg', 'brand/music-made-with-shawarma-dark.svg', 'game/music-made-with-shawarma-light.svg', 'game/music-made-with-shawarma-dark.svg']) {
    const svg = readFileSync(path.join(BRAND, '..', f), 'utf8');
    for (const d of SLICES) expect(svg, f).toContain(d);
  }
});
