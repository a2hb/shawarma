import { expect, test } from 'vitest';
import { changesUsed, PRICES } from './plans';

test('prices: $12 / $120 (the Polar products, made by deploy/polar-setup.mjs --monthly 12 --yearly 120)', () => {
  expect(PRICES).toEqual({ month: 12, year: 120, currency: 'USD' });
});

test("a paid period as changes: Pro's $6 is 50 changes, the count follows the share spent, and agrees with the percent", () => {
  expect(changesUsed(0, 6)).toEqual({ used: 0, total: 50 });
  expect(changesUsed(2.16, 6)).toEqual({ used: 18, total: 50 });   // 36%
  expect(changesUsed(5.99, 6)).toEqual({ used: 49, total: 50 });
  expect(changesUsed(6, 6)).toEqual({ used: 50, total: 50 });
  expect(changesUsed(9, 6)).toEqual({ used: 50, total: 50 });
  expect(changesUsed(-1, 6)).toEqual({ used: 0, total: 50 });
  // the trial's $2: about 20; Free has no allowance
  expect(changesUsed(1, 2)).toEqual({ used: 10, total: 20 });
  expect(changesUsed(0, 0)).toEqual({ used: 0, total: 0 });
});
