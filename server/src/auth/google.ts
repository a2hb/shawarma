// Google sign-in: OpenID Connect authorization code flow with PKCE, through openid-client.
//
//   GET  /auth/google            -> Google (state, nonce and the PKCE verifier kept in a signed 10-minute cookie)
//        ?mail=1                    the sign-up sheet's "Email me about my track" was ticked: kept in the same signed
//                                   cookie for the trip to Google and back; a NEW account is made with that yes
//   GET  /auth/google/callback   -> checks state, exchanges the code with the verifier, verifies the ID token
//                                   (signature, iss, aud, exp, nonce), requires email_verified, finds or
//                                   creates the user, starts a session, redirects to `return` or /
//   POST /auth/sign-out          -> ends the session
//
// Failures go back to the landing page as /?error=<code>: access_denied (cancelled at Google), expired
// (the sign-in cookie is gone or too old), suspended (an operator suspended the account), anything else a
// general message (app/src/seo/signInError.ts).
import type { Lang } from '@shawarma/shared';
import { chosenLang } from '../i18n';
import type { Context, Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { sourceOf } from '../operator/sources';
import * as oidc from 'openid-client';
import { inAppBrowser, LEGAL_VERSIONS, MAIL_CONSENT_QUERY, mailConsentShown } from '@shawarma/shared';
import type { Db } from '../db';
import type { AppEnv, SessionUser } from './context';
import { clientAddress, clientIp, hitRate, LIMITS, type RateRule } from './limits';
import type { GoogleConfig } from './mode';
import { clearSessionCookie, createSession, deleteSession, sessionToken, setSessionCookie, sign, unsign } from './sessions';
import { alertSender, reportNewAccount, type AlertSender } from '../alerts';
import { hashUserId, log } from '../log';
import { findAccountByEmail } from './identity';

export const SIGN_IN_COOKIE = 'shawarma_signin';
const SIGN_IN_TTL_MS = 10 * 60 * 1000;
export const CALLBACK_PATH = '/auth/google/callback';

export interface GoogleAuthDeps {
  db: Db;
  google: GoogleConfig;
  /** PUBLIC_URL (origin): the redirect URI is PUBLIC_URL/auth/google/callback. */
  publicUrl: string;
  sessionSecret: string;
  secureCookies: boolean;
  /** Sign-in attempts per IP (default LIMITS.rate.signIn). */
  rate?: RateRule | null;
  now?: () => Date;
  /** After a successful sign-in (the funnel's sign-up step, the welcome email); errors are logged, never shown. */
  /** After a sign-in; `source` is the /go/<source> cookie (operator/sources.ts), if any. */
  /** `lang`: the language the request says (x-ui-lang, the `lang` cookie, an /ar/ return page), null when it says none. */
  onSignIn?: (user: SessionUser, meta: { source: string | null; lang?: Lang | null }) => Promise<void>;
  /** Operator alerts (default: the alert email, alerts.ts). */
  alert?: AlertSender;
}

/**
 * Whether a GET is a person opening the page (a top-level navigation), as far as the browser says: a request a
 * page makes the browser send on its own (an image, a prefetch, a no-cors fetch from another site) says otherwise
 * in its Sec-Fetch headers. Browsers that send no such headers are taken as navigations.
 */
export function isNavigation(c: Context): boolean {
  const mode = c.req.header('sec-fetch-mode');
  const dest = c.req.header('sec-fetch-dest');
  if (mode && mode !== 'navigate') return false;
  if (dest && dest !== 'document' && dest !== 'empty') return false;
  return true;
}

/**
 * Whether this request was made by the site's own page (a click on its sign-up sheet), by the browser's own word:
 * `Sec-Fetch-Site: same-origin`. A browser that sends no such header (old ones) is believed only with a Referer of
 * this origin. Anything else (typed, a bookmark, a link in a post or an email, another site) is not. Used for what a
 * plain GET must never be able to claim for a person: the yes to emails (`?mail=1`).
 */
export function fromOwnPage(c: Context, publicUrl: string): boolean {
  const site = c.req.header('sec-fetch-site');
  if (site !== undefined) return site === 'same-origin';
  const referer = c.req.header('referer');
  if (!referer) return false;
  try { return new URL(referer).origin === new URL(publicUrl).origin; } catch { return false; }
}

/** Errors the landing page has its own words for; others show the general sentence. */
export type SignInErrorCode = 'access_denied' | 'expired' | 'unverified_email' | 'rate_limited' | 'suspended' | 'failed';

/** Not a path on this site: `//host`, `/\host`, no leading slash, or control characters. */
const offSite = (p: string) => !p.startsWith('/') || p.startsWith('//') || p.startsWith('/\\') || /[\u0000-\u001f]/.test(p);

/**
 * A `return` value that stays on this site: a relative path, not `//host` or `/\host`. The check runs again on the
 * normalised result, because the URL parser removes dot segments after the first check ("/.//evil" becomes
 * "//evil", which a browser reads as another site).
 */
export function safeReturnPath(raw: string | undefined | null): string {
  if (!raw || raw.length > 500 || offSite(raw)) return '/';
  try {
    const base = 'http://x.invalid';
    const u = new URL(raw, base);
    if (u.origin !== base || u.pathname.startsWith('/auth/')) return '/';
    const out = u.pathname + u.search + u.hash;
    // the result must still be a path on this site, read the way a browser reads a Location header
    if (offSite(out) || new URL(out, base).origin !== base) return '/';
    return out;
  } catch { return '/'; }
}

interface SignInState { state: string; nonce: string; verifier: string; returnTo: string; exp: number; /** "Email me about my track" was ticked. */ mail?: boolean; /** The version of the tick's words the page showed. */ mailVersion?: string }

/** `hd`: the Google Workspace domain of the account, when it is one (Google owns the address then). */
export interface GoogleClaims { sub: string; email: string; name: string | null; picture: string | null; hd?: string | null }

/**
 * Whether Google itself controls this address, so a new Google id for it is the same person: a Gmail address
 * (Gmail never gives an address to someone else) or an address on the account's own Workspace domain (the
 * domain's admin made the account again). Other addresses can sit on old Google accounts after the address
 * changed hands, so they are not trusted for that.
 */
const googleOwnsAddress = (c: GoogleClaims) => {
  const domain = c.email.trim().toLowerCase().split('@')[1] ?? '';
  return domain === 'gmail.com' || domain === 'googlemail.com' || (Boolean(c.hd) && c.hd!.toLowerCase() === domain);
};

/**
 * Finds the user for a verified Google identity: by google_sub, else by email (the exact address, else the same
 * inbox: auth/identity.ts), linking the Google id to an account made by an email code, the importer or local
 * mode, else a new user. Updates name and picture, and the address when Google reports a new one for the same
 * Google id (so the old address can't sign in by email code later), unless another account has it.
 * A different Google id for the address is linked only when Google owns the address (googleOwnsAddress: a
 * Workspace account made again); otherwise the operator is told and null is returned. Null also for a deleted
 * account.
 * `mailConsent`: the person ticked "Email me about my track" before going to Google; it is written only with a new
 * account (in the same insert), never onto one that exists.
 */
export async function upsertGoogleUser(db: Db, claims: GoogleClaims, alert?: AlertSender, opts: { mailConsent?: boolean; mailVersion?: string } = {}): Promise<SessionUser | null> {
  const bySub = await db.query<{ id: string; email: string; deleted_at: Date | null }>('select id, email, deleted_at from users where google_sub = $1', [claims.sub]);
  let id: string | undefined = bySub.rows[0]?.id;
  if (bySub.rows[0]?.deleted_at) return null;
  if (id && bySub.rows[0].email.toLowerCase() !== claims.email.toLowerCase()) {
    let moved = 0;
    try {
      moved = (await db.query('update users set email = $2 where id = $1 and not exists (select 1 from users where email = $2 and id <> $1)', [id, claims.email])).rowCount ?? 0;
    } catch { moved = 0; } // taken at the same moment (unique email)
    if (!moved) log.warn('sign-in: Google reports an address another account has; the account keeps its own', { userHash: hashUserId(id) });
  }
  if (!id) {
    const row = await findAccountByEmail(db, claims.email);
    if (row) {
      if (row.deleted_at) return null;
      if (row.google_sub && row.google_sub !== claims.sub) {
        if (!googleOwnsAddress(claims)) {
          void (alert ?? alertSender())(`Shawarma: a new Google account tried to sign in with the address of account ${hashUserId(row.id)}, which is linked to another Google account. Refused; relink it by hand if it is the same person.`).catch(() => {});
          return null;
        }
        log.warn('sign-in: Google account made again for the same address; linked to it', { userHash: hashUserId(row.id) });
      }
      id = row.id;
      await db.query('update users set google_sub = $2 where id = $1', [id, claims.sub]);
    } else {
      const created = await db.query<{ id: string }>(
        // signing up accepts the current Terms and Privacy page (the landing page says so)
        `insert into users (email, name, avatar_url, google_sub, terms_version, privacy_version, mail_consent, mail_consent_at, mail_consent_version)
         values ($1, $2, $3, $4, $5, $6, $7, case when $7 then now() end, case when $7 then $8::text end)
         on conflict (email) do nothing returning id`,
        [claims.email, claims.name, claims.picture, claims.sub, LEGAL_VERSIONS.terms, LEGAL_VERSIONS.privacy, opts.mailConsent === true, mailConsentShown(opts.mailVersion)],
      );
      if (!created.rows[0]) return upsertGoogleUser(db, claims, alert); // created concurrently: link instead (that account keeps its own answer)
      id = created.rows[0].id;
      reportNewAccount('Google', hashUserId(id));
    }
  }
  const r = await db.query<{ id: string; email: string; name: string | null; avatar_url: string | null }>(
    `update users set name = coalesce($2, name), avatar_url = coalesce($3, avatar_url) where id = $1
     returning id, email, name, avatar_url`,
    [id, claims.name, claims.picture],
  );
  const u = r.rows[0];
  return { id: u.id, email: u.email, name: u.name, avatarUrl: u.avatar_url };
}

/** Claims from a verified ID token, or the reason they are not usable. */
export function readClaims(c: oidc.IDToken | undefined): GoogleClaims | 'unverified_email' | 'failed' {
  if (!c || typeof c.sub !== 'string' || !c.sub) return 'failed';
  const email = typeof c.email === 'string' ? c.email.trim() : '';
  if (!email) return 'failed';
  // Google sends a boolean; some providers send the string "true"
  if (!(c.email_verified === true || c.email_verified === 'true')) return 'unverified_email';
  const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
  const picture = str(c.picture, 2000);
  const hd = str(c.hd, 253);
  return { sub: c.sub, email, name: str(c.name, 200), picture: picture && /^https:\/\//.test(picture) ? picture : null, ...(hd ? { hd } : {}) };
}

export function registerGoogleAuth(app: Hono<AppEnv>, deps: GoogleAuthDeps): void {
  const now = () => deps.now?.() ?? new Date();
  const redirectUri = `${deps.publicUrl}${CALLBACK_PATH}`;
  const cookieOpts = { secure: deps.secureCookies };
  const rate = deps.rate === undefined ? LIMITS.rate.signIn : deps.rate;

  // discovery once, retried on the next sign-in when it failed (provider down at startup)
  let config: Promise<oidc.Configuration> | null = null;
  const getConfig = () => {
    config ??= (async () => {
      const issuer = new URL(deps.google.issuer);
      // client_secret_post, not Basic: openid-client's Basic header percent-encodes "-" and "." in the client id (RFC 6749
      // form encoding), and Google's token endpoint does not decode them, answering "invalid_client: The OAuth client was
      // not found"
      return oidc.discovery(issuer, deps.google.clientId, undefined, oidc.ClientSecretPost(deps.google.clientSecret),
        issuer.protocol === 'http:' ? { execute: [oidc.allowInsecureRequests], timeout: 10 } : { timeout: 10 });
    })().catch((e) => { config = null; throw e; });
    return config;
  };

  const fail = (code: SignInErrorCode) => `/?error=${code}`;
  const limited = async (c: Context) => {
    if (!rate) return false;
    return !(await hitRate(deps.db, `signIn:ip:${clientIp(c)}`, rate, now())).ok;
  };

  app.get('/auth/google', async (c) => {
    // TikTok's, Instagram's and other apps' own browsers are refused by Google (disallowed_useragent): back to
    // the page, where the sign-in sheet offers the email code and the way out to the real browser
    // (@shawarma/shared inAppBrowser, studio/app/src/seo/inAppBrowser.ts)
    if (inAppBrowser(c.req.header('user-agent'))) {
      const back = safeReturnPath(c.req.query('return'));
      return c.redirect(`${back}${back.includes('?') ? '&' : '?'}inapp=1`, 302);
    }
    // only a person's click counts against the IP's sign-in limit: another site's <img> or prefetch of this
    // address must not use it up (or trip the firewall's ban on rate_limited answers)
    if (!isNavigation(c)) return c.text('Open this page in your browser to sign in.', 403);
    if (await limited(c)) return c.redirect(fail('rate_limited'), 302);
    let cfg: oidc.Configuration;
    try { cfg = await getConfig(); } catch (e) {
      log.warn('sign-in: could not reach the identity provider', { err: e });
      return c.redirect(fail('failed'), 302);
    }
    const st: SignInState = {
      state: oidc.randomState(),
      nonce: oidc.randomNonce(),
      verifier: oidc.randomPKCECodeVerifier(),
      returnTo: safeReturnPath(c.req.query('return')),
      exp: now().getTime() + SIGN_IN_TTL_MS,
      // the tick of the site's own sign-up sheet only: a link from anywhere else never says yes for the person
      ...(c.req.query('mail') === '1' && fromOwnPage(c, deps.publicUrl) ? { mail: true, mailVersion: mailConsentShown(c.req.query(MAIL_CONSENT_QUERY)) } : {}),
    };
    setCookie(c, SIGN_IN_COOKIE, sign(deps.sessionSecret, 'signin', Buffer.from(JSON.stringify(st)).toString('base64url')), {
      httpOnly: true, secure: deps.secureCookies, sameSite: 'Lax', path: '/auth/google', maxAge: SIGN_IN_TTL_MS / 1000,
    });
    const url = oidc.buildAuthorizationUrl(cfg, {
      redirect_uri: redirectUri,
      scope: 'openid email profile',
      state: st.state,
      nonce: st.nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(st.verifier),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
    return c.redirect(url.href, 302);
  });

  app.get(CALLBACK_PATH, async (c) => {
    const raw = unsign(deps.sessionSecret, 'signin', getCookie(c, SIGN_IN_COOKIE));
    deleteCookie(c, SIGN_IN_COOKIE, { path: '/auth/google', secure: deps.secureCookies, httpOnly: true, sameSite: 'Lax' });
    let st: SignInState | null = null;
    try { st = raw ? JSON.parse(Buffer.from(raw, 'base64url').toString()) as SignInState : null; } catch { st = null; }
    const live = Boolean(st && typeof st.exp === 'number' && st.exp > now().getTime());
    // counted only with this browser's own signed sign-in cookie: a request another site makes the browser send
    // carries none (SameSite=Lax), so it can't use up the IP's limit
    if (live && await limited(c)) return c.redirect(fail('rate_limited'), 302);
    if (c.req.query('error') === 'access_denied') return c.redirect(fail('access_denied'), 302);
    if (!st || !live) return c.redirect(fail('expired'), 302);

    let claims: ReturnType<typeof readClaims>;
    try {
      const cfg = await getConfig();
      // the URL Google sent the browser to, rebuilt on PUBLIC_URL (behind a proxy the request URL differs)
      const current = new URL(`${redirectUri}${new URL(c.req.url).search}`);
      const tokens = await oidc.authorizationCodeGrant(cfg, current, {
        pkceCodeVerifier: st.verifier, expectedState: st.state, expectedNonce: st.nonce, idTokenExpected: true,
      });
      claims = readClaims(tokens.claims());
    } catch (e) {
      if (e instanceof oidc.AuthorizationResponseError && e.error === 'access_denied') return c.redirect(fail('access_denied'), 302);
      // the logger keeps only name, message and stack: the provider's own answer goes alongside
      const oauth = e instanceof oidc.ResponseBodyError || e instanceof oidc.AuthorizationResponseError
        ? { error: e.error, description: e.error_description ?? null, status: e instanceof oidc.ResponseBodyError ? e.status : null }
        : null;
      log.warn('sign-in failed', { err: e, oauth });
      return c.redirect(fail('failed'), 302);
    }
    if (typeof claims === 'string') return c.redirect(fail(claims), 302);
    const user = await upsertGoogleUser(deps.db, claims, deps.alert, { mailConsent: st.mail === true, mailVersion: st.mailVersion });
    if (!user) return c.redirect(fail('failed'), 302);
    const suspended = await deps.db.query('select 1 from users where id = $1 and suspended_at is not null', [user.id]);
    if (suspended.rowCount) return c.redirect(fail('suspended'), 302);
    const token = await createSession(deps.db, user.id, { userAgent: c.req.header('user-agent'), ip: clientAddress(c) }, now());
    setSessionCookie(c, token, cookieOpts);
    if (deps.onSignIn) await deps.onSignIn(user, { source: sourceOf(c), lang: chosenLang(c, st.returnTo) }).catch((e) => log.warn('after sign-in', { err: e }));
    return c.redirect(st.returnTo, 302);
  });

  app.post('/auth/sign-out', async (c) => {
    await deleteSession(deps.db, sessionToken(c));
    clearSessionCookie(c, cookieOpts);
    return c.json({ ok: true });
  });
}
