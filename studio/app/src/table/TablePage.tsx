// /table: the game table for anyone. The room fills the first screen; under it, what it does at the table, how to
// make one's own, and the plain answers about the AI. Prerendered; the room is made live by mountPublic.tsx
// (seo/client.ts loads it, Root.tsx uses the same page in dev).
import { defaultLinks } from '../landing/contact';
import { Footer, SiteHeader, type DocPageProps } from '../landing/DocPage';
import { href, t, type MessageKey } from '../i18n';
import { rich } from '../i18n/rich';
import { openExampleHref } from '../projects/openLink';
import { readyName } from './doc';
import { READY_IDS } from './ready';
import { PublicRoom } from './PublicRoom';
import './tablePage.css';

export const TABLE_PATH = '/table';
/** The home page with the words of a set in its box. */
export const makeTableHref = () => href(`/?ask=${encodeURIComponent(t('table.page.ask'))}`);

export function TablePage({ links = defaultLinks }: DocPageProps) {
  return (
    <div className="landing tbp">
      <SiteHeader links={links} />
      <div className="tbp-room" data-table-room=""><PublicRoom /></div>
      <main className="tbp-body">
        <p className="tbp-ai">{t('table.page.aiLine')}</p>
        <section aria-labelledby="tbp-what">
          <h2 id="tbp-what">{t('table.page.whatTitle')}</h2>
          <ul className="tbp-what">
            {[1, 2, 3, 4].map((n) => <li key={n}><h3>{t(`table.page.what${n}` as MessageKey)}</h3><p>{t(`table.page.what${n}Text` as MessageKey)}</p></li>)}
          </ul>
          <p className="tbp-keys">{t('table.keys')}</p>
        </section>
        <section aria-labelledby="discord">
          <h2 id="discord">{t('table.page.useTitle')}</h2>
          <p>{t('table.page.useLead')}</p>
          <ul className="tbp-what tbp-use">
            {[1, 2, 3].map((n) => <li key={n}><h3>{t(`table.page.use${n}` as MessageKey)}</h3><ol>{[1, 2, 3].map((s) => <li key={s}>{t(`table.page.use${n}.${s}` as MessageKey)}</li>)}</ol></li>)}
          </ul>
        </section>
        <section className="tbp-own" aria-labelledby="tbp-own">
          <h2 id="tbp-own">{t('table.page.own')}</h2>
          <p>{t('table.page.ownText')}</p>
          <a className="tbp-go" href={makeTableHref()}>{t('table.page.ownGo')}</a>
          <h3>{t('table.page.fromReady')}</h3>
          <p className="tbp-from">{READY_IDS.map((id) => <a key={id} href={href(openExampleHref(`table-${id}`))}>{readyName(id)}</a>)}</p>
        </section>
        <section className="tbp-faq" aria-labelledby="tbp-faq">
          <h2 id="tbp-faq">{t('table.page.faqTitle')}</h2>
          {[1, 2, 3, 4].map((n) => <div key={n}><h3>{t(`table.page.q${n}` as MessageKey)}</h3><p>{n === 3 ? rich('table.page.a3', { a: (c) => <a href="https://tabletopaudio.com" rel="noopener" target="_blank">{c}</a> }) : t(`table.page.a${n}` as MessageKey)}</p></div>)}
        </section>
      </main>
      <Footer links={links} />
    </div>
  );
}
