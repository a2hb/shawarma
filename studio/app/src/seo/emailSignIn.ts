// "Continue with email": the sign-in sheet of the public pages. Two steps in one dialog: the address (the server
// emails a 6-digit code, POST /auth/email/start), then the code (POST /auth/email/verify, which starts the session),
// then on to where the person was going. Plain DOM, no React: the pages arrive prerendered (seo/client.ts), and the
// app's own Landing uses the same code. In an in-app browser (TikTok, Instagram) the sheet also shows the way out to
// the real browser, where Google works (inAppBrowser.ts). A code on its way is kept for the tab (the address, where
// the sign-in leads), so a page that reloads while the person reads the email gets the sheet back at the code step:
// Snapchat's browser reloaded the page on the way back from the mail app, and the person had to ask for a second
// code. "Keep my track" opens the same sheet as the sign-up sheet: "Keep your track", one yes-tick, never ticked for
// the person ("Email me about my track"), then Google and the email code. The tick counts for both: it goes with the
// Google link and with the code (`?mail=1`), and the server stores it only with a NEW account (auth/emailCode.ts,
// auth/google.ts). It is kept for the tab with a code on its way, so a reload at the code step does not lose it.
import { MAIL_CONSENT_QUERY, MAIL_CONSENT_VERSION } from '@shawarma/shared';
import { track } from './track';
import { href, langHeaders, t } from '../i18n';
import './signIn.css';

export const RESEND_AFTER_SEC = 60;

export type StartResult = { ok: true; resendAfterSec: number } | { ok: false; error: string; code?: string };
export type VerifyResult = { ok: true; returnTo: string } | { ok: false; error: string; code?: string; triesLeft?: number };

const offline = () => t('site.signIn.offline');

async function postJson(fetcher: typeof fetch, path: string, body: unknown): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  const r = await fetcher(path, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', ...langHeaders() }, body: JSON.stringify(body) });
  let data: Record<string, unknown> = {};
  try { data = await r.json() as Record<string, unknown>; } catch { /* not JSON: a proxy's error page */ }
  return { ok: r.ok, data };
}
const failure = (data: Record<string, unknown>): { ok: false; error: string; code?: string; triesLeft?: number } => ({
  ok: false,
  error: typeof data.error === 'string' && data.error ? data.error : t('site.signIn.failed'),
  ...(typeof data.code === 'string' ? { code: data.code } : {}),
  ...(typeof data.triesLeft === 'number' ? { triesLeft: data.triesLeft } : {}),
});

/** Whether the answer means the code is no use any more (the resend button is offered at once). */
export const needsNewCode = (r: { code?: string; triesLeft?: number }) => Boolean(r.code && NEEDS_NEW_CODE.has(r.code)) || r.triesLeft === 0;

/** Asks the server to email a code to `email`. */
export async function requestCode(email: string, fetcher: typeof fetch = fetch): Promise<StartResult> {
  try {
    const { ok, data } = await postJson(fetcher, '/auth/email/start', { email: email.trim() });
    if (!ok) return failure(data);
    return { ok: true, resendAfterSec: typeof data.resendAfterSec === 'number' ? data.resendAfterSec : RESEND_AFTER_SEC };
  } catch { return { ok: false, error: offline() }; }
}

/**
 * Fixes the slips a phone keyboard makes in an address, none of which an address can hold: spaces (autocorrect),
 * a full-width @ or dot (some Arabic and Asian keyboards), a comma for the dot after the @ (French keyboards).
 */
export function cleanEmail(raw: string): string {
  const s = raw.replace(/\s+/g, '').replace(/＠/g, '@').replace(/[．。]/g, '.');
  const at = s.lastIndexOf('@');
  return at < 0 ? s : s.slice(0, at + 1) + s.slice(at + 1).replace(/,/g, '.');
}

/** What is wrong with an address, in one sentence; null when it can go to the server. */
export function emailProblem(email: string): string | null {
  if (!email) return t('site.signIn.noEmail');
  const parts = email.split('@');
  if (parts.length === 1) return t('site.signIn.noAt');
  if (parts.length > 2) return t('site.signIn.twoAts');
  if (!parts[0]) return t('site.signIn.noName');
  if (!/^[^.]+(\.[^.]+)+$/.test(parts[1])) return t('site.signIn.noDomain');
  return null;
}

