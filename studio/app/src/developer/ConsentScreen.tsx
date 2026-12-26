// The connector sign-in's question: Claude.ai, ChatGPT or another MCP client sends the person here
// (/consent?request=<id>, from the server's /oauth/authorize) after they add Shawarma as a connector. The screen
// itself only draws (tests render it); developer/ConsentPage.tsx loads the request and sends the answer.
import { Mark } from '../brand/Mark';
import type { ConsentRequest, Scope } from './api';
import '../account/account.css';
import './consent.css';
import { t } from '../i18n';
import { rich } from '../i18n/rich';

/** Who is signed in, as the card shows them. */
export interface ConsentAccount { name: string; email: string; plan: 'Free' | 'Pro' | 'Studio'; allowance?: string | null }

const Yes = () => <svg className="ic ic-4 consent-yes" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.4l2.9 2.9 6.1-6.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>;
const No = () => <svg className="ic ic-4 consent-no" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>;
const Check = () => <svg className="ic ic-3-5" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5l1.8 1.3 2.2-.1.7 2.1 1.8 1.3-.7 2.1.7 2.1-1.8 1.3-.7 2.1-2.2-.1L8 14.5l-1.8-1.3-2.2.1-.7-2.1-1.8-1.3.7-2.1-.7-2.1 1.8-1.3.7-2.1 2.2.1z" fill="currentColor" /><path d="M5.4 8.2l1.8 1.8 3.5-3.7" fill="none" stroke="var(--bg)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>;

/** What each scope lets the app do, in the card's words (scope names stay; the words are the page's language). */
export const scopeLine = (s: Scope): string => t(
  s === 'songs:read' ? 'account.consent.scope.read'
    : s === 'songs:write' ? 'account.consent.scope.write'
      : s === 'songs:compose' ? 'account.consent.scope.compose'
        : 'account.consent.scope.export',
);

export interface ConsentScreenProps {
  request: ConsentRequest;
  account: ConsentAccount;
  busy?: 'allow' | 'cancel' | null;
  error?: string | null;
  onAllow?(): void;
  onCancel?(): void;
  /** "Not you?": signs out, then the screen asks to sign in again. */
  onSwitch?(): void;
}

export function ConsentScreen({ request, account, busy = null, error = null, onAllow, onCancel, onSwitch }: ConsentScreenProps) {
  const client = request.client;
  const scopes = request.scopes.map((s) => s.scope);
  return (
    <main className="consent">
      <form className="consent-card" onSubmit={(e) => { e.preventDefault(); onAllow?.(); }} aria-labelledby="consent-title">
        <div className="consent-pair" aria-hidden="true">
          <span className="consent-tile"><Mark size={32} /></span>
          <span className="consent-link" />
          <span className="consent-tile consent-tile-client">{client.name.slice(0, 1).toUpperCase()}</span>
        </div>
        <h1 id="consent-title">{t('account.consent.title', { name: client.name })}</h1>
        <p className="consent-lede">
          {t('account.consent.wants', { name: client.name, host: client.redirectHost })}
          {client.verified && <span className="consent-verified"><Check />{t('account.consent.verified')}</span>}
        </p>

        {!client.verified && !client.localOnly && (
          <p className="consent-warn" role="note">{rich('account.consent.unknown', { b: (c) => <strong>{c}</strong>, host: client.redirectHost })}</p>
        )}
        {client.localOnly && (
          <p className="consent-warn" role="note">{rich('account.consent.local', { b: (c) => <strong>{c}</strong>, host: client.redirectHost })}</p>
        )}

        <div className="consent-who">
          <span className="avatar avatar-initial consent-avatar" aria-hidden="true">{(account.name || account.email).slice(0, 1).toUpperCase()}</span>
          <span className="consent-who-text"><strong>{account.name || account.email}</strong><span className="consent-email" dir="ltr">{account.email}</span><span>{account.plan === 'Free' ? t('account.menu.badgeFree') : account.plan}</span></span>
          {onSwitch && <button type="button" className="consent-switch" onClick={onSwitch}>{t('account.consent.notYou')}</button>}
        </div>

        <section className="consent-list" aria-labelledby="consent-can">
          <h2 id="consent-can">{t('account.consent.can', { name: client.name })}</h2>
          <ul>
            {scopes.map((s) => (
              <li key={s}><Yes />{s === 'songs:compose' && account.allowance
                ? <span>{rich('account.consent.fromAllowance', { line: scopeLine(s), dim: (c) => <span className="consent-dim">{c}</span>, allowance: account.allowance })}</span>
                : scopeLine(s)}</li>
            ))}
          </ul>
        </section>
        <section className="consent-list" aria-labelledby="consent-cannot">
          <h2 id="consent-cannot">{t('account.consent.cannot')}</h2>
          <ul>
            <li><No />{t('account.consent.noBilling')}</li>
            <li><No />{t('account.consent.noDelete')}</li>
          </ul>
        </section>

        <p className="consent-fine">{t('account.consent.fine', { name: client.name, host: client.redirectHost })}</p>
        {error && <p className="consent-error" role="alert">{error}</p>}
        <div className="consent-actions">
          <button type="button" className="btn btn-outline" disabled={busy !== null} onClick={onCancel}>{busy === 'cancel' ? t('account.consent.cancelling') : t('account.cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={busy !== null}>{busy === 'allow' ? t('account.consent.allowing') : t('account.consent.allow')}</button>
        </div>
      </form>
    </main>
  );
}

/** Signed out: sign in first (Google or a code by email), then this screen comes back. */
export function ConsentSignIn({ googleHref, onEmail }: { googleHref: string; onEmail(): void }) {
  return (
    <main className="consent">
      <div className="consent-card" aria-labelledby="consent-title">
        <div className="consent-pair" aria-hidden="true"><span className="consent-tile"><Mark size={32} /></span></div>
        <h1 id="consent-title">{t('account.consent.signInTitle')}</h1>
        <p className="consent-lede">{t('account.consent.signInText')}</p>
        <div className="consent-signin">
          <a className="btn btn-primary" href={googleHref}>{t('account.consent.google')}</a>
          <button type="button" className="btn btn-outline" onClick={onEmail}>{t('account.consent.email')}</button>
        </div>
      </div>
    </main>
  );
}

/** Loading, or a request that is gone: the card with one line. */
export function ConsentNote({ title, text, busy }: { title: string; text?: string; busy?: boolean }) {
  return (
    <main className="consent" aria-busy={busy || undefined}>
      <div className="consent-card">
        <div className="consent-pair" aria-hidden="true"><span className="consent-tile"><Mark size={32} /></span></div>
        <h1 id="consent-title">{title}</h1>
        {text && <p className="consent-lede">{text}</p>}
      </div>
    </main>
  );
}
