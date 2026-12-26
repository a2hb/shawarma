// Visitors who tap a link inside TikTok, Instagram and the like land in the app's own browser, where Google
// refuses to sign anyone in ("Error 403: disallowed_useragent"). There the public pages put "Continue with
// email" first and hide Google, and offer the way out to the real browser next to it: on Android one tap (an
// intent for Chrome), on iPhone "Open in Safari" plus the two taps of the app's own menu. Every sign-in link
// opens the email sheet instead of Google. Anyone who stays can sign in by email; the page works as usual.
import { IN_APP_NAMES, inAppBrowser, openInBrowserUrl, platformOf, type InAppBrowser, type Platform } from '@shawarma/shared/src/inAppBrowser';
import { openEmailSignIn, pendingCode, type PendingCode } from './emailSignIn';
import { track } from './track';
import { t } from '../i18n';
import './inAppBrowser.css';

export { inAppBrowser };

/** This page without the server's `inapp=1` marker (the way out opens the same page in the real browser). */
export function pageUrl(href: string): string {
  const here = new URL(href);
  here.searchParams.delete('inapp');
  return here.href;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);

// a small arrow pointing up and to the right, where the app's ••• menu is
const POINTER = '<svg class="ic ic-4 inapp-pointer" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 11.5l7-7M6 4.5h5.5V10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** The way out to the real browser, for `app` on `platform`, opening `href`. Plain markup (see emailSignIn.ts). */
export function wayOutHtml(app: InAppBrowser, platform: Platform, href: string): string {
  const url = openInBrowserUrl(pageUrl(href), platform);
  const name = app === 'webview' ? t('site.inApp.thisApp') : IN_APP_NAMES[app];
  const button = !url ? '' : platform === 'android'
    ? `<a class="ld-pill ld-pill-line" href="${url}">${esc(t('site.inApp.chrome'))}</a>`
    : `<a class="ld-pill ld-pill-line" href="${url}">${esc(t('site.inApp.safari'))}</a>`;
  // the hint's <b>…</b> (catalogue markup) become <strong>
  const hint = esc(t(url ? 'site.inApp.orTap' : 'site.inApp.tap')).replace(/&#60;b&#62;(.*?)&#60;\/b&#62;/g, '<strong>$1</strong>');
  return `
    <div class="inapp-way" data-inapp-way>
      <p class="inapp-why">${esc(t('site.inApp.why', { app: name }))}</p>
      <div class="inapp-actions">
        ${button}
        <p class="inapp-hint">${hint}${POINTER}</p>
      </div>
    </div>`;
}

/**
 * The way out as the sign-in sheet shows it: it leads where the sign-in leads (Keep this track: /open?try=<id>, which
 * also works in the other browser, where this phone's cookie is not). A sign-in with nowhere special to go keeps the page.
 */
export function wayOutFor(app: InAppBrowser, platform: Platform, href: string, returnTo: string): string {
  const own = returnTo.startsWith('/') && !returnTo.startsWith('//') && returnTo !== '/';
  return wayOutHtml(app, platform, own ? new URL(returnTo, href).href : href);
}

/** The return path a sign-in link carries (`/auth/google?return=...`), else '/'. */
export function returnOf(href: string | null | undefined): string {
  if (!href) return '/';
  try {
    const r = new URL(href, 'http://x.invalid').searchParams.get('return');
    return r && r.startsWith('/') && !r.startsWith('//') ? r : '/';
  } catch { return '/'; }
}

export interface SignInEnv { ua?: string; href?: string; search?: string }

/**
 * Wires the page's sign-in: "Continue with email" buttons ([data-email-signin]) open the email sheet, and in
 * an in-app browser the page is marked (html[data-inapp]: Google hidden, email first), the way out is shown
 * under each sign-in, and every Google link opens the sheet instead. `?inapp=1` (the server's /auth/google
 * sent the visitor back) opens it at once. Returns a function that undoes it (the app's Landing unmounting).
 */
export function installSignIn(doc: Document, env: SignInEnv = {}): () => void {
  const ua = env.ua ?? navigator.userAgent;
  const href = env.href ?? location.href;
  const search = env.search ?? location.search;
  const app = inAppBrowser(ua);
  const platform = platformOf(ua);
  const wayOut = app ? wayOutHtml(app, platform, href) : '';
  const added: Element[] = [];
  // `keep`: the sign-up sheet that a track's Keep button opens ("Keep your track": the yes-tick, Google, the code)
  const open = (returnTo: string, resume?: PendingCode, keep = false, google = false) =>
    openEmailSignIn(doc, { returnTo, wayOut: app ? wayOutFor(app, platform, href, returnTo) : '', ...(resume ? { resume } : {}), ...(keep ? { keep: true } : {}), ...(google ? { google: true } : {}), noGoogle: Boolean(app) });

  if (app) {
    doc.documentElement.dataset.inapp = app;
    doc.querySelectorAll('.ld-cta').forEach((cta) => {
      const email = cta.querySelector<HTMLElement>('[data-email-signin]');
      if (!email) return;
      // email first, as the main button
      email.classList.remove('ld-pill-line');
      const label = cta.querySelector(':scope > .ld-cta-label');
      if (label) label.after(email); else cta.prepend(email);
      // the way out right under it
      const block = doc.createElement('div');
      block.innerHTML = wayOut;
      const way = block.firstElementChild!;
      email.after(way);
      added.push(way);
    });
  }

  const onClick = (e: MouseEvent) => {
    const target = e.target as Element | null;
    const emailButton = target?.closest?.('[data-email-signin]');
    if (emailButton) {
      e.preventDefault();
      track('start-email', {}, doc.defaultView ?? window);
      const google = emailButton.closest('.ld-cta')?.querySelector('a[href^="/auth/google"]');
      // data-return: the path itself (the song box's "Keep this song" -> /open?try=<id>); else the Google link's return
      const path = emailButton.getAttribute('data-return');
      open(path && path.startsWith('/') && !path.startsWith('//') ? path : returnOf(google?.getAttribute('href')), undefined, emailButton.hasAttribute('data-try-keep'));
      return;
    }
    // the home page's Sign in: Google and the code in one sheet (without this script the link goes to Google)
    const signIn = target?.closest?.('a[data-signin-sheet]');
    if (signIn) {
      e.preventDefault();
      track('sign-in-open', {}, doc.defaultView ?? window);
      open(returnOf(signIn.getAttribute('href')), undefined, false, true);
      return;
    }
    if (!app) return;
    const google = target?.closest?.('a[href^="/auth/google"]');
    if (!google) return;
    e.preventDefault();
    track('start-email', {}, doc.defaultView ?? window);
    open(returnOf(google.getAttribute('href')));
  };
  doc.addEventListener('click', onClick, true);
  // the page reloaded while the person read the code's email (an app's browser does, on the way back from the mail
  // app): the sheet again, at the code step, so the code in the inbox still signs in
  const win = doc.defaultView ?? window;
  const pending = pendingCode(win, `${win.location.pathname}${win.location.search}`);
  if (pending) open(pending.returnTo, pending, pending.keep === true);
  else if (app && new URLSearchParams(search).get('inapp') === '1') {
    open(returnOf(doc.querySelector('.ld-cta a[href^="/auth/google"]')?.getAttribute('href')));
  }
  return () => {
    doc.removeEventListener('click', onClick, true);
    for (const el of added) el.remove();
    if (app) delete doc.documentElement.dataset.inapp;
    doc.querySelector('.signin-sheet')?.remove();
  };
}
