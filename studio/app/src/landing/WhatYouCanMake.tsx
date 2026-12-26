// "What you can make" (/make): the one list of the search pages, in four groups with a line each (footerLinks.ts
// listGroups), one link to the daily track (/daily) and one to the library (/library), each marked data-machine: the
// server takes a link out while its page does not exist (server/src/machines/presence.ts), so there is never a dead
// link while a machine is off. The footer links here, so every one of those pages stays 2 clicks from home. Plain
// links: nothing here needs a script.
import { defaultLinks } from './contact';
import { Footer, SiteHeader, type DocPageProps } from './DocPage';
import { HOME_ANCHORS, listGroups } from './footerLinks';
import { listCard } from './made/listCard';
import { TrackOrb } from '../songs/TrackOrb';
import { useSite } from './site';
import { href, t } from '../i18n';
import './landing.css';

export function WhatYouCanMake({ links = defaultLinks }: DocPageProps) {
  const { comingSoon } = useSite();
  return (
    <div className="landing ld-list">
      <SiteHeader links={links} />
      <article className="ld-doc ld-guide">
        <h1>{t('site.list.title')}</h1>
        <p className="ld-lede">{t('site.list.lede')}</p>
        {/* the daily track: one track a day, made by the machine and passed by its checks */}
        <div className="ld-list-doors">
        <p className="ld-list-daily" data-machine="daily"><a href={href('/daily')}>{t('site.list.daily')}</a></p>
        {/* the library: pages for one use and one sound, and the monthly loop pack; it lists published pages only */}
        <p className="ld-list-daily" data-machine="library"><a href={href('/library')}>{t('site.list.library')}</a></p>
        </div>
        <div className="ld-list-grid">
          {listGroups().map((g) => (
            <section className={`ld-list-group is-${g.id}`} key={g.id} aria-labelledby={`list-${g.id}`}>
              <h2 id={`list-${g.id}`}>{g.title}</h2>
              <p className="ld-list-line">{g.line}</p>
              <ul>{g.links.map((l) => {
                const card = g.id === 'tools' ? null : listCard(l.href);
                return <li key={l.href}><a href={l.href} className={card ? `mk mk-${card.theme}` : undefined}>{card ? <><TrackOrb picture={card.picture} /><span>{l.name}</span></> : l.name}</a></li>;
              })}</ul>
            </section>
          ))}
        </div>
        <section className="ld-try" aria-labelledby="list-end">
          <h2 id="list-end">{t('site.list.endHeading')}</h2>
          <p>{t('site.list.endText')}</p>
          <div className="ld-try-actions">
            {comingSoon
              ? <a className="ld-pill" href={`${links.home}#notify`}>{t('site.nav.getNotified')}</a>
              : <a className="ld-make ld-make-big" href={`${links.home}#${HOME_ANCHORS.make}`}>{t('site.home.makeMine')}</a>}
            <a className="ld-navlink" href={links.pricing}>{t('site.list.pricing')}</a>
          </div>
        </section>
      </article>
      <Footer links={links} />
    </div>
  );
}
