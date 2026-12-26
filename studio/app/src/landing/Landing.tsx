// The signed-out front page of Shawarma. The first view: one sentence and who it is for, the track box with three
// ideas (landing/tryBox.ts makes the visitor's own track, no account), and the orb: a real track drawn from its own
// notes, to play and to pull from calm to fight. Then three jobs (games, game nights, videos), the code, the ready
// tracks folded, the price, the questions, the footer. All the recordings are ones the site already ships. What
// moves is homeScroll.ts (orbPlay.ts, codeSwap.ts, miniPlayer.ts); what is on the page is homeScrollLogic.ts.
// Prerendered (seo/render.tsx) and brought to life by seo/client.ts on the public site; rendered by React in the
// app.
import { useEffect } from 'react';
import { Footer, SiteHeader } from './DocPage';
import { defaultLinks, type LandingLinks } from './contact';
import { DEFAULT_PRICES, TRIAL_DAYS, usd } from './proPrices';
import { faqFor, FREE_TRIAL_REPLIES } from './faq';
import { NotifyForm } from './SoonForms';
import { SongBox } from './SongBox';
import { Orb, OrbDeck } from './Orb';
import { CodeSection, Doors, ReadyList } from './HomeSections';
import './landing.css';
import './home.css';
import { installSignIn } from '../seo/inAppBrowser';
import { loadOptional } from '../seo/optionalPart';
import { installTracking } from '../seo/track';
import { installSongTaps, installTryBox } from './tryBox';
import { installListen } from './learn/listen';
import { boxStyles } from './homeScrollLogic';
import { installReadyTracks } from './readyTracks';
import { installStartHere } from './startHere';
import { t } from '../i18n';
import { rich } from '../i18n/rich';

export interface LandingProps {
  /** Where "Continue with Google" goes (the server's /auth/google). */
  signInHref: string;
  /** Why the last sign-in failed, in plain words. */
  error?: string;
  links?: LandingLinks;
  /** Before the editor opens: the notify form instead of sign-in. */
  comingSoon?: boolean;
  /** Opens the email sheet at once (signed out at /open in an in-app browser, where Google can't sign in). */
  openSignIn?: boolean;
  /** Signed out at /open?try=<id>: that track shows in the song box's place, to play and to keep (tryBox.ts). */
  tryId?: string;
}

