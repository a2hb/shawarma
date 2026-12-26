import { LEGAL_VERSIONS } from '@shawarma/shared';
import { DocPage, type DocPageProps, legalDate } from './DocPage';
import { byLang } from '../i18n/content';
import { href } from '../i18n';
import { termsEn } from './legal/terms.en';
import { termsAr } from './legal/terms.ar';
import { OPERATOR } from './operator';
import { DEFAULT_PRICES, STUDIO_PRICES, TRIAL_DAYS, usd } from './proPrices';
import { FREE_EXPORT_DAYS, FREE_MP3S } from './faq';

// A template, not legal advice: read it, change it to what you do, and have it checked before you offer the site to
// others. The words are per-language content files (legal/terms.en.tsx, terms.ar.tsx); the operator's name comes from
// operator.ts. Bump LEGAL_VERSIONS.terms (@shawarma/shared) whenever this page changes in a way that matters.

export function Terms({ links }: DocPageProps) {
  const page = byLang({ en: termsEn, ar: termsAr });
  return (
    <DocPage title={page.title} updated={legalDate(LEGAL_VERSIONS.terms)} links={links}>
      <page.Body links={links} operator={OPERATOR} pricing={links?.pricing ?? href('/pricing')}
        month={usd(DEFAULT_PRICES.month)} year={usd(DEFAULT_PRICES.year)} studioMonth={usd(STUDIO_PRICES.month)} studioYear={usd(STUDIO_PRICES.year)} trialDays={TRIAL_DAYS} freeExportDays={FREE_EXPORT_DAYS} freeMp3s={FREE_MP3S} />
    </DocPage>
  );
}
