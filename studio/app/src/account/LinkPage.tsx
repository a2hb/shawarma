// /open?link=<secret>: the laptop end of "Send to my laptop" (server auth/laptopLink.ts). The page first asks whose
// link it is (POST /auth/link/peek, which uses nothing) and shows that address, masked, with an "Open my track"
// button. Only the button uses the link up (POST /auth/link/open), which signs in, then goes to the editor's /open
// with the song (projects/openLink.ts). So a mail scanner that runs the page can't spend the link, and a link
// someone forwards can't sign a visitor into the sender's account without them seeing whose it is. A browser signed
// in to another account is told that opening the link signs it out of that one. A used or expired link gets a
// friendly page that sends a new one.
import { handOffWeek, weekAskIn } from '../chat/weekIdea';
import { useEffect, useRef, useState } from 'react';
import { Mark } from '../brand/Mark';
import { linkAgain } from '../seo/laptopLink';
import { track } from '../seo/track';
import './account.css';
import { href, langHeaders, t } from '../i18n';
import { ServerError } from '../api';
import { serverErrorText } from '../songs/pageError';

/** Set before going on to the song, so the page that opens counts link-opened (an event sent now would be cut off). */
const OPENED_KEY = 'shawarma.linkOpened';
/** Counts a link opened just before this page (LinkPage), once. */
export function countLinkOpened(win: Window = window): void {
  try {
    if (!win.sessionStorage.getItem(OPENED_KEY)) return;
    win.sessionStorage.removeItem(OPENED_KEY);
  } catch { return; }
  track('link-opened', {}, win);
}

type Answer = { ok: true; email?: string; otherAccount?: boolean; returnTo?: string } | { ok: false; error: string; code: string; canResend: boolean };

/** POSTs to a link route; network failures and error answers come back as { ok: false }. */
export async function postLink(url: string, body: unknown, doFetch: typeof fetch = (...a) => fetch(...a)): Promise<Answer> {
  let r: Response;
  try {
    r = await doFetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', ...langHeaders() }, body: JSON.stringify(body) });
  } catch {
    return { ok: false, error: t('site.laptop.noAnswer'), code: 'offline', canResend: false };
  }
  const j = await r.json().catch(() => ({})) as { error?: unknown; code?: unknown; canResend?: unknown; email?: unknown; otherAccount?: unknown; returnTo?: unknown };
  // the server's own sentence when it has a code; a bare refusal (a guard, a gateway) in plain words (songs/pageError.ts)
  if (!r.ok) return { ok: false, error: typeof j.error === 'string' && typeof j.code === 'string' ? j.error : serverErrorText(new ServerError(typeof j.error === 'string' ? j.error : '', r.status)), code: typeof j.code === 'string' ? j.code : `status_${r.status}`, canResend: j.canResend === true };
  return {
    ok: true,
    ...(typeof j.email === 'string' ? { email: j.email } : {}),
    ...(j.otherAccount === true ? { otherAccount: true } : {}),
    ...(typeof j.returnTo === 'string' ? { returnTo: j.returnTo } : {}),
  };
}

/** The server's sentence without its first words when the heading already says them. */
export const unrepeated = (message: string, heading: string) =>
  (message.startsWith(heading) ? message.slice(heading.length).replace(/^[.\s]+/, '') || message : message);

export type LinkPhase =
  | { kind: 'checking' }
  | { kind: 'ready'; email: string; otherAccount: boolean }
  | { kind: 'opening' }
  | { kind: 'failed'; message: string; canResend: boolean }
  | { kind: 'sending' }
  | { kind: 'resent' }
  | { kind: 'resend-failed'; message: string };

