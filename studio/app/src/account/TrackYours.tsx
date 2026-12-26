import { useState } from 'react';
import './account.css';
import { RightToUse } from './TakeTrackWall';
import { t } from '../i18n';
import { CloseIcon } from '../shell/PhoneShell';
import { useBigSheet } from '../shell/bigSheet';
import { DialogFrame } from '../shell/dialog';
import { appErrorText } from '../songs/pageError';

const DownloadGlyph = () => <svg className="ic ic-4" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 3v9M6 9l4 4 4-4M4 16h12" /></svg>;

/**
 * After the payment for one track ("Take this track with you"): "It is yours", what was paid, the right-to-use line
 * again, and the two downloads. `onDownload` makes the file (the app's own export) and hands it to the browser; it
 * answers with the words to show (what was downloaded, or what went wrong). A phone gets the sheet from the foot; a
 * laptop the dialog.
 */
export function TrackYours(props: { name: string; paid?: string | null; onClose(): void; onDownload(kind: 'wav' | 'mp3'): Promise<{ text: string; failed?: boolean } | null> }) {
  const phone = useBigSheet();
  const [busy, setBusy] = useState<'wav' | 'mp3' | null>(null);
  const [said, setSaid] = useState<{ text: string; failed?: boolean } | null>(null);
  const run = async (kind: 'wav' | 'mp3') => {
    setBusy(kind);
    setSaid(null);
    try { setSaid(await props.onDownload(kind)); } catch (e) { setSaid({ text: appErrorText(e), failed: true }); } finally { setBusy(null); }
  };
  const button = (kind: 'wav' | 'mp3', cls: string) => (
    <button type="button" className={`btn ${cls}`} disabled={busy !== null} aria-busy={busy === kind} aria-label={t(kind === 'wav' ? 'account.yours.wav' : 'account.yours.mp3')} onClick={() => void run(kind)}>
      <DownloadGlyph /> {kind === 'wav' ? 'WAV' : 'MP3'}
    </button>
  );
  return (
    <DialogFrame labelledBy="yours-title" className="take-wall take-yours" phone={phone} onClose={props.onClose}>
        {phone && <span className="action-sheet-grab" aria-hidden="true" />}
        <div className="modal-head">
          <h2 id="yours-title">{t('account.yours.title')}</h2>
          <button className="btn btn-ghost btn-icon" aria-label={t('account.upgrade.close')} onClick={props.onClose}>{phone ? <CloseIcon /> : '×'}</button>
        </div>
        <form className="modal-section" onSubmit={(e) => { e.preventDefault(); props.onClose(); }}>
          <p className="take-yours-name">{t('account.yours.name', { name: props.name })}{props.paid && <span className="take-paid">{t('account.yours.paid', { price: props.paid })}</span>}</p>
          <RightToUse />
          <div className="take-downloads">
            {button('wav', 'btn-primary')}
            {button('mp3', 'btn-outline')}
          </div>
          <p role="status" className={said?.failed ? 'err-text' : 'muted'}>{busy ? t('account.yours.making') : said?.text ?? ''}</p>
          <p className="muted upgrade-fine">{t('account.yours.receipt')}</p>
        </form>
    </DialogFrame>
  );
}
