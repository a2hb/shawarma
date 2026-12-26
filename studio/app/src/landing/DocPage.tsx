// The shared frame for the short pages linked from the landing footer (pricing, privacy, terms, source code).
import type { ReactNode } from 'react';
import { Mark } from '../brand/Mark';
import { defaultLinks, type LandingLinks } from './contact';
import { footerGroups, type FooterLink } from './footerLinks';
import { useSite } from './site';
import { formatDate as formatDateIn, LANG_NAMES } from '@shawarma/shared';
import { appPath, lang, t, type Lang } from '../i18n';
import { LangSwitch } from '../i18n/LangSwitch';
import './landing.css';

export interface DocPageProps { links?: LandingLinks }

/**
 * The footer of every public page: the name with one line, 14 plain links in 4 groups (footerLinks.ts), then the
 * language and the year. The "Made for" pages are on the list page it links ("What you can make"), not here.
 */
export function Footer({ links }: { links: LandingLinks }) {
  const { path } = useSite();
  return (
    <footer className="ld-foot">
      <div className="ld-foot-top">
        <div className="ld-foot-brand">
          <a className="wordmark" href={links.home}><Mark size={28} />Shawarma</a>
          <p>{t('site.foot.line')}</p>
        </div>
        <nav className="ld-foot-groups" aria-label={t('site.foot.groupsLabel')}>
          {footerGroups(links).map((g) => (
            <div className="ld-foot-group" key={g.title}>
              <h2>{g.title}</h2>
              <ul>{g.links.map((l) => <li key={l.href} data-machine={l.machine}><FooterAnchor link={l} /></li>)}</ul>
            </div>
          ))}
        </nav>
      </div>
      <div className="ld-foot-row">
        <span className="ld-foot-lang" role="group" aria-label={t('site.foot.language')}>
          <b lang={lang()}>{LANG_NAMES[lang()]}</b>
          <LangSwitch className="ld-foot-switch" path={path === undefined ? undefined : appPath(path)} />
        </span>
        <span className="ld-foot-copy"><bdi dir="ltr">{`© ${new Date().getFullYear()} Shawarma`}</bdi></span>
      </div>
    </footer>
  );
}

function FooterAnchor({ link }: { link: FooterLink }) {
  return link.external ? <a href={link.href} rel="me noopener" target="_blank">{link.name}</a> : <a href={link.href}>{link.name}</a>;
}

/** The one header of every public page: the name, Learn, Developers, Pricing and Contact, and Sign in (or Get notified). */
/**
 * Light / dark switch for the public pages. Plain markup: public/theme.js handles the click (the pages are
 * prerendered without React) and keeps aria-pressed in step; the choice is the same one Settings saves.
 */
export function ThemeToggle() {
  return (
    <button type="button" className="ld-theme" data-theme-toggle="" aria-label={t('site.nav.darkMode')} aria-pressed="false" title={t('site.nav.lightOrDark')}>
      <svg className="ic ic-4-5 ld-theme-moon" viewBox="0 0 18 18" aria-hidden="true"><path d="M14.5 11.2A6.2 6.2 0 0 1 6.8 3.5a6.2 6.2 0 1 0 7.7 7.7z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" /></svg>
      <svg className="ic ic-4-5 ld-theme-sun" viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="3.2" fill="none" stroke="currentColor" strokeWidth="1.4" /><path d="M9 1.8v1.8M9 14.4v1.8M1.8 9h1.8M14.4 9h1.8M3.9 3.9l1.3 1.3M12.8 12.8l1.3 1.3M3.9 14.1l1.3-1.3M12.8 5.2l1.3-1.3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
    </button>
  );
}

