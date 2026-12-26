import { expect, test } from 'vitest';
import { narrowCode } from './narrowCode';

test('one space stays before a comment at the end of a line; indents and other spaces do not change', () => {
  expect(narrowCode('arrange(\n  [4, a],          // intro\n  // verse\n  [8,  b]\t\t// drop\n)')).toBe('arrange(\n  [4, a], // intro\n  // verse\n  [8,  b] // drop\n)');
});
