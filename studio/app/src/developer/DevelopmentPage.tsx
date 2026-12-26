// Development: its own page in the signed-in app (/development), opened from the account menu (the avatar). API keys
// (a new key is shown once), how to connect an agent, and the apps signed in through a connector, all from the
// server (developer/api.ts: GET/POST/DELETE /api/developer/keys and /connections).
import { useEffect, useRef, useState } from 'react';
import { Mark } from '../brand/Mark';
import { ThemeToggle } from '../landing/DocPage';
import { toastMs, toasts, useToast } from '../console/toastStore';
import { clientsFor, KEY_PLACEHOLDER, planNoteFor, type ClientId } from './setup';
import { day, developerApi, usageLine, when, type ApiKey, type Connection, type DeveloperApi, type DeveloperSummary } from './api';
import '../projects/projects.css';
import '../account/account.css';
import '../console/toast.css';
import './development.css';
import { href, t } from '../i18n';
import { rich } from '../i18n/rich';

/** Where the page is: loading (a skeleton), the server's answer, or why it could not load. */
export type Load = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; data: DeveloperSummary };
/** A state to open in. */
export type DevelopmentStart = 'list' | 'new' | 'created' | 'revoke';

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async (id: string, text: string) => {
    try { await navigator.clipboard.writeText(text); } catch { /* the text stays selectable */ }
    setCopied(id); setTimeout(() => setCopied((c) => (c === id ? null : c)), 2000);
  };
  return { copied, copy };
}

const message = (e: unknown) => (e instanceof Error && e.message ? e.message : t('account.somethingWrong'));

/** The plan's note: what an agent can do on it (the server's numbers). */
export function planNote(d: DeveloperSummary): string {
  const note = planNoteFor();
  if (d.plan !== 'free') return note.pro;
  // the note says 30 a day and 3 projects in every language: the server's numbers go in their place
  return note.free.replace(/(^|\D)30(?!\d)/, `$1${d.limits.songsPerDay}`).replace(/(^|\D)3(?!\d)/, `$1${d.limits.maxProjects}`);
}

/** One notice at a time at the foot of the page (the app's toasts, without the song panel). */
function DevToast() {
  const toast = useToast();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    clearTimeout(timer.current);
    if (toast) timer.current = setTimeout(() => toasts.dismiss(toast.id), toastMs(toast) ?? 12_000);   // its toasts show no action button
    return () => clearTimeout(timer.current);
  }, [toast]);
  return (
    <div className="toast-area dev-toast-area" role="status" aria-live="polite">
      {toast && (
        <div key={toast.id} className={`toast toast-${toast.kind}`}>
          <span className="toast-msg">{toast.message}</span>
          <button type="button" className="toast-close" aria-label={t('account.dismiss')} onClick={() => toasts.dismiss(toast.id)}>×</button>
        </div>
      )}
    </div>
  );
}

function Skeleton({ rows, label }: { rows: number; label: string }) {
  return (
    <ul className="dev-list" aria-busy="true" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="dev-row dev-skeleton-row" aria-hidden="true">
          <div className="dev-row-main"><span className="dev-skeleton dev-skeleton-title" /><span className="dev-skeleton dev-skeleton-line" /></div>
        </li>
      ))}
    </ul>
  );
}

