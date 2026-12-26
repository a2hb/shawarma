// /consent?request=<id>: where the server's /oauth/authorize sends the person (MCP connectors: Claude.ai, ChatGPT…).
// Signed out: sign in first, with Google or a code by email, and come back here. Signed in: the request from the
// server (GET /api/oauth/requests/:id), then the answer (POST), which sends the browser back to the app that asked.
import { useEffect, useRef, useState } from 'react';
import type { Me } from '../api';
import { ServerError, signOut } from '../api';
import { openEmailSignIn } from '../seo/emailSignIn';
import { developerApi, type ConsentApi, type ConsentRequest } from './api';
import { ConsentNote, ConsentScreen, ConsentSignIn, type ConsentAccount } from './ConsentScreen';
import '../landing/landing.css';
import '../seo/signIn.css';
import { t } from '../i18n';
import { serverErrorText } from '../songs/pageError';

type State = { kind: 'loading' } | { kind: 'gone'; message: string } | { kind: 'ready'; request: ConsentRequest };

/** The request id in the address, or null. */
export const consentRequestId = (search: string) => {
  const id = new URLSearchParams(search).get('request');
  return id && /^[A-Za-z0-9_-]{16,40}$/.test(id) ? id : null;
};

/** Where sign-in comes back to: this screen, with its request. */
export const consentReturn = (id: string) => `/consent?request=${id}`;
export const googleSignInHref = (id: string) => `/auth/google?return=${encodeURIComponent(consentReturn(id))}`;

/** The account line: name, address, plan, and what is left of the AI allowance (Pro) or the free replies (Free). */
export function consentAccount(me: Extract<Me, { mode: 'hosted' }>): ConsentAccount {
  const b = me.billing;
  const allowance = b.freeReplies ? t('account.consent.freeLeft', { left: b.freeReplies.left, total: b.freeReplies.total })
    : b.plan !== 'free' ? t('account.consent.pctLeft', { pct: Math.max(0, 100 - b.usedPercent) }) : null;
  return { name: me.user.name ?? '', email: me.user.email, plan: me.plan === 'studio' ? 'Studio' : me.plan === 'pro' ? 'Pro' : 'Free', allowance };
}

export function ConsentPage({ me, api: given }: { me: Extract<Me, { mode: 'hosted' }> | null; api?: ConsentApi }) {
  const api = useRef(given ?? developerApi()).current;
  const id = consentRequestId(window.location.search);
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [busy, setBusy] = useState<'allow' | 'cancel' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { document.title = t('account.consent.docTitle'); }, []);
  useEffect(() => {
    if (!id || !me) return;
    api.request(id).then((request) => setState({ kind: 'ready', request }))
      .catch((e: unknown) => setState({ kind: 'gone', message: e instanceof ServerError && e.code ? serverErrorText(e) : t('account.consent.expiredText') }));
  }, [id, me]);

  if (!id) return <ConsentNote title={t('account.consent.incomplete')} text={t('account.consent.goBack')} />;
  if (!me) {
    return (
      <div className="landing consent-shell">
        <ConsentSignIn googleHref={googleSignInHref(id)} onEmail={() => openEmailSignIn(document, { returnTo: consentReturn(id) })} />
      </div>
    );
  }
  if (state.kind === 'loading') return <ConsentNote title={t('account.consent.oneMoment')} busy />;
  if (state.kind === 'gone') return <ConsentNote title={t('account.consent.expired')} text={state.message} />;

  const answer = async (allow: boolean) => {
    setBusy(allow ? 'allow' : 'cancel');
    setError(null);
    try {
      window.location.assign(await api.decide(id, allow));
    } catch (e) {
      setBusy(null);
      setError(serverErrorText(e));
    }
  };
  return (
    <ConsentScreen request={state.request} account={consentAccount(me)} busy={busy} error={error}
      onAllow={() => void answer(true)} onCancel={() => void answer(false)}
      onSwitch={() => void signOut().finally(() => window.location.reload())} />
  );
}
