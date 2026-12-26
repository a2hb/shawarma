// /learn/tutorial: Strudel from zero. The words are per language (content/tutorial.*.tsx); every code block is in
// snippets.ts and checked by a test.
import { t } from '../../i18n';
import { byLang } from '../../i18n/content';
import { TUTORIAL_AR } from './content/tutorial.ar';
import { TUTORIAL_EN } from './content/tutorial.en';
import { LearnPage, type LearnPageProps } from './LearnPage';

export function Tutorial({ links }: LearnPageProps) {
  const c = byLang({ en: TUTORIAL_EN, ar: TUTORIAL_AR });
  return (
    <LearnPage path="/learn/tutorial" crumb={t('learn.guide.tutorial')} title={c.title} links={links} lede={c.lede()}>
      <c.Body />
    </LearnPage>
  );
}
