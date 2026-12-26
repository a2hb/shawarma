// Long-form pages (Terms, Privacy, the guides, the "Made for" pages, the use cases) are content files per language
// rather than one key per sentence: the English file is the source; an Arabic one sits next to it (e.g. made/ar/…),
// and byLang picks the page's language, falling back to English until the Arabic exists.
import { lang } from './index';
import type { Lang } from '@shawarma/shared';

export function byLang<T>(versions: { en: T } & Partial<Record<Lang, T>>, l: Lang = lang()): T {
  return versions[l] ?? versions.en;
}
