import { expect, test } from 'vitest';
import { barClass, barCount, barHeights, clock } from './main';

test('the embed player: the clock, the waveform\'s played bars and play head, heights from the peaks', () => {
  expect(clock(64)).toBe('1:04');
  expect(clock(5.9)).toBe('0:05');
  expect([0, 1, 2, 3].map((i) => barClass(i, 4, 0))).toEqual(['', '', '', '']);
  expect([0, 1, 2, 3].map((i) => barClass(i, 4, 0.5))).toEqual(['on', 'on', 'head', '']);
  expect(barHeights([0, 0.5, 1, 0.05], 2)).toEqual([50, 100]);
  expect(barHeights([0], 3)).toEqual([14, 14, 14]);
  // thin bars at any width: about 7 px each, 3.5 on a phone-wide frame, 24 to 120 of them
  expect([barCount(1066), barCount(560), barCount(230), barCount(40)]).toEqual([120, 80, 66, 24]);
});
