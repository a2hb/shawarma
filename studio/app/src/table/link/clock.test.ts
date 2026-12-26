import { expect, test } from 'vitest';
import { createClock } from './clock';

test('the fastest answer decides; a slow way one way costs at most half of it', async () => {
  let t = 1000;
  const ways = [[200, 40], [20, 22], [30, 400]];   // ms there, ms back
  let i = 0;
  const c = createClock(async () => { const [there, back] = ways[i++ % 3]; t += there; const server = t + 5000; t += back; return server; }, () => t, async () => { t += 100; });
  const off = await c.sync(3);
  expect(Math.abs(off - 5000)).toBeLessThanOrEqual(1);
  expect(c.within()).toBe(21);
});
test('with no answer it stays as it was', async () => {
  const c = createClock(async () => { throw new Error('offline'); }, () => 1, async () => {});
  expect(await c.sync(2)).toBe(0);
});
