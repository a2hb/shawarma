// The bench's cases still load: every case names a starting track that exists.
import { expect, test } from 'vitest';
import { CASES } from './cost-cases';

test('every bench case has its starting code and a request', () => {
  expect(CASES.length).toBeGreaterThan(10);
  for (const c of CASES) {
    expect(typeof c.code, c.id).toBe('string');
    expect(c.message.trim(), c.id).not.toBe('');
  }
});