/** Checks the code; on success the session cookie is set and `returnTo` is where to go. */
export async function verifyCode(email: string, code: string, returnTo: string, fetcher: typeof fetch = fetch, mail = false): Promise<VerifyResult> {
  try {
    // the yes-tick goes in the address, not the body: a server from before it (strict body) still signs the person in
    const { ok, data } = await postJson(fetcher, `/auth/email/verify${mail ? `?mail=1&${MAIL_CONSENT_QUERY}=${MAIL_CONSENT_VERSION}` : ''}`, { email: email.trim(), code: code.replace(/\D/g, ''), return: returnTo });
    if (!ok) return failure(data);
    return { ok: true, returnTo: typeof data.returnTo === 'string' && data.returnTo.startsWith('/') && !data.returnTo.startsWith('//') ? data.returnTo : '/' };
  } catch { return { ok: false, error: offline() }; }
}

/** The resend button's words while it waits, and after. */
export const resendLabel = (secondsLeft: number) => (secondsLeft > 0 ? t('site.signIn.resendIn', { seconds: secondsLeft }) : t('site.signIn.resend'));

/** A code is ready to send once it has 6 digits (spaces and dashes from a copy are ignored). */
export const codeComplete = (raw: string) => raw.replace(/[\s-]/g, '').length === 6 && /^\d{6}$/.test(raw.replace(/[\s-]/g, ''));

/** Answers after which the old code is no use: the resend button is offered at once. */
export const NEEDS_NEW_CODE = new Set(['expired', 'used_up', 'failed']);

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
const escText = (s: string) => s.replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);

/** A code that was sent and not used yet: who to, where the sign-in leads, when, and on which page. */
export interface PendingCode { email: string; returnTo: string; at: number; path: string; /** The sign-up sheet ("Keep your track"). */ keep?: boolean; /** Its yes-tick was ticked. */ mail?: boolean }
const PENDING_KEY = 'shawarma.signInCode';
/** How long a code lasts (server auth/emailCode.ts CODE_TTL_MS). */
export const PENDING_MS = 10 * 60 * 1000;
type Store = { sessionStorage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> };

/** Keeps the code on its way for this tab, or forgets it (`null`). Never throws (storage can be blocked). */
export function rememberCode(win: Store, pending: PendingCode | null): void {
  try {
    if (pending) win.sessionStorage?.setItem(PENDING_KEY, JSON.stringify(pending));
    else win.sessionStorage?.removeItem(PENDING_KEY);
  } catch { /* no storage: a reload starts the sheet again, as before */ }
}

/**
 * The code on its way for `path` (the page it was asked on), while it can still be used; else null. One that has run
 * out is removed when it is found, on whichever page: the address does not stay in the tab for a code that is no use.
 */
export function pendingCode(win: Store, path: string, now = Date.now()): PendingCode | null {
  try {
    const v = JSON.parse(win.sessionStorage?.getItem(PENDING_KEY) ?? 'null') as Partial<PendingCode> | null;
    if (v && typeof v.at === 'number' && now - v.at >= PENDING_MS) { rememberCode(win, null); return null; }
    if (!v || typeof v.email !== 'string' || typeof v.returnTo !== 'string' || typeof v.at !== 'number' || v.path !== path) return null;
    if (now < v.at || emailProblem(v.email)) return null;
    if (!v.returnTo.startsWith('/') || v.returnTo.startsWith('//')) return null;
    return { email: v.email, returnTo: v.returnTo, at: v.at, path, ...(v.keep === true ? { keep: true } : {}), ...(v.mail === true ? { mail: true } : {}) };
  } catch { return null; }
}

export interface SheetOptions {
  /** Where to go after signing in (a path on this site). */
  returnTo: string;
  /** The way out to the real browser (inAppBrowser.ts wayOutHtml), shown under the form; empty in a real browser. */
  wayOut?: string;
  terms?: string;
  privacy?: string;
  /** The page reloaded with a code on its way: the sheet opens at the code step, for that address. */
  resume?: PendingCode;
  /** The sign-up sheet that "Keep my track" opens: "Keep your track", the yes-tick for emails, Google, then the code. */
  keep?: boolean;
  /** Google first, then the code (the home page's Sign in). `keep` has it always. */
  google?: boolean;
  /** No Google button (an app's own browser, where Google refuses to sign anyone in). */
  noGoogle?: boolean;
}

