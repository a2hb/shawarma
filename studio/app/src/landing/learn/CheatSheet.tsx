// /learn/cheat-sheet: one dense reference page. The rows are in snippets.ts (CHEAT_SHEET); each has a runnable
// example that a check-service test evaluates. The words are per language (content/cheatSheet.*.tsx).
import { t } from '../../i18n';
import { byLang } from '../../i18n/content';
import { layOver } from '../layOver';
import { cheatKey } from './audio';
import { C, CodeText, Listen } from './Code';
import { CHEAT_SHEET_AR } from './content/cheatSheet.ar';
import { CHEAT_SHEET_EN } from './content/cheatSheet.en';
import { AddCall, canAdd, EditRow } from './LiveButtons';
import { LearnPage, type LearnPageProps } from './LearnPage';
import { CHEAT_SHEET, SOUND_NAMES } from './snippets';

/** Function names in a row's text (".lpq()", "sound()") set as code. */
const withCode = (text: string) => text.split(/(\.?[a-zA-Z]+\(\))/).map((part, i) => (i % 2 ? <C key={i}>{part}</C> : part));

export function CheatSheet({ links }: LearnPageProps) {
  const c = byLang({ en: CHEAT_SHEET_EN, ar: CHEAT_SHEET_AR });
  const sheet = layOver(CHEAT_SHEET, c.sheet);
  const sounds = layOver(SOUND_NAMES, c.sounds);
  return (
    <LearnPage path="/learn/cheat-sheet" crumb={t('learn.guide.cheatSheet')} title={c.title} wide links={links} lede={c.lede()}>

      <nav className="ld-toc" aria-label={t('learn.onThisPage')}>
        {sheet.map((g) => <a key={g.id} href={`#${g.id}`}>{g.title}</a>)}
        <a href="#sounds">{t('learn.cheat.sounds')}</a>
      </nav>

      {sheet.map((g) => (
        <section key={g.id} className="ld-sheet" aria-labelledby={g.id}>
          <h2 id={g.id}>{g.title}</h2>
          {g.intro && <p>{g.intro}</p>}
          <table>
            <thead><tr><th scope="col">{t('learn.cheat.youWrite')}</th><th scope="col">{t('learn.cheat.does')}</th><th scope="col"><span className="visually-hidden">{t('learn.listen')}</span></th></tr></thead>
            <tbody>
              {g.rows.map((r, i) => (
                <tr key={r.code}>
                  <td><code><CodeText code={r.code} /></code></td><td>{withCode(r.does)}</td>
                  <td className="ld-sheet-listen"><span className="ld-sheet-acts"><EditRow code={r.run} /><Listen clip={cheatKey(g.id, i)} name={r.run.replace(/\s*\n\s*/g, ' ')} />{canAdd(g.id, r.code) && <AddCall call={r.code} run={r.run} />}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}

      <section className="ld-sheet" aria-labelledby="sounds">
        <h2 id="sounds">{t('learn.cheat.sounds')}</h2>
        <p>{c.soundsIntro()}</p>
        <dl className="ld-terms ld-terms-wide">
          {sounds.map((g) => <div key={g.what}><dt>{g.what}</dt><dd>{g.names.map((n, i) => <span key={n}>{i > 0 && ' '}<C>{n}</C></span>)}</dd></div>)}
        </dl>
      </section>

      <p>{c.end()}</p>
    </LearnPage>
  );
}
