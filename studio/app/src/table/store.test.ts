// A page that only looks at the table must not make the player: the player takes the address of the sounds when it
// is made (runtime/client.ts), and a page learns that address from the server first.
import { expect, test, vi } from 'vitest';

const made = vi.fn(() => { throw new Error('the player was made too early'); });
vi.mock('../runtime/client', () => ({ getRuntime: made, setSoundPacks: () => {} }));

test('subscribing to the table, reading it and learning its scenes makes no player', async () => {
  const { knowScenes, subscribeTable, tableState } = await import('./store');
  subscribeTable(() => {})();
  tableState();
  knowScenes([]);
  expect(made).not.toHaveBeenCalled();
}, 60_000); // the first import is slow on a busy machine

test('the rain recordings are files of the app', async () => {
  const { readFileSync, existsSync } = await import('node:fs');
  const urls = [...readFileSync(new URL('./sounds/ambience.ts', import.meta.url), 'utf8').matchAll(/url: '([^']+)'/g)].map((m) => m[1]);
  expect(urls.length).toBeGreaterThan(0);
  for (const u of urls) expect(existsSync(new URL(`../../public${u}`, import.meta.url)), u).toBe(true);
});