/** Where "Continue with Google" goes from the sign-up sheet: back to `returnTo`, with the yes-tick when it is ticked. */
export function googleHref(returnTo: string, mail: boolean): string {
  const q = new URLSearchParams({ return: returnTo });
  // with the yes goes the version of the words this page showed: the server stores the older of that and its own
  if (mail) { q.set(MAIL_CONSENT_QUERY, MAIL_CONSENT_VERSION); q.set('mail', '1'); }
  return `/auth/google?${q.toString()}`;
}

const GOOGLE_MARK = '<svg class="ic ic-4-5" viewBox="0 0 18 18" aria-hidden="true">'
  + '<path style="fill:var(--brand-google-blue)" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z"/>'
  + '<path style="fill:var(--brand-google-green)" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z"/>'
  + '<path style="fill:var(--brand-google-yellow)" d="M3.97 10.72A5.41 5.41 0 0 1 3.68 9c0-.6.1-1.18.29-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.05l3.01-2.33z"/>'
  + '<path style="fill:var(--brand-google-red)" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z"/></svg>';

/** The sheet's markup: both steps, the code step hidden until a code is sent. */
export function sheetHtml(o: SheetOptions): string {
  // words as text (apostrophes stay as they are)
  const w = (key: Parameters<typeof t>[0]) => escText(t(key));
  // the terms line: the catalogue's <terms>/<privacy> tags become the links (the words escaped, the tags ours)
  const agree = escText(t('site.home.agree'))
    .replace(/&#60;terms&#62;(.*?)&#60;\/terms&#62;/, `<a href="${esc(o.terms ?? href('/terms'))}">$1</a>`)
    .replace(/&#60;privacy&#62;(.*?)&#60;\/privacy&#62;/, `<a href="${esc(o.privacy ?? href('/privacy'))}">$1</a>`);
  // the sign-up sheet: the yes-tick first (never ticked for the person), so it counts for Google and for the code
  const google = Boolean(o.keep || o.google) && !o.noGoogle;
  const tick = !o.keep ? '' : `
        <label class="signin-yes">
          <input type="checkbox" name="mail" data-mail>
          <span><b>${w('site.keep.mailTitle')}</b><small>${w('site.keep.mailLine')}${google ? ` <span class="signin-both">${w('site.keep.mailBoth')}</span>` : ''}</small></span>
        </label>`;
  const googleFirst = !google ? '' : `
        <a class="ld-pill ld-pill-line ld-pill-big ld-google" href="${esc(googleHref(o.returnTo, false))}" data-google>${GOOGLE_MARK}${w('site.home.google')}</a>
        <p class="signin-or">${w('site.keep.or')}</p>`;
  // rr-mask: Umami's replays (rrweb) hide what is typed in inputs, not text; the line that repeats the address does too
  return `
    <div class="signin-card">
      <h2 id="signin-title">${w(o.keep ? 'site.keep.title' : 'site.signIn.title')}</h2>
      <form class="signin-step" data-step="email" novalidate>${tick}${googleFirst}
        <p class="signin-lede">${w('site.signIn.lede')}</p>
        <label class="signin-label" for="signin-email">${w('site.signIn.email')}</label>
        <input id="signin-email" name="email" type="email" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false" maxlength="254" required placeholder="${w('site.form.emailPlaceholder')}" />
        <button type="submit" class="ld-pill ld-pill-big">${w('site.signIn.sendCode')}</button>
        <p class="signin-agree">${agree}</p>
      </form>
      <form class="signin-step" data-step="code" novalidate hidden>
        <p class="signin-lede rr-mask" data-sent-to></p>
        <label class="signin-label" for="signin-code">${w('site.signIn.code')}</label>
        <input id="signin-code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]*" maxlength="7" required placeholder="123456" />
        <button type="submit" class="ld-pill ld-pill-big">${w('site.signIn.signIn')}</button>
        <div class="signin-row">
          <button type="button" class="signin-link" data-resend disabled>${escText(resendLabel(RESEND_AFTER_SEC))}</button>
          <button type="button" class="signin-link" data-change>${w('site.signIn.change')}</button>
        </div>
      </form>
      <p class="signin-error" role="alert" aria-live="assertive" data-error></p>
      ${o.wayOut ?? ''}
      <button type="button" class="signin-close" data-close>${w('site.signIn.notNow')}</button>
    </div>`;
}

export interface OpenSheet { close(): void; el: HTMLElement }

/**
 * Opens the sheet in `doc` (one at a time). `onSignedIn` defaults to going to the return path; tests and
 * the app may pass their own.
 */
export function openEmailSignIn(doc: Document, o: SheetOptions & { fetcher?: typeof fetch; onSignedIn?: (returnTo: string) => void }): OpenSheet {
  const existing = doc.querySelector<HTMLElement>('.signin-sheet');
  if (existing) existing.remove();
  const win = doc.defaultView ?? window;
  const opener = doc.activeElement as HTMLElement | null;
  // a native modal dialog (audit F8): the page behind is inert, focus stays inside, Escape is the browser's own;
  // closedby="any" lets a browser that has it close on a tap outside, and the click on the shade below does the rest
  const sheet = doc.createElement('dialog');
  sheet.className = 'signin-sheet';
  sheet.setAttribute('aria-labelledby', 'signin-title');
  sheet.setAttribute('closedby', 'any');
  sheet.innerHTML = sheetHtml(o);
  // inside .landing, where the page's --ld-* colours are defined
  (doc.querySelector('.landing') ?? doc.body).append(sheet);
  if (typeof sheet.showModal === 'function') { try { sheet.showModal(); } catch { sheet.setAttribute('open', ''); } } else sheet.setAttribute('open', '');

  const $ = <T extends Element>(sel: string) => sheet.querySelector<T>(sel)!;
  const emailForm = $<HTMLFormElement>('[data-step="email"]');
  const codeForm = $<HTMLFormElement>('[data-step="code"]');
  const emailInput = $<HTMLInputElement>('#signin-email');
  const codeInput = $<HTMLInputElement>('#signin-code');
  const errorLine = $<HTMLElement>('[data-error]');
  const resend = $<HTMLButtonElement>('[data-resend]');
  const sentTo = $<HTMLElement>('[data-sent-to]');
  let email = '';
  let busy = false;
  // the yes-tick of the sign-up sheet: read when it is used (the Google link follows it as it changes)
  const tick = sheet.querySelector<HTMLInputElement>('[data-mail]');
  const googleLink = sheet.querySelector<HTMLAnchorElement>('[data-google]');
  if (tick && o.resume?.mail) tick.checked = true;
  const ticked = () => tick?.checked === true;
  const followTick = () => { googleLink?.setAttribute('href', googleHref(o.returnTo, ticked())); };
  tick?.addEventListener('change', followTick);
  followTick();
  const pending = (): PendingCode => ({ email, returnTo: o.returnTo, at: Date.now(), path: here, ...(o.keep ? { keep: true } : {}), ...(ticked() ? { mail: true } : {}) });
  const here = `${win.location?.pathname ?? ''}${win.location?.search ?? ''}`;
  let timer: ReturnType<typeof setInterval> | null = null;

  const say = (msg: string) => { errorLine.textContent = msg; };
  const countdown = (sec: number) => {
    if (timer) clearInterval(timer);
    let left = sec;
    resend.disabled = left > 0;
    resend.textContent = resendLabel(left);
    timer = setInterval(() => {
      left -= 1;
      resend.textContent = resendLabel(left);
      if (left <= 0) { resend.disabled = false; if (timer) clearInterval(timer); timer = null; }
    }, 1000);
  };
  const stopCountdown = () => { if (timer) clearInterval(timer); timer = null; resend.disabled = false; resend.textContent = resendLabel(0); };
  const setBusy = (form: HTMLFormElement, on: boolean, label: string) => {
    busy = on;
    const b = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    b.disabled = on;
    if (on) { b.dataset.label = b.textContent ?? ''; b.textContent = label; } else if (b.dataset.label) b.textContent = b.dataset.label;
  };
  const showStep = (step: 'email' | 'code') => {
    emailForm.hidden = step !== 'email';
    codeForm.hidden = step !== 'code';
    (step === 'email' ? emailInput : codeInput).focus();
  };

  const send = async () => {
    if (busy) return;
    const typed = cleanEmail(emailInput.value);
    const problem = emailProblem(typed);
    if (problem) { say(problem); track('email-failed', { why: 'typed' }, win); emailInput.focus(); return; }
    emailInput.value = typed;
    say('');
    setBusy(emailForm, true, t('site.signIn.sending'));
    const r = await requestCode(typed, o.fetcher);
    setBusy(emailForm, false, '');
    // the gap between start-email and code-sent: why a code never went out (no address in it)
    if (!r.ok) { say(r.error); track('email-failed', { why: r.code ?? 'failed' }, win); return; }
    track('code-sent', {}, win);
    email = typed;
    rememberCode(win, pending());
    sentTo.textContent = t('site.signIn.sentTo', { email });
    codeInput.value = '';
    showStep('code');
    countdown(r.resendAfterSec);
  };

  const check = async () => {
    if (busy) return;
    if (!codeComplete(codeInput.value)) { say(t('site.signIn.enterCode')); codeInput.focus(); return; }
    say('');
    setBusy(codeForm, true, t('site.signIn.signingIn'));
    const r = await verifyCode(email, codeInput.value, o.returnTo, o.fetcher, ticked());
    if (r.ok) {
      rememberCode(win, null);
      track('signed-in', { method: 'email', ...(o.keep ? { mail: ticked() ? 'yes' : 'no' } : {}) }, win);
      (o.onSignedIn ?? ((to: string) => win.location.assign(to)))(r.returnTo);
      return;
    }
    setBusy(codeForm, false, '');
    say(r.error);
    if (needsNewCode(r)) { stopCountdown(); resend.focus(); } else codeInput.select();
  };

  const resendCode = async () => {
    if (busy || resend.disabled) return;
    say('');
    resend.disabled = true;
    const r = await requestCode(email, o.fetcher);
    if (!r.ok) { say(r.error); resend.disabled = false; return; }
    track('code-sent', { resend: '1' }, win);
    rememberCode(win, pending());
    codeInput.value = '';
    codeInput.focus();
    countdown(r.resendAfterSec);
    sentTo.textContent = t('site.signIn.sentAgain', { email });
  };

  emailForm.addEventListener('submit', (e) => { e.preventDefault(); void send(); });
  codeForm.addEventListener('submit', (e) => { e.preventDefault(); void check(); });
  // a code filled in by the keyboard's suggestion (one-time-code) or pasted goes straight in
  codeInput.addEventListener('input', () => { if (codeComplete(codeInput.value)) void check(); });
  resend.addEventListener('click', () => void resendCode());
  $<HTMLButtonElement>('[data-change]').addEventListener('click', () => { rememberCode(win, null); stopCountdown(); say(''); showStep('email'); emailInput.select(); });

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    rememberCode(win, null);
    if (timer) clearInterval(timer);
    if (sheet.open && typeof sheet.close === 'function') sheet.close();
    sheet.remove();
    opener?.focus?.();
  };
  // Escape (the dialog's cancel) and a light dismiss (closedby) both end here
  sheet.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  sheet.addEventListener('close', close);
  $<HTMLButtonElement>('[data-close]').addEventListener('click', close);
  // a tap on the shade outside the card
  sheet.addEventListener('click', (e) => { if (e.target === sheet) close(); });
  if (o.resume) {
    // the code is in the person's inbox already: straight to the code, with a new one on offer as soon as the wait is over
    email = o.resume.email;
    emailInput.value = email;
    sentTo.textContent = t('site.signIn.sentTo', { email });
    showStep('code');
    countdown(Math.max(0, RESEND_AFTER_SEC - Math.floor((Date.now() - o.resume.at) / 1000)));
  } else emailInput.focus();
  return { close, el: sheet };
}
