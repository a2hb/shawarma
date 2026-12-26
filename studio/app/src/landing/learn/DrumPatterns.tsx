// /learn/drum-patterns: rhythm in mini-notation. The words are per language (content/drumPatterns.*.tsx); every
// code block is in snippets.ts and checked by a test.
import { t } from '../../i18n';
import { byLang } from '../../i18n/content';
import { DRUM_PATTERNS_AR } from './content/drumPatterns.ar';
import { DRUM_PATTERNS_EN } from './content/drumPatterns.en';
import { LearnPage, type LearnPageProps } from './LearnPage';

export function DrumPatterns({ links }: LearnPageProps) {
  const c = byLang({ en: DRUM_PATTERNS_EN, ar: DRUM_PATTERNS_AR });
  return (
    <LearnPage path="/learn/drum-patterns" crumb={t('learn.guide.drums')} title={c.title} links={links} lede={c.lede()}>
      <c.Body />
    </LearnPage>
  );
}
