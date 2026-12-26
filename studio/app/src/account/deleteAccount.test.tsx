// The delete-account dialog: "cancel first" is for a plan that will charge again, never for Free.
import { expect, test } from 'vitest';
import { willCharge } from './billingCopy';
import { en } from '../i18n/en';
import { ar } from '../i18n/ar';

test('only a plan that will charge again is told to cancel first', () => {
  expect(willCharge(null)).toBe(false);
  expect(willCharge({ status: 'none', cancelAtPeriodEnd: false } as never)).toBe(false);
  expect(willCharge({ status: 'active', cancelAtPeriodEnd: false } as never)).toBe(true);
  expect(willCharge({ status: 'trialing', cancelAtPeriodEnd: false } as never)).toBe(true);
  expect(willCharge({ status: 'active', cancelAtPeriodEnd: true } as never)).toBe(false);
  for (const c of [en, ar]) expect(c['account.deleteWarning']).not.toMatch(/Cancel|ألغ/);
});
