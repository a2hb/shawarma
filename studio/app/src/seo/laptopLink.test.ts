// The laptop end of "Send to my laptop": /open?link=<secret> is read only from /open, only a well-formed secret.
import { expect, test } from 'vitest';
import { linkToken } from './laptopLink';

test('the link\'s secret comes from /open?link= only', () => {
  const t = 'A'.repeat(43);
  expect(linkToken('/open', `?link=${t}`)).toBe(t);
  expect(linkToken('/open', '?link=a_b-C'.padEnd(30, 'x'))).toBe('a_b-C'.padEnd(24, 'x'));
  expect(linkToken('/', `?link=${t}`)).toBeNull();
  expect(linkToken('/open', '?try=abcdefghij12')).toBeNull();
  expect(linkToken('/open', '?link=short')).toBeNull();
  expect(linkToken('/open', '?link=%3Cscript%3E'.padEnd(40, 'x'))).toBeNull();
});
