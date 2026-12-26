// "Change this beat by asking" under an example on the Learn pages: the home page's one free change
// (landing/tryBox.ts changeHtml: three chips and a small box), for an example of the site's own. Prerendered;
// exampleChange.ts makes it work. Open on /learn/examples; one closed line under the guides' many small beats, whose
// controls are drawn when it is opened.
import { t } from '../../i18n';
import { changeHtml } from '../tryBox';
import { useSite } from '../site';
import { canChangeExample } from './tryExamples';

export function ChangeExample({ example, open = false, openHref }: { example: string; open?: boolean; openHref: string | null }) {
  const { comingSoon } = useSite();
  if (comingSoon || !canChangeExample(example)) return null;
  return (
    <details className="ld-change-ex" data-example-change={example} data-open-href={openHref ?? undefined} data-md="skip" open={open}>
      <summary><span>{t('learn.change.title')}</span><small>{t('site.box.oneFree')}</small></summary>
      <div data-change data-change-state="open" className="ld-own-change" dangerouslySetInnerHTML={{ __html: open ? changeHtml('open', null, '', true) : '' }} />
    </details>
  );
}
