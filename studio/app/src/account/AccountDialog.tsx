// The Account page (account menu > Account): download everything, end every session, delete the account.
// Sign-in is Google only; losing access is a support mail (Terms, Privacy).
import { useEffect, useState } from 'react';
import { Modal } from '../projects/Modal';
import { defaultLinks } from '../landing/contact';
import { deleteMyAccount, exportMyData, signOutEverywhere } from './accountApi';
import { getTrackReceipts, type TrackReceipt } from './billingApi';
import { paidText } from './TakeTrackWall';
import './account.css';
import { ReportProblem } from '../feedback/ReportProblem';
import { ServerError } from '../api';
import { formatDate, t } from '../i18n';
import { rich } from '../i18n/rich';
import { appErrorText } from '../songs/pageError';

export function AccountDialog(props: {
  email: string;
  onClose(): void;
  /** After sign out everywhere or deletion: leave the app (default: go to the front page). */
  onSignedOut?(): void;
  /** A subscription that would charge again: it is to be cancelled before the account can go. */
  subscribed?: boolean;
  /** Opens Manage billing (cancel a subscription before deleting). */
  onManageBilling?(): Promise<void>;
  /** The tracks paid for once (tests give them; the page asks the server). */
  receipts?: TrackReceipt[];
}) {
  const [busy, setBusy] = useState<null | 'export' | 'everywhere' | 'delete'>(null);
  const [error, setError] = useState<string | null>(null);
  // the server refused deletion while a subscription still charges (code subscription_active): offer Manage billing
  const [needsBilling, setNeedsBilling] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState('');
  // tracks paid for once ("Take this track with you"): the receipts, refunded ones too; none: the section is not shown
  const [receipts, setReceipts] = useState<TrackReceipt[]>(props.receipts ?? []);
  useEffect(() => { if (!props.receipts) void getTrackReceipts().then(setReceipts).catch(() => {}); }, []);
  const out = props.onSignedOut ?? (() => window.location.assign('/'));

  const run = async (kind: NonNullable<typeof busy>, fn: () => Promise<void>) => {
    setBusy(kind); setError(null); setNotice(null); setNeedsBilling(false);
    try { await fn(); } catch (e) { setError(appErrorText(e)); setNeedsBilling(e instanceof ServerError && e.code === 'subscription_active'); } finally { setBusy(null); }
  };
  const matches = typed.trim().toLowerCase() === props.email.toLowerCase();

  return (
    <Modal title={t('account.title')} onClose={props.onClose} className="account-dialog">
      <section className="modal-section">
        <p className="account-email">{props.email}</p>
        <p className="muted">{rich('account.signedInGoogle', { a: (c) => <a href={defaultLinks.contact} target="_blank" rel="noopener">{c}</a> })}</p>
      </section>
      <section className="modal-section">
        <div className="row"><button className="btn btn-outline" disabled={busy !== null} onClick={() => void run('export', async () => { await exportMyData(); setNotice(t('account.exportDownloading')); })}>
          {busy === 'export' ? t('account.exportPreparing') : t('account.export')}
        </button>
        <button className="btn btn-outline" disabled={busy !== null} onClick={() => void run('everywhere', async () => { await signOutEverywhere(); out(); })}>
          {busy === 'everywhere' ? t('account.signingOut') : t('account.signOutEverywhere')}
        </button></div>
      </section>
      {receipts.length > 0 && (
        <section className="modal-section" aria-label={t('account.receipts.title')}>
          <p className="muted">{t('account.receipts.title')}</p>
          <ul className="account-receipts">
            {receipts.map((r) => (
              <li key={r.orderId}>
                <span>{t('account.receipts.line', { track: r.track, price: paidText(r.currency, r.amount), date: formatDate(new Date(r.paidAt), { year: 'numeric', month: 'short', day: 'numeric' }) })}{r.refunded && ` · ${t('account.receipts.refunded')}`}</span>
                <small>{t('account.receipts.order', { id: r.orderId })}</small>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="modal-section account-danger">
        <p className="muted">{t('account.deleteWarning')}{props.subscribed && ` ${t('account.deleteCancelFirst')}`}</p>
        {!confirming
          ? <div className="row"><button className="btn btn-danger" disabled={busy !== null} onClick={() => setConfirming(true)}>{t('account.deleteStart')}</button></div>
          : (
            <form className="account-delete" onSubmit={(e) => { e.preventDefault(); if (matches) void run('delete', async () => { await deleteMyAccount(typed); out(); }); }}>
              <label><span>{rich('account.deleteType', { email: <strong>{props.email}</strong> })}</span>
                <input type="text" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} aria-label={t('account.deleteTypeLabel')} />
              </label>
              <div className="row">
                <button type="button" className="btn btn-ghost" onClick={() => { setConfirming(false); setTyped(''); }}>{t('account.cancel')}</button>
                <button type="submit" className="btn btn-danger" disabled={!matches || busy !== null}>{busy === 'delete' ? t('account.deleting') : t('account.deleteForGood')}</button>
              </div>
            </form>
          )}
      </section>
      {notice && <p role="status" className="modal-section muted">{notice}</p>}
      {error && (
        <div role="alert" className="modal-section err-text">
          {error}
          {props.onManageBilling && needsBilling && <> <button className="btn btn-outline" onClick={() => void props.onManageBilling!().catch((e) => { setNeedsBilling(false); setError(appErrorText(e)); })}>{t('account.manageBilling')}</button></>}
          {!needsBilling && <> <ReportProblem error={error} /></>}
        </div>
      )}
    </Modal>
  );
}