export function LinkPage(props: { token: string; go?(path: string): void; initial?: LinkPhase }) {
  const [phase, setPhase] = useState<LinkPhase>(props.initial ?? { kind: 'checking' });
  const started = useRef(false);
  const go = props.go ?? ((path: string) => window.location.replace(path));
  useEffect(() => {
    if (started.current || props.initial) return;   // once, even in React's development double run
    started.current = true;
    // only looks: nothing is used until the person presses the button
    void postLink('/auth/link/peek', { token: props.token }).then((r) => {
      setPhase(r.ok ? { kind: 'ready', email: r.email ?? '', otherAccount: Boolean(r.otherAccount) } : { kind: 'failed', message: r.error, canResend: r.canResend });
    });
  }, []);
  const open = async (replace: boolean) => {
    setPhase({ kind: 'opening' });
    const r = await postLink('/auth/link/open', { token: props.token, ...(replace ? { replace: true } : {}) });
    if (r.ok) {
      try { window.sessionStorage.setItem(OPENED_KEY, '1'); } catch { track('link-opened'); }
      // the weekly mail's button (/open?link=...&week=<Monday>): the app makes this week's track once it is open.
      // Handed over only here, after a real link signed the person in (chat/weekIdea.ts)
      const week = weekAskIn(window.location.search);
      if (week) { let store: Storage | null = null; try { store = window.sessionStorage; } catch { /* blocked */ } handOffWeek(store, week); }
      go(r.returnTo ?? '/');
      return;
    }
    // signed in to another account since the page loaded: show that, and let the person choose again
    if (r.code === 'other_account') {
      const p = await postLink('/auth/link/peek', { token: props.token });
      setPhase(p.ok ? { kind: 'ready', email: p.email ?? '', otherAccount: true } : { kind: 'failed', message: p.error, canResend: p.canResend });
      return;
    }
    setPhase({ kind: 'failed', message: r.error, canResend: r.canResend });
  };
  const again = async () => {
    setPhase({ kind: 'sending' });
    const r = await linkAgain(props.token);
    setPhase(r.ok ? { kind: 'resent' } : { kind: 'resend-failed', message: r.error });
  };
  return (
    <main className="billing-success">
      <div className="billing-success-card" role="status" aria-live="polite">
        <span className="wordmark billing-success-mark"><Mark size={26} />Shawarma</span>
        {phase.kind === 'checking' && <h1>{t('account.link.checking')}</h1>}
        {phase.kind === 'ready' && <>
          <h1>{t('account.link.confirmTitle')}</h1>
          <p>{t('account.link.signsInAs', { email: phase.email })}</p>
          {phase.otherAccount && <p>{t('account.link.otherAccount')}</p>}
          <p>{t('account.link.notYou')}</p>
          <div className="row">
            <button type="button" className="btn btn-primary" onClick={() => void open(phase.otherAccount)}>{t('account.link.open')}</button>
            <a className="btn btn-outline" href={href('/')}>{t('account.link.home')}</a>
          </div>
        </>}
        {phase.kind === 'opening' && <>
          <h1>{t('account.link.opening')}</h1>
          <p>{t('account.link.signingIn')}</p>
        </>}
        {phase.kind === 'failed' && <>
          <h1>{phase.canResend ? t('account.link.expired') : t('account.link.broken')}</h1>
          <p>{unrepeated(phase.message, phase.canResend ? t('account.link.expired') : t('account.link.broken'))}</p>
          {phase.canResend && <p>{t('account.link.canResend')}</p>}
          <div className="row">
            {phase.canResend && <button type="button" className="btn btn-primary" onClick={() => void again()}>{t('account.link.sendNew')}</button>}
            <a className="btn btn-outline" href={href('/')}>{t('account.link.home')}</a>
          </div>
        </>}
        {phase.kind === 'sending' && <h1>{t('account.link.sending')}</h1>}
        {phase.kind === 'resent' && <>
          <h1>{t('account.link.checkEmail')}</h1>
          <p>{t('account.link.sent')}</p>
        </>}
        {phase.kind === 'resend-failed' && <>
          <h1>{t('account.link.sendFailed')}</h1>
          <p>{phase.message}</p>
          <div className="row">
            <button type="button" className="btn btn-primary" onClick={() => void again()}>{t('account.tryAgain')}</button>
            <a className="btn btn-outline" href={href('/')}>{t('account.link.home')}</a>
          </div>
        </>}
      </div>
    </main>
  );
}
