// The public pages' extra parts (the home page's motion, the server's prices) load after the page shows. A part
// that fails to load (a phone's network drops, a stored copy names a chunk that is gone) leaves the page as it
// was prerendered: no uncaught error. An error inside a loaded part is still ours and still surfaces.
import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
import { loadOptional } from './optionalPart';

test('a part that fails to load is skipped quietly', async () => {
  const use = vi.fn();
  await expect(loadOptional(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module: /assets/prices-x.js')), use)).resolves.toBeUndefined();
  expect(use).not.toHaveBeenCalled();
});

test('a loaded part runs, and its own error is not hidden', async () => {
  const use = vi.fn();
  await loadOptional(async () => ({ n: 1 }), use);
  expect(use).toHaveBeenCalledWith({ n: 1 });
  await expect(loadOptional(async () => ({}), () => { throw new Error('ours'); })).rejects.toThrow('ours');
});

test('the public pages load every extra part through loadOptional', () => {
  const src = readFileSync(new URL('./client.ts', import.meta.url), 'utf8');
  expect(src).toMatch(/loadOptional\(/);
  expect(src).not.toMatch(/void import\(/);
});

test('the app\'s home page loads its moving parts through loadOptional too (a chunk gone after a deploy is no error)', () => {
  const src = readFileSync(new URL('../landing/Landing.tsx', import.meta.url), 'utf8');
  expect(src).toMatch(/loadOptional\(\(\) => import\('\.\/homeScroll'\)/);
  expect(src).not.toMatch(/void import\('\.\/homeScroll'\)/);
});
