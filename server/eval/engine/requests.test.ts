import { expect, test } from 'vitest';
import { CASES } from './requests';

test('60 fixed requests with their own ids, half of each group held out', () => {
  expect(CASES).toHaveLength(60);
  expect(new Set(CASES.map((c) => c.id)).size).toBe(60);
  for (const g of ['genre', 'game', 'video', 'arabic', 'edit'] as const) {
    const of = CASES.filter((c) => c.group === g);
    expect(of.filter((c) => c.half === 'held')).toHaveLength(of.length / 2);
  }
  expect(CASES.every((c) => c.code.trim().length > 0)).toBe(true);
});
