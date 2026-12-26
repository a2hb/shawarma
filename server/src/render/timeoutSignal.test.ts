import { expect, test } from 'vitest';
import { timeoutSignal } from './timeoutSignal';

test('a timeout of a fraction of a millisecond count is accepted (rounded up), and it aborts', async () => {
  expect(() => AbortSignal.timeout(156923.08)).toThrow(RangeError);   // why the helper exists
  const s = timeoutSignal(5.5);
  expect(s.aborted).toBe(false);
  await new Promise((r) => setTimeout(r, 30));
  expect(s.aborted).toBe(true);
  expect(timeoutSignal(0).aborted).toBe(false);
});
