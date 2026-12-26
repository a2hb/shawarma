import { expect, test } from 'vitest';
import { LEGAL_VERSIONS, legalChanges, MAIL_CONSENT_VERSION, MAIL_CONSENT_VERSION_BEFORE, mailConsentShown, WEEKLY_MAIL_CONSENT_VERSION } from './legal';

test('a page counts as changed when its accepted version is older or missing', () => {
  expect(legalChanges({ terms: LEGAL_VERSIONS.terms, privacy: LEGAL_VERSIONS.privacy })).toEqual([]);
  expect(legalChanges({ terms: '2000-01-01', privacy: LEGAL_VERSIONS.privacy })).toEqual(['terms']);
  expect(legalChanges({ terms: null, privacy: null })).toEqual(['terms', 'privacy']);
});

test('versions are ISO dates, so they compare as strings', () => {
  for (const v of Object.values(LEGAL_VERSIONS)) expect(v).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});

// The version stored with a yes to "Email me about my track": the words the page showed, never newer than the
// server's own.
test('the older of what the page showed and the present version; nothing sent is the wording before', () => {
  expect(mailConsentShown(MAIL_CONSENT_VERSION)).toBe(MAIL_CONSENT_VERSION);
  expect(mailConsentShown('2026-11-10')).toBe('2026-11-10');
  expect(mailConsentShown('2099-01-01')).toBe(MAIL_CONSENT_VERSION);
  for (const none of [undefined, null, '', 'yes', '20261112', 12, '2026-11-12 ', { v: 1 }]) expect(mailConsentShown(none)).toBe(MAIL_CONSENT_VERSION_BEFORE);
});

test('the wording before is older than the present one, and too old for the weekly mail', () => {
  expect(MAIL_CONSENT_VERSION_BEFORE < MAIL_CONSENT_VERSION).toBe(true);
  expect(MAIL_CONSENT_VERSION_BEFORE < WEEKLY_MAIL_CONSENT_VERSION).toBe(true);
});
