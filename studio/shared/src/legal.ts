// The current versions of the Terms and the Privacy page (the date each last changed in a way that matters). Bump
// one together with its page in app/src/landing/; signed-in people who accepted an older version see a one-line
// notice in the app until they dismiss it (server: users.terms_version / users.privacy_version). privacy: what the
// come-back mails record and send privacy: a shared track is public at its link under a made-up name; a friend's
// version sent back is stored and shown to the maker; a named test's last-day mail is a service notice. The Terms
// did not change. privacy: push messages (a subscription per device, what is stored, the push services, how to turn
// them off) and the small service worker. The Terms did not change. terms: where a track may be used, plan by plan
// (rights.ts): only wider than before; 3 free MP3s a month; top-ups for Free
export const LEGAL_VERSIONS = { terms: '2026-12-23', privacy: '2026-12-24' } as const;

/**
 * The wording of the sign-up sheet's yes-tick "Email me about my track" (the date it last changed in a way that
 * matters). Stored with each yes (server: users.mail_consent_version), so we know which words a person agreed to.
 * Bump it together with the words (app i18n: site.keep.mailTitle, site.keep.mailLine).
 */
export const MAIL_CONSENT_VERSION = '2026-11-12';
/**
 * The first wording that says "…and one idea a week.". The weekly mail (server: email/weekly.ts) goes only to a
 * person whose stored yes is under this version or a later one; a yes under older words keeps the come-back mails
 * and never gets the weekly mail. Never move this date forward: it marks when the promise began.
 */
export const WEEKLY_MAIL_CONSENT_VERSION = '2026-11-12';
/**
 * The wording before the present one. A page that names no version with a yes was loaded before the release that
 * made pages name it, so it showed these words at the newest. Set it to the old MAIL_CONSENT_VERSION each time that
 * one is bumped.
 */
export const MAIL_CONSENT_VERSION_BEFORE = '2026-11-11';

/**
 * The version to store with a yes: the words the PAGE showed, which the page sends with the yes (the sign-up sheet by
 * code and by Google, the Settings switch). The server stores the OLDER of that and its own: a tab opened before a
 * deploy shows the older words and must not be recorded as a yes to the newer ones. Nothing sent, or nothing that
 * reads as a date: the words before. A page can never claim words newer than the server knows.
 */
export function mailConsentShown(sent: unknown): string {
  const shown = typeof sent === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(sent) ? sent : MAIL_CONSENT_VERSION_BEFORE;
  return shown < MAIL_CONSENT_VERSION ? shown : MAIL_CONSENT_VERSION;
}
/** The query name the sign-up sheet sends the version under, beside `mail=1`. */
export const MAIL_CONSENT_QUERY = 'mv';

export type LegalPage = keyof typeof LEGAL_VERSIONS;

/** Which pages changed since the versions someone accepted (null: never recorded, i.e. before versions existed). */
export function legalChanges(accepted: { terms: string | null; privacy: string | null }): LegalPage[] {
  return (Object.keys(LEGAL_VERSIONS) as LegalPage[]).filter((k) => accepted[k] === null || accepted[k]! < LEGAL_VERSIONS[k]);
}
