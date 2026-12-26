import { LEGAL_VERSIONS } from '@shawarma/shared';
import { DocPage, type DocPageProps, legalDate } from './DocPage';
import { byLang } from '../i18n/content';
import { privacyEn } from './legal/privacy.en';
import { privacyAr } from './legal/privacy.ar';
import { OPERATOR } from './operator';
import { FREE_EXPORT_DAYS } from './faq';

// The words are per-language content files (legal/privacy.en.tsx; privacy.ar.tsx in Phase 3).
// Every statement in them should match what the code and the hosted setup do (server/src/auth/sessions.ts,
// server/migrations, server/src/monitoring.ts + src/monitoring.ts (error reports), src/seo/analytics.ts
// (Umami), server/src/email, deploy/docker-compose.yml). Bump LEGAL_VERSIONS.privacy
// (@shawarma/shared) whenever this page changes in a way that matters.
//
// Optional services follow the build: the Umami lines appear only when the build has VITE_UMAMI_WEBSITE_ID
// and VITE_UMAMI_SRC (the same rule as the script tag); error reports are named whenever they can be on
// (SENTRY_DSN on the server, VITE_SENTRY_DSN in the build). Backup retention follows
// `restic forget --keep-daily 7 --keep-weekly 5 --keep-monthly 12` (set it to how you keep yours).
import { umamiTag } from '../seo/analytics';

const EMAIL_PROVIDER = 'Resend';
/** Umami's host when this build counts page views, else null. */
const umamiHost = (() => {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
  if (!umamiTag(env.VITE_UMAMI_WEBSITE_ID, env.VITE_UMAMI_SRC)) return null;
  try { return new URL(env.VITE_UMAMI_SRC!.trim()).host; } catch { return null; }
})();

/** Months our encrypted backups are kept at most (change it to what you do). */
export const BACKUP_MONTHS = 12;

export function Privacy({ links }: DocPageProps) {
  const page = byLang({ en: privacyEn, ar: privacyAr });
  return (
    <DocPage title={page.title} updated={legalDate(LEGAL_VERSIONS.privacy)} links={links}>
      <page.Body links={links} operator={OPERATOR} emailProvider={EMAIL_PROVIDER} umamiHost={umamiHost} backupMonths={BACKUP_MONTHS} freeExportDays={FREE_EXPORT_DAYS} />
    </DocPage>
  );
}
