// What the page shows before the app: /api/me decides. Local mode (always signed in) and a server that
// is down go straight to the app, as before. Hosted mode while signed out shows the landing page (the
// server sends the prerendered one at `/` in production; in dev Vite serves this shell for every path).
// /pricing, /privacy, /terms and /contact render the public pages here in dev; /daily and /daily/<date> the daily track (daily/DailyPage.tsx); /library, /library/<id> and /loops/<month> the library (library/LibraryPage.tsx); /billing/success is Polar's return page,
// /billing/manage the emails' Manage billing link, /billing/studio /pricing's "Get Studio", /admin the operator's view (and every /admin/... address in it; hosted, admins only),
// /open the guides' "Open in Shawarma" (projects/openLink.ts; signed out, it goes straight to sign-in), and
// /open?link=<secret> the "Send to my laptop" email's sign-in link (account/LinkPage.tsx).
import { certificateIdOf, isCertificatePath } from './certificate/api';
import { CertificatePage } from './certificate/CertificatePage';
import { useEffect, useState } from 'react';
import { getMe, SIGNED_OUT_EVENT, type Me } from './api';
import { App } from './App';
import { setSoundPacks } from './runtime/client';
import { BillingSuccess } from './account/BillingSuccess';
import { ManageBilling } from './account/ManageBilling';
import { StudioUpgrade } from './account/StudioUpgrade';
import { STUDIO_PATH } from './landing/proPrices';
import { AdminPage } from './admin/AdminPage';
import { isAdminPath } from './admin/adminRoute';
import { defaultLinks } from './landing/contact';
import { Landing } from './landing/Landing';
import { Contact } from './landing/ContactPage';
import { Pricing } from './landing/Pricing';
import { Privacy } from './landing/Privacy';
import { Terms } from './landing/Terms';
import { signInErrorMessage } from './seo/signInError';
import { inAppBrowser } from './seo/inAppBrowser';
import { googleSignedIn } from './seo/track';
import { OPEN_PATH, openSpecial } from './projects/openLink';
import { countLinkOpened, LinkPage } from './account/LinkPage';
import { linkToken } from './seo/laptopLink';
import { SongPage, songIdOf, versionIdOf } from './songs/SongPage';
import { BoardPage } from './table/BoardPage';
import { boardAsked } from './table/OtherDevice';
import { TablePage, TABLE_PATH } from './table/TablePage';
import { preparePublic } from './table/preparePublic';
import { boardIdOf, SharedBoardPage } from './table/night/SharedBoardPage';
import { JoinPage, roomIdOf } from './table/link/JoinPage';
import { DailyPage } from './daily/DailyPage';
import { dailyDateOf, isDailyPath } from './daily/api';
import { LibraryIndexPage, LibraryPage, PackPage } from './library/LibraryPage';
import { isLibraryPath, libraryIdOf, packMonthOfPath } from './library/api';
import { DevelopmentPage } from './developer/DevelopmentPage';
import { appPath, href, t } from './i18n';
import { ConsentPage } from './developer/ConsentPage';

/** Shawarma for agents: the Development page (API keys; signed in) and the connectors' consent screen. */
export const DEVELOPMENT_PATH = '/development';
export const CONSENT_PATH = '/consent';

type State = { kind: 'loading' } | { kind: 'signed-out' } | { kind: 'app'; me: Me | null };

/** Pages that come back to themselves after "Continue with Google". */
const RETURN_PAGES = new Set(['/billing/success', '/billing/manage', STUDIO_PATH, '/admin', OPEN_PATH, DEVELOPMENT_PATH]);

/**
 * "Continue with Google", coming back to this page (Polar's return page, the billing link, the admin view, Open in
 * Shawarma) or, on an Arabic page, to the Arabic studio. `pathname` may carry /ar.
 */
export function signInHref(pathname: string, search: string): string {
  const bare = appPath(pathname);
  if (RETURN_PAGES.has(bare) || isAdminPath(bare)) return `/auth/google?return=${encodeURIComponent(pathname + search)}`;
  return pathname !== bare ? `/auth/google?return=${encodeURIComponent(href('/'))}` : '/auth/google';
}

/** The track an /open?try=<id> address asks for (the page's path without its language), or null. */
export function signedOutTry(path: string, search: string): string | null {
  const asked = openSpecial(path, search);
  return asked && 'try' in asked ? asked.try : null;
}

/** /table in dev: the same page; its room is made live as on the site. */
function TableInApp() {
  useEffect(() => { void preparePublic(); }, []);
  return <TablePage links={defaultLinks} />;
}

