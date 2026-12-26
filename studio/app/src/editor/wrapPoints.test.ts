import { expect, test } from 'vitest';
import { chainBreaks } from './wrapPoints';

test('a break point before each chained call, none inside strings of plain calls or numbers', () => {
  const code = '  .s("sawtooth").lpf(700).decay(.15).sustain(0)';
  expect(chainBreaks(code).map((i) => code.slice(i, i + 4))).toEqual(['.lpf', '.dec', '.sus']);
  expect(chainBreaks('note("<c e>").gain(.5)')).toEqual([13]);
  expect(chainBreaks('x = 0.5; f(.25)')).toEqual([]);
  expect(chainBreaks('stack(a, b)\n  .room(.3)')).toEqual([14]);
});
