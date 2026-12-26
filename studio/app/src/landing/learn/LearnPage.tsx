// The frame of the /learn pages: the site header, a crumb back to /learn, the guide, links to the other
// guides, a short "try it in Shawarma" block, and the footer.
import type { ReactNode } from 'react';
import { href, t } from '../../i18n';
import { defaultLinks, type LandingLinks } from '../contact';
import { Footer, SiteHeader } from '../DocPage';
import { FREE_TRIAL_REPLIES } from '../faq';
import { TRIAL_DAYS } from '../proPrices';
import { useSite } from '../site';
import { LIVE_GUIDES, LiveGuide } from './LiveButtons';
import '../landing.css';
import './live.css';

/** A guide: its path (without the language), its link in the page's language, its name and one line. */
export interface Guide { path: string; href: string; name: string; blurb: string }

/** The guides, in reading order, in the page's language. */
export function guides(): Guide[] {
  const guide = (path: string, name: string, blurb: string): Guide => ({ path, href: href(path), name, blurb });
  return [
    guide('/learn/tutorial', t('learn.guide.tutorial'), t('learn.guide.tutorialBlurb')),
    guide('/learn/drum-patterns', t('learn.guide.drums'), t('learn.guide.drumsBlurb')),
    guide('/learn/cheat-sheet', t('learn.guide.cheatSheet'), t('learn.guide.cheatSheetBlurb')),
    guide('/learn/examples', t('learn.guide.examples'), t('learn.guide.examplesBlurb')),
  ];
}

export interface LearnPageProps { links?: LandingLinks }

export function LearnPage({ path, crumb, title, lede, wide, links = defaultLinks, children }: {
  path: string; crumb?: string; title: string; lede: ReactNode; wide?: boolean; links?: LandingLinks; children: ReactNode;
}) {
  const others = guides().filter((g) => g.path !== path);
  return (
    <div className="landing ld-learn">
      <SiteHeader links={links} />
      <article className={`ld-doc ld-guide${wide ? ' ld-guide-wide' : ''}`}>
        {crumb && <nav className="ld-crumbs" aria-label={t('learn.crumbs')}><a href={links.learn}>{t('learn.crumbLearn')}</a><span aria-hidden="true">/</span><span aria-current="page">{crumb}</span></nav>}
        <h1>{title}</h1>
        <p className="ld-lede">{lede}</p>
        <LiveGuide.Provider value={LIVE_GUIDES.has(path)}>{children}</LiveGuide.Provider>
        {crumb && <TryIt links={links} />}
        {crumb && (
          <nav className="ld-more-guides" aria-labelledby="more-guides">
            <h2 id="more-guides">{t('learn.moreGuides')}</h2>
            <ul>
              {others.map((g) => <li key={g.path}><a href={g.href}>{g.name}</a><span>{g.blurb}</span></li>)}
            </ul>
          </nav>
        )}
      </article>
      <Footer links={links} />
    </div>
  );
}

/** The call to action at the end of a guide. */
export function TryIt({ links = defaultLinks }: { links?: LandingLinks }) {
  const { comingSoon, signInHref } = useSite();
  return (
    <section className="ld-try" aria-labelledby="try-it">
      <h2 id="try-it">{t('learn.try.heading')}</h2>
      <p>{t('learn.try.text', { replies: FREE_TRIAL_REPLIES, days: TRIAL_DAYS })}</p>
      <div className="ld-try-actions">
        {comingSoon
          ? <a className="ld-pill" href={`${links.home}#notify`}>{t('learn.try.notify')}</a>
          : <a className="ld-pill" href={signInHref}>{t('learn.try.start')}</a>}
        <a className="ld-navlink" href={links.pricing}>{t('learn.try.pricing')}</a>
      </div>
    </section>
  );
}
