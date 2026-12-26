// A failed sign-in comes back to the prerendered landing page as /?error=<code>. The page shows a fixed
// sentence for the code (never text from the URL, so a crafted link cannot put words on our page).
import { t, type MessageKey } from '../i18n';

const MESSAGES: Record<string, MessageKey> = {
  access_denied: 'site.error.access_denied',
  expired: 'site.error.expired',
  unverified_email: 'site.error.unverified_email',
  rate_limited: 'site.error.rate_limited',
  suspended: 'site.error.suspended',
};

export function signInErrorMessage(code: string | null): string | null {
  if (!code) return null;
  return t(Object.hasOwn(MESSAGES, code) ? MESSAGES[code] : 'site.error.fallback');
}

/** Puts the message where Landing renders its `error` prop: a role=alert paragraph above the sign-in. */
export function showSignInError(doc: Document, search: string): void {
  const message = signInErrorMessage(new URLSearchParams(search).get('error'));
  // the home page has a place for it in the first view; elsewhere it stands above the sign-in
  const cta = doc.querySelector('[data-signin-error]') ?? doc.querySelector('.ld-cta');
  if (!message || !cta) return;
  const p = doc.createElement('p');
  p.className = 'ld-error';
  p.setAttribute('role', 'alert');
  p.textContent = message;
  cta.before(p);
}
