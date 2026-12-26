// /learn/examples: the New project templates (projects/templates.ts, checked by check-service/src/templates.test.ts),
// each with its code, what to listen for, and things to ask the assistant. The words are per language
// (content/examples.*.tsx, and the templates' own words: templatesFor).
import { lang, t } from '../../i18n';
import { byLang } from '../../i18n/content';
import { openExampleHref } from '../../projects/openLink';
import { templatesFor } from '../../projects/templates';
import { useSite } from '../site';
import { exampleKey } from './audio';
import { Code } from './Code';
import { EXAMPLES_AR } from './content/examples.ar';
import { EXAMPLES_EN } from './content/examples.en';
import { LearnPage, type LearnPageProps } from './LearnPage';

export function Examples({ links }: LearnPageProps) {
  const { comingSoon } = useSite();
  const c = byLang({ en: EXAMPLES_EN, ar: EXAMPLES_AR });
  const templates = templatesFor(lang());
  return (
    <LearnPage path="/learn/examples" crumb={t('learn.examples.crumb')} title={c.title} wide links={links} lede={c.lede()}>

      <nav className="ld-toc" aria-label={t('learn.examples.toc')}>
        {templates.map((x) => <a key={x.id} href={`#${x.id}`}>{x.name}</a>)}
      </nav>

      {templates.map((x) => {
        const n = c.notes[x.id];
        return (
          <section key={x.id} className="ld-example" aria-labelledby={x.id}>
            <h2 id={x.id}>{x.name}</h2>
            <p className="ld-example-what">{x.description}</p>
            <Code code={x.code.trimEnd()} label={t('learn.codeOf', { name: x.name })} listen={exampleKey(x.id)} player={x.name} open={openExampleHref(x.id)} />
            {n && <>
              <h3>{t('learn.examples.listenFor')}</h3>
              <p>{n.listen()}</p>
              <h3>{t('learn.examples.askFor')}</h3>
              <ul className="ld-asks ld-asks-small">
                {n.ask.map((a) => <li key={a} className="ld-ask"><span className="ld-you">{t('learn.you')}</span>{a}</li>)}
              </ul>
            </>}
          </section>
        );
      })}

      <p className="ld-after">{c.open(comingSoon)}</p>
    </LearnPage>
  );
}