export function Root() {
  // dev and tests only (not in production builds): /?__crash shows the crash screen
  if (import.meta.env.DEV && new URLSearchParams(window.location.search).has('__crash')) throw new Error('Test crash (dev only)');
  // the page without its language prefix (/ar/pricing is /pricing in Arabic; i18n)
  const path = appPath();
  const [state, setState] = useState<State>({ kind: 'loading' });
  // "Send to my laptop": /open?link=<secret> signs in by itself (account/LinkPage.tsx), whoever is signed in now
  const link = linkToken(path, window.location.search);
  const publicPage = songIdOf(path) !== null || isDailyPath(path) || isLibraryPath(path) || path === '/privacy' || path === '/terms' || path === '/pricing' || path === '/contact' || path === TABLE_PATH || roomIdOf(path) !== null || boardIdOf(path) !== null || isCertificatePath(path) || link !== null;

  useEffect(() => {
    if (publicPage) return;
    getMe()
      .then((me) => {
        // hosted Shawarma offers only cleanly licensed sample packs (set before the runtime first loads)
        setSoundPacks(me?.mode === 'hosted' ? 'hosted' : 'all', me?.mode === 'hosted' ? me.packsUrl ?? null : null);
        setState(me ? { kind: 'app', me } : { kind: 'signed-out' });
        // back from Google, signed in: the tap count's signed-in step (seo/track.ts)
        if (me) googleSignedIn();
        // signed in by a "Send to my laptop" link just now
        if (me) countLinkOpened();
      })
      // server down or an older server: the app handles being offline itself
      .catch(() => setState({ kind: 'app', me: null }));
    // the session ended while the app was open (expired, signed out in another tab)
    const out = () => setState({ kind: 'signed-out' });
    window.addEventListener(SIGNED_OUT_EVENT, out);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, out);
  }, []);

  // from a guide's Open in Shawarma, signed out: sign in, then back to /open to make the song. In TikTok's or
  // Instagram's browser Google can't sign in (the server would send it straight back): the landing page with
  // the email sheet open instead
  const inApp = inAppBrowser(navigator.userAgent) !== null;
  // /open?try=<id> (a track made before signing up: the way out of an app's browser leads here, and anyone can link to
  // one) never goes straight to Google: the home page with that track, to play and to keep
  const tryId = signedOutTry(path, window.location.search);
  const toSignIn = state.kind === 'signed-out' && ((path === OPEN_PATH && !tryId) || path === DEVELOPMENT_PATH || path === STUDIO_PATH) && !inApp;
  useEffect(() => { if (toSignIn) window.location.replace(signInHref(window.location.pathname, window.location.search)); }, [toSignIn]);

  // a shared song's page: the same for everyone (Remix goes through /open, which signs in when needed)
  const songId = songIdOf(path);
  if (songId && boardAsked(window.location.search)) return <BoardPage id={songId} />;   // its board, opened by a link (board/)
  if (songId) return <SongPage id={songId} version={versionIdOf(path)} />;
  // the daily track (/daily, /daily/<date>): the same for everyone, signed in or out
  if (isDailyPath(path)) return <DailyPage date={dailyDateOf(path)} />;
  // the library (/library, /library/<id>) and the loop packs (/loops/<month>): the same for everyone
  if (isLibraryPath(path)) {
    const month = packMonthOfPath(path);
    if (month) return <PackPage month={month} />;
    const id = libraryIdOf(path);
    return id ? <LibraryPage id={id} /> : <LibraryIndexPage />;
  }
  // the game table's page (prerendered in production; dev serves the app for every address)
  if (path === TABLE_PATH) return <TableInApp />;
  // a player at someone's table (/table/r/<id>), with no account (table/link)
  const room = roomIdOf(path);
  if (room) return <JoinPage id={room} />;
  // a board another game master shared (/table/b/<id>), with no account
  const boardId = boardIdOf(path);
  if (boardId) return <SharedBoardPage id={boardId} />;
  // a track's rights certificate (/certificate/<number>), for anyone
  if (isCertificatePath(path)) return <CertificatePage id={certificateIdOf(path)} />;
  if (link) return <LinkPage token={link} />;
  if (path === '/pricing') return <Pricing links={defaultLinks} />;
  if (path === '/privacy') return <Privacy links={defaultLinks} />;
  if (path === '/terms') return <Terms links={defaultLinks} />;
  if (path === '/contact') return <Contact links={defaultLinks} />;
  if (state.kind === 'loading') return <div className="loading">{t('common.loading')}</div>;
  if (toSignIn) return <div className="loading">{t('common.loading')}</div>;
  // the consent screen signs in on its own (Google or email) and comes back
  if (path === CONSENT_PATH) return <ConsentPage me={state.kind === 'app' && state.me?.mode === 'hosted' ? state.me : null} />;
  if (state.kind === 'signed-out') {
    const error = signInErrorMessage(new URLSearchParams(window.location.search).get('error'));
    return <Landing signInHref={signInHref(window.location.pathname, window.location.search)} {...(error ? { error } : {})} {...(path === OPEN_PATH ? { openSignIn: true } : {})} {...(tryId ? { tryId } : {})} />;
  }
  if (path === '/billing/success') return <BillingSuccess onContinue={() => window.location.assign(href('/'))} />;
  if (path === '/billing/manage') return <ManageBilling onContinue={() => window.location.assign(href('/'))} />;
  if (path === STUDIO_PATH) return <StudioUpgrade onContinue={() => window.location.assign(href('/'))} />;
  if (isAdminPath(path)) {
    // the admin view is English only: /ar/admin is the same page at its one address (read right to left it was broken)
    if (window.location.pathname !== path) { window.location.replace(path + window.location.search); return null; }
    return <AdminPage />;
  }
  if (path === DEVELOPMENT_PATH && state.me?.mode === 'hosted') return <DevelopmentPage />;
  return <App me={state.me} />;
}