export function Landing({ signInHref, error, links = defaultLinks, comingSoon = false, openSignIn = false, tryId }: LandingProps) {
  // Continue with email opens the code sheet; in TikTok's / Instagram's browsers (where Google can't sign in)
  // email comes first and the way out to the real browser is shown
  useEffect(() => installSignIn(document, openSignIn ? { search: '?inapp=1' } : {}), []);
  useEffect(() => installTracking(document), []);
  useEffect(() => { installListen(document); }, []);
  useEffect(() => installSongTaps(document), []);
  useEffect(() => installReadyTracks(document), []);
  useEffect(() => installStartHere(document), []);
  // the song box: the visitor's own song when there is budget for it (tryBox.ts), else the sign-up
  useEffect(() => {
    if (comingSoon) return undefined;
    let undo = () => {};
    let gone = false;
    void installTryBox(document, tryId ? { songId: tryId } : {}).then((u) => { if (gone) u(); else undo = u; });
    return () => { gone = true; undo(); };
  }, []);
  // the orb, the code section, the "Now playing" pill (homeScroll.ts)
  useEffect(() => {
    let gone = false;
    let undoHome: (() => void) | null = null;
    void loadOptional(() => import('./homeScroll'), (m) => { if (!gone) undoHome = m.installHome(document); });
    return () => { gone = true; undoHome?.(); };
  }, []);

  const month = <span data-price="month">{usd(DEFAULT_PRICES.month)}</span>;
  const year = <span data-price="year">{usd(DEFAULT_PRICES.year)}</span>;
  return (
    <div className={`landing ld-home${comingSoon ? ' ld-soon' : ''}`}>
      <SiteHeader links={links} signInSheet />

      {/* 1. the first view: the words and the box, then the orb with its levels */}
      <section className="ld-hero hm-hero" aria-labelledby="ld-title">
        <div className="hm-words">
          <h1 id="ld-title">{t('site.home.title')}</h1>
          <p className="hm-lede">{t('site.home.promise')}</p>
          {/* one tap, sound: the orb's track with all its parts (orbPlay.ts) */}
          <button type="button" className="hm-hear" data-hear-now="" data-on="false" data-taps-ok=""><span className="hm-play-tri" aria-hidden="true" /><span data-hear-word="">{t('site.home.hearNow')}</span></button>
          {comingSoon ? <>
            <NotifyForm />
            <span className="ld-free">{rich('site.home.soonFree', { days: TRIAL_DAYS, month, year, pricing: (c) => <a href={links.pricing}>{c}</a> })}</span>
          </> : <>
            {/* why a sign-in failed: the server's /?error= too (seo/signInError.ts) */}
            {error && <p className="ld-error" role="alert">{error}</p>}
            <span data-signin-error hidden />
            <SongBox placeholder={t('site.box.hint')} styles={boxStyles()} />
          </>}
        </div>
        <Orb />
        <OrbDeck like={!comingSoon} />
      </section>

      {/* 2 to 4. three jobs, the code, the ready tracks (startHere.ts counts their links and fills today's track) */}
      <div data-start-here>
        <Doors />
        <CodeSection />
        <ReadyList make={!comingSoon} />
      </div>

      {/* 5. the price, the action again, and the way in for people with an account */}
      <section className="hm-sec hm-price" aria-labelledby="hm-price">
        <h2 id="hm-price" className="hm-h">{t('site.home.price')}</h2>
        <p className="hm-price-line">
          {rich('site.home.priceLine', { replies: FREE_TRIAL_REPLIES, month, year, days: TRIAL_DAYS, pricing: (c) => <a href={links.pricing}>{c}</a> })}
        </p>
        {comingSoon
          ? <a className="ld-make hm-price-make" href="#notify">{t('site.nav.getNotified')}</a>
          : <><a className="ld-make hm-price-make" href="#ld-title">{t('site.home.makeMine')}</a><HaveAccount signInHref={signInHref} links={links} /></>}
      </section>

      {/* 6. the questions, short, above the footer (shown in full: the FAQPage JSON-LD is the same list, seo/head.ts) */}
      <section className="hm-sec hm-faq" id="faq" aria-labelledby="hm-faq">
        <h2 id="hm-faq" className="hm-h">{t('site.home.questions')}</h2>
        <dl>
          {faqFor().map((f) => <div key={f.q}><dt>{f.q}</dt><dd>{f.a}</dd></div>)}
        </dl>
      </section>

      <Footer links={links} />
      <MiniPlayer />
    </div>
  );
}

/** "Now playing", once the first view has left the screen: whatever the page plays (miniPlayer.ts shows and wires it). */
function MiniPlayer() {
  return (
    <aside className="hm-mini" aria-label={t('site.mini.label')} data-mini data-on="false" hidden>
      <button type="button" className="hm-mini-btn" data-mini-toggle aria-label={t('site.mini.play')} />
      <b data-mini-name /><span data-mini-state>{t('site.mini.playing')}</span>
    </aside>
  );
}

/** Under the price: sign in for people with an account, and what continuing agrees to. */
export function HaveAccount({ signInHref, links }: { signInHref: string; links: LandingLinks }) {
  return (
    <>
      <div className="ld-cta ld-cta-quiet">
        <span className="ld-cta-label">{t('site.home.haveAccount')}</span>
        <a className="ld-pill ld-pill-line ld-google" href={signInHref}><GoogleMark />{t('site.home.google')}</a>
        <EmailButton />
      </div>
      <p className="ld-agree">{rich('site.home.agree', { terms: (c) => <a href={links.terms}>{c}</a>, privacy: (c) => <a href={links.privacy}>{c}</a> })}</p>
    </>
  );
}

/** Opens the email code sheet (seo/emailSignIn.ts, wired by installSignIn). */
export function EmailButton() {
  return <button type="button" className="ld-pill ld-pill-line ld-email" data-email-signin="">{t('site.home.email')}</button>;
}

function GoogleMark() {
  return (
    <svg className="ic ic-4-5" viewBox="0 0 18 18" aria-hidden="true">
      <path style={{ fill: 'var(--brand-google-blue)' }} d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z" />
      <path style={{ fill: 'var(--brand-google-green)' }} d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z" />
      <path style={{ fill: 'var(--brand-google-yellow)' }} d="M3.97 10.72A5.41 5.41 0 0 1 3.68 9c0-.6.1-1.18.29-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.05l3.01-2.33z" />
      <path style={{ fill: 'var(--brand-google-red)' }} d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z" />
    </svg>
  );
}