/** `signInSheet`: Sign in opens the sheet with Google and the email code (the home page; seo/inAppBrowser.ts). */
export function SiteHeader({ links, signInSheet = false }: { links: LandingLinks; signInSheet?: boolean }) {
  const { comingSoon, signInHref, path } = useSite();
  /** aria-current on the link to the page you are on (Learn for every guide under it). */
  const here = (href: string) => (path === href || (href === links.learn && path?.startsWith(`${links.learn}/`)) ? 'page' as const : undefined);
  return (
    <header className="ld-nav">
      <a className="ld-brand" href={links.home}><span className="ld-brand-tile"><Mark size={30} /></span><span className="ld-brand-name">Shawarma</span></a>
      <nav aria-label={t('site.nav.label')}>
        {/* the links in the row (wider screens) */}
        <span className="ld-navrow">
          <a className="ld-navlink" href={links.learn} aria-current={here(links.learn)}>{t('site.nav.learn')}</a>
          <a className="ld-navlink" href={links.developers} aria-current={here(links.developers)}>{t('site.nav.developers')}</a>
          <a className="ld-navlink" href={links.pricing} aria-current={here(links.pricing)}>{t('site.nav.pricing')}</a>
          <a className="ld-navlink" href={links.contact} aria-current={here(links.contact)}>{t('site.nav.contact')}</a>
          <LangSwitch className="ld-navlink ld-lang" path={path === undefined ? undefined : appPath(path)} />
          <ThemeToggle />
        </span>
        {comingSoon ? <a className="ld-pill" href={`${links.home}#notify`}>{t('site.nav.getNotified')}</a> : <>
          <a className="ld-pill" href={signInHref} data-signin-sheet={signInSheet ? '' : undefined}>{t('site.nav.signIn')}</a>
        </>}
        {/* phones: the same links behind one menu button, so the name and Sign in have room (no script needed) */}
        <details className="ld-navmenu">
          <summary aria-label={t('site.nav.menu')}>
            <svg className="ic ic-5" viewBox="0 0 20 20" aria-hidden="true"><path d="M3.5 6h13M3.5 10h13M3.5 14h13" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
          </summary>
          <div className="ld-navmenu-panel">
            <a className="ld-navmenu-link" href={links.learn} aria-current={here(links.learn)}>{t('site.nav.learn')}</a>
            <a className="ld-navmenu-link" href={links.developers} aria-current={here(links.developers)}>{t('site.nav.developers')}</a>
            <a className="ld-navmenu-link" href={links.pricing} aria-current={here(links.pricing)}>{t('site.nav.pricing')}</a>
            <a className="ld-navmenu-link" href={links.contact} aria-current={here(links.contact)}>{t('site.nav.contact')}</a>
            <LangSwitch className="ld-navmenu-link ld-lang" path={path === undefined ? undefined : appPath(path)} />
            <span className="ld-navmenu-theme">{t('site.nav.darkMode')} <ThemeToggle /></span>
          </div>
        </details>
      </nav>
    </header>
  );
}

export function DocPage({ title, updated, wide, links = defaultLinks, children, className }: { title: string; updated?: string; wide?: boolean; links?: LandingLinks; children: ReactNode; className?: string }) {
  return (
    <div className={className ? `landing ${className}` : 'landing'}>
      <SiteHeader links={links} />
      <article className={`ld-doc${wide ? ' ld-doc-wide' : ''}`}>
        <h1>{title}</h1>
        {updated && <p className="ld-updated">{t('site.doc.updated', { date: updated })}</p>}
        {children}
      </article>
      <Footer links={links} />
    </div>
  );
}

/** "October 16, 2026" for a LEGAL_VERSIONS date, in the page's language (the Gregorian calendar in Arabic too). */
/** A legal page's date: "16 October 2026" in English (day first, as since the start), «16 أكتوبر 2026» in Arabic
 *  (Gregorian months, Western digits). */
export const legalDate = (iso: string, l: Lang = lang()) => {
  const d = new Date(`${iso}T00:00:00Z`);
  const opts = { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC', calendar: 'gregory' } as const;
  return l === 'en' ? d.toLocaleDateString('en-GB', opts) : formatDateIn(l, d, opts);
};

/** A link to the contact page (every message to us goes through its form). */
export function ContactLink({ children, href: to = defaultLinks.contact }: { children?: ReactNode; href?: string }) {
  return <a href={to}>{children ?? t('site.doc.contactForm')}</a>;
}
