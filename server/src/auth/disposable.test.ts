// Temporary inboxes are refused by email sign-in; everyday providers never are.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { DISPOSABLE_FILE, isDisposable, parseDomains } from './disposable';

test('temporary inboxes and their subdomains are refused; everyday addresses are not', () => {
  for (const e of ['a@mailinator.com', 'x@10MinuteMail.com', 'b@guerrillamail.com', 'c@temp-mail.org', 'd@sub.mailinator.com']) expect(isDisposable(e), e).toBe(true);
  for (const e of ['sam@gmail.com', 'a@outlook.com', 'b@icloud.com', 'c@proton.me', 'd@company.sa', 'no-at-sign', 'e@musicfan-mailinator.sa']) expect(isDisposable(e), e).toBe(false);
});

test('the list: thousands of domains, comments skipped, no everyday provider in it', () => {
  const list = parseDomains(readFileSync(DISPOSABLE_FILE, 'utf8'));
  expect(list.size).toBeGreaterThan(5000);
  expect([...list].some((d) => d.startsWith('#'))).toBe(false);
  for (const d of ['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'yahoo.com', 'icloud.com', 'proton.me']) expect(list.has(d), d).toBe(false);
});
