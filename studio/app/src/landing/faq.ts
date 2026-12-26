// The site's questions: the home page's five (its FAQPage JSON-LD, seo/head.ts, is built from this same list, so the
// structured data never says more than the page), and the ones moved to /pricing and /learn. The questions
// themselves are per-language content files (faq.en.ts, faq.ar.ts), picked by byLang.
import type { Lang } from '@shawarma/shared';
import { byLang } from '../i18n/content';
import { lang } from '../i18n';
import { faqEn, learnFaqEn, pricingFaqEn } from './faq.en';
import { faqAr, learnFaqAr, pricingFaqAr } from './faq.ar';

export interface Faq { q: string; a: string }

/** Changes in the chat a Free account gets every week (they renew every Monday; the server's FREE_TASTE). */
export const FREE_TRIAL_REPLIES = 5;
/** Free's MP3 downloads a month (the server's FREE_MP3.perMonth; a server test keeps them equal). */
export const FREE_MP3S = 3;

/** Days Free keeps exported audio (the server's PLANS.free.exportRetentionDays; a server test keeps them equal). */
export const FREE_EXPORT_DAYS = 30;

/** The home page's questions in a language. */
export const faqFor = (l: Lang = lang()): readonly Faq[] => byLang({ en: faqEn, ar: faqAr }, l)();

/** The pricing page's questions in a language. */
export const pricingFaqFor = (l: Lang = lang()): readonly Faq[] => byLang({ en: pricingFaqEn, ar: pricingFaqAr }, l)();

/** The Learn page's questions in a language. */
export const learnFaqFor = (l: Lang = lang()): readonly Faq[] => byLang({ en: learnFaqEn, ar: learnFaqAr }, l)();
