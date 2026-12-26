import { expect, test } from 'vitest';
// @ts-expect-error a plain script (scripts/lastmods.mjs), shared with the prerender
import { fingerprint, nextLastmods, readLastmods } from '../../scripts/lastmods.mjs';
import { ALL_PUBLIC_ROUTES } from './routes';

test('a page keeps its date until its words change; a new page gets today', () => {
  const r = { title: 'T', description: 'D' };
  const same = fingerprint(r, 'words');
  expect(nextLastmods({ '/a': { hash: same, date: '2026-01-01' }, '/b': { hash: 'old', date: '2026-01-01' }, '/gone': { hash: 'x', date: '2026-01-01' } }, { '/a': same, '/b': same, '/c': same }, '2026-12-23')).toEqual({
    '/a': { hash: same, date: '2026-01-01' }, '/b': { hash: same, date: '2026-12-23' }, '/c': { hash: same, date: '2026-12-23' },
  });
  expect(fingerprint({ ...r, title: 'U' }, 'words')).not.toBe(same);
});

test('the dates on file: real days, for pages that exist', async () => {
  const file = await readLastmods() as Record<string, { hash: string; date: string }>;
  const paths = ALL_PUBLIC_ROUTES.map((r) => r.path);
  expect(Object.keys(file).filter((p) => !paths.includes(p))).toEqual([]);
  expect(Object.keys(file).length).toBeGreaterThan(55);
  for (const [p, e] of Object.entries(file)) expect(e.date, p).toMatch(/^2026-|^20[2-9]\d-/);
});