export function DevelopmentPage({ api: given, initial, start = 'list' }: { api?: DeveloperApi; initial?: Load; start?: DevelopmentStart }) {
  const api = useRef(given ?? developerApi()).current;
  const [load, setLoad] = useState<Load>(initial ?? { state: 'loading' });
  const data = load.state === 'ready' ? load.data : null;
  const [naming, setNaming] = useState(start === 'new');
  const [name, setName] = useState(start === 'new' ? 'Cursor at work' : '');
  const [busy, setBusy] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<{ name: string; key: string } | null>(start === 'created' && data?.keys[0] ? { name: data.keys[0].name, key: `shk_${'x'.repeat(39)}${data.keys[0].last4}` } : null);
  const [revoking, setRevoking] = useState<string | null>(start === 'revoke' ? data?.keys[0]?.id ?? null : null);
  const [disconnecting, setDisconnecting] = useState<string | null>(null);
  const [client, setClient] = useState<ClientId>('claude-code');
  const { copied, copy } = useCopy();

  const refresh = async () => {
    try {
      setLoad({ state: 'ready', data: await api.summary() });
    } catch (e) {
      setLoad({ state: 'error', message: message(e) });
    }
  };
  useEffect(() => { if (!initial) void refresh(); }, []);
  useEffect(() => { document.title = t('account.dev.docTitle'); }, []);

  const set = (f: (d: DeveloperSummary) => DeveloperSummary) => setLoad((l) => (l.state === 'ready' ? { state: 'ready', data: f(l.data) } : l));

  const create = async () => {
    const n = name.trim();
    if (!n || busy) return;
    setBusy('create'); setFormError(null);
    try {
      const r = await api.createKey(n);
      set((d) => ({ ...d, keys: [r.key, ...d.keys] }));
      setFresh({ name: r.key.name, key: r.secret });
      setNaming(false); setName('');
    } catch (e) {
      setFormError(message(e));
    } finally { setBusy(null); }
  };
  const revoke = async (k: ApiKey) => {
    setBusy(k.id);
    try {
      await api.revokeKey(k.id);
      set((d) => ({ ...d, keys: d.keys.filter((x) => x.id !== k.id) }));
      setRevoking(null);
      toasts.show(t('account.dev.revoked', { name: k.name }));
    } catch (e) {
      toasts.show(t('account.dev.revokeFailed', { name: k.name, error: message(e) }), 'error');
    } finally { setBusy(null); }
  };
  const disconnect = async (a: Connection) => {
    setBusy(a.id);
    try {
      await api.disconnect(a.id);
      set((d) => ({ ...d, connections: d.connections.filter((x) => x.id !== a.id) }));
      setDisconnecting(null);
      toasts.show(t('account.dev.disconnected', { name: a.clientName }));
    } catch (e) {
      toasts.show(t('account.dev.disconnectFailed', { name: a.clientName, error: message(e) }), 'error');
    } finally { setBusy(null); }
  };

  const clients = clientsFor();
  const c = clients.find((x) => x.id === client)!;
  // a key made just now goes into the lines to paste; after that it is never shown again
  const keyText = fresh?.key ?? KEY_PLACEHOLDER;
  const mcpUrl = data?.mcpUrl;

  return (
    <div className="dev">
      <header className="dev-top">
        <a className="wordmark dev-brand" href={href('/')}><Mark size={28} /><span className="dev-brand-word">Shawarma</span></a>
        <span className="dev-top-tools"><ThemeToggle /><a className="btn btn-outline" href={href('/')}>{t('account.backToTracks')}</a></span>
      </header>

      <main className="dev-body">
        <div className="dev-title">
          <h1>{t('account.dev.title')}</h1>
          <p className="dev-lede">{rich('account.dev.lede', { a: (c) => <a href={href('/developers')} target="_blank" rel="noopener">{c}</a> })}</p>
        </div>

        {load.state === 'error' && (
          <div className="dev-error" role="alert">
            <p><strong>{t('account.dev.loadFailed')}</strong> {load.message}</p>
            <button type="button" className="btn btn-outline" onClick={() => { setLoad({ state: 'loading' }); void refresh(); }}>{t('account.tryAgain')}</button>
          </div>
        )}

        {data && (
          <p className="dev-plan">
            <span className={`plan-badge${data.plan !== 'free' ? ' pro' : ''}`}>{data.plan === 'studio' ? 'Studio' : data.plan === 'pro' ? 'Pro' : t('account.menu.badgeFree')}</span>
            <span>{planNote(data)}{data.plan === 'free' && <> <a href={href('/pricing')}>{t('account.dev.seePro')}</a></>}</span>
          </p>
        )}
        {load.state === 'loading' && <p className="dev-plan" aria-hidden="true"><span className="dev-skeleton dev-skeleton-line" /></p>}

        <section className="dev-section" aria-labelledby="dev-keys">
          <div className="dev-head">
            <h2 id="dev-keys">{t('account.dev.keys')}</h2>
            {data && !naming && !fresh && <button type="button" className="btn btn-primary" onClick={() => { setNaming(true); setFormError(null); }}>{t('account.dev.newKey')}</button>}
          </div>
          <p className="dev-dim">{t('account.dev.keysAbout')}</p>

          {naming && (
            <form className="dev-new" onSubmit={(e) => { e.preventDefault(); void create(); }}>
              <label className="dev-label" htmlFor="dev-key-name">{t('account.dev.name')}</label>
              <input id="dev-key-name" type="text" className="dev-input" value={name} onChange={(e) => setName(e.target.value)}
                placeholder={t('account.dev.namePlaceholder')} autoComplete="off" maxLength={60} autoFocus aria-describedby="dev-key-name-help" />
              <p className="dev-dim dev-small" id="dev-key-name-help">{t('account.dev.nameHelp')}</p>
              {formError && <p className="dev-form-error" role="alert">{formError}</p>}
              <div className="row dev-end">
                <button type="button" className="btn btn-ghost" onClick={() => { setNaming(false); setName(''); setFormError(null); }}>{t('account.cancel')}</button>
                <button type="submit" className="btn btn-primary" disabled={!name.trim() || busy === 'create'}>{busy === 'create' ? t('account.dev.creating') : t('account.dev.create')}</button>
              </div>
            </form>
          )}

          {fresh && (
            <div className="dev-fresh" role="status">
              <strong>{t('account.dev.freshTitle')}</strong>
              <p>{t('account.dev.freshOnce', { name: fresh.name })}</p>
              <div className="dev-copy-row">
                <input type="text" readOnly className="dev-input dev-mono" value={fresh.key} aria-label={t('account.dev.freshLabel')} onFocus={(e) => e.currentTarget.select()} />
                <button type="button" className="btn btn-primary" onClick={() => void copy('fresh', fresh.key)}>{copied === 'fresh' ? t('account.copied') : t('account.copy')}</button>
              </div>
              <p className="dev-small">{t('account.dev.freshFilled')}</p>
              <button type="button" className="btn btn-outline dev-done" onClick={() => setFresh(null)}>{t('account.dev.freshDone')}</button>
            </div>
          )}

          {load.state === 'loading' && <Skeleton rows={2} label={t('account.dev.keys')} />}
          {data && (
            <ul className="dev-list" aria-label={t('account.dev.keys')}>
              {data.keys.map((k) => (
                <li key={k.id} className={revoking === k.id ? 'dev-row confirming' : 'dev-row'}>
                  <div className="dev-row-main">
                    <div className="dev-row-title"><span className="dev-name">{k.name}</span><code className="dev-last4" aria-label={t('account.dev.endsIn', { last4: k.last4 })}>shk_…{k.last4}</code></div>
                    <span className="dev-dim">{t('account.dev.created', { day: day(k.createdAt) })} · {k.lastUsedAt ? t('account.dev.lastUsed', { when: when(k.lastUsedAt) }) : t('account.dev.neverUsed')}</span>
                    <span className="dev-dim">{usageLine(k.usage)}</span>
                  </div>
                  {revoking !== k.id && <button type="button" className="btn btn-ghost" aria-label={t('account.dev.revokeName', { name: k.name })} onClick={() => setRevoking(k.id)}>{t('account.dev.revoke')}</button>}
                  {revoking === k.id && (
                    <div className="dev-confirm" role="group" aria-label={t('account.dev.revokeAsk', { name: k.name })}>
                      <span>{t('account.dev.revokeConfirm')}</span>
                      <div className="row">
                        <button type="button" className="btn btn-ghost" onClick={() => setRevoking(null)}>{t('account.dev.keepIt')}</button>
                        <button type="button" className="btn btn-danger" disabled={busy === k.id} onClick={() => void revoke(k)}>{busy === k.id ? t('account.dev.revoking') : t('account.dev.revokeKey')}</button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
              {!data.keys.length && <li className="dev-empty dev-dim">{t('account.dev.noKeys')}</li>}
            </ul>
          )}
        </section>

        <section className="dev-section" aria-labelledby="dev-connect">
          <h2 id="dev-connect">{t('account.dev.connect')}</h2>
          <div className="dev-clients" role="tablist" aria-label={t('account.dev.agent')}>
            {clients.map((x) => (
              <button key={x.id} type="button" role="tab" aria-selected={x.id === client} className={`dev-tab${x.id === client ? ' on' : ''}`} onClick={() => setClient(x.id)}>{x.name}</button>
            ))}
          </div>
          <div className="dev-client" role="tabpanel" aria-label={c.name}>
            <div className="dev-snippet-head">
              <p className="dev-dim">{c.where}</p>
              {c.snippet && <button type="button" className="btn btn-outline" onClick={() => void copy(c.id, c.snippet!(keyText, mcpUrl))}>{copied === c.id ? t('account.copied') : t('account.copy')}</button>}
            </div>
            {c.snippet && <pre className="dev-code" tabIndex={0} aria-label={t('account.dev.setup', { name: c.name })}><code>{c.snippet(keyText, mcpUrl)}</code></pre>}
            {c.steps && <>
              <div className="dev-copy-row">
                <input type="text" readOnly className="dev-input dev-mono" value={mcpUrl ?? ''} aria-label={t('account.dev.address')} onFocus={(e) => e.currentTarget.select()} />
                <button type="button" className="btn btn-outline" disabled={!mcpUrl} onClick={() => void copy(c.id, mcpUrl!)}>{copied === c.id ? t('account.copied') : t('account.copy')}</button>
              </div>
              <ol className="dev-steps">{c.steps.map((s) => <li key={s}>{s}</li>)}</ol>
            </>}
            {c.auth === 'key' && !fresh && <p className="dev-dim dev-small">{t('account.dev.replaceKey', { key: KEY_PLACEHOLDER })}</p>}
            <p className="dev-dim dev-small">{t('account.dev.thenAsk')}</p>
          </div>
        </section>

        <section className="dev-section" aria-labelledby="dev-apps">
          <h2 id="dev-apps">{t('account.dev.apps')}</h2>
          <p className="dev-dim">{t('account.dev.appsAbout')}</p>
          {load.state === 'loading' && <Skeleton rows={1} label={t('account.dev.apps')} />}
          {data && (
            <ul className="dev-list" aria-label={t('account.dev.apps')}>
              {data.connections.map((a) => (
                <li key={a.id} className={disconnecting === a.id ? 'dev-row confirming' : 'dev-row'}>
                  <div className="dev-row-main">
                    <span className="dev-name">{a.clientName}</span>
                    <span className="dev-dim">{t('account.dev.connected', { day: day(a.createdAt) })} · {a.lastUsedAt ? t('account.dev.lastUsed', { when: when(a.lastUsedAt) }) : t('account.dev.neverUsed')} · {a.redirectHost}</span>
                    <span className="dev-dim">{usageLine(a.usage)}</span>
                  </div>
                  {disconnecting !== a.id && <button type="button" className="btn btn-ghost" aria-label={t('account.dev.disconnectName', { name: a.clientName })} onClick={() => setDisconnecting(a.id)}>{t('account.dev.disconnect')}</button>}
                  {disconnecting === a.id && (
                    <div className="dev-confirm" role="group" aria-label={t('account.dev.disconnectAsk', { name: a.clientName })}>
                      <span>{t('account.dev.disconnectConfirm', { name: a.clientName })}</span>
                      <div className="row">
                        <button type="button" className="btn btn-ghost" onClick={() => setDisconnecting(null)}>{t('account.dev.keepIt')}</button>
                        <button type="button" className="btn btn-danger" disabled={busy === a.id} onClick={() => void disconnect(a)}>{busy === a.id ? t('account.dev.disconnecting') : t('account.dev.disconnect')}</button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
              {!data.connections.length && <li className="dev-empty dev-dim">{t('account.dev.noApps')}</li>}
            </ul>
          )}
        </section>
      </main>
      <DevToast />
    </div>
  );
}
