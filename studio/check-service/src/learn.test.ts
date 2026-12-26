import { expect, test } from 'vitest';
import { inspect } from './inspect';
// the code shown on the public /learn pages and the home page (plain data, no browser imports)
import { allLearnCode } from '../../app/src/landing/learn/snippets';

const snippets = allLearnCode();

test('the learn pages have code to check', () => {
  expect(snippets.length).toBeGreaterThan(80);
});

for (const { where, code } of snippets) {
  test(`learn snippet "${where}" evaluates clean with the hosted sound packs`, async () => {
    const r = await inspect(code, { packs: 'hosted' });
    expect(r.ok, r.error).toBe(true);
    expect(r.issues).toEqual([]);
  }, 60_000);
}

test('the cheat sheet names every sound in Shawarma\'s own kits', async () => {
  const { readFileSync } = await import('node:fs');
  const { SOUND_NAMES } = await import('../../app/src/landing/learn/snippets');
  const kits = JSON.parse(readFileSync(new URL('../../app/public/kits/shawarma-kits.json', import.meta.url), 'utf8'));
  // drum machine hits (808_bd) are reached through .bank(), not by name
  const own = Object.keys(kits).filter((k) => k !== '_base' && !/^\d+_/.test(k));
  const listed = new Set(SOUND_NAMES.flatMap((g) => g.names));
  expect(own.filter((k) => !listed.has(k))).toEqual([]);
});
