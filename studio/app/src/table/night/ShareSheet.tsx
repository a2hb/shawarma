// "Share with a game master": a link that gives someone a copy of this board to keep and change. Not "Invite players"
// (link/LinkSheet.tsx), which lets the table listen: each sheet says which is which. It says what is in the link before
// it is made, and its maker can change or remove it (share.ts).
import { useEffect, useState } from 'react';
import { boardPath, type Night } from '@shawarma/shared';
import { href, t } from '../../i18n';
import { serverErrorText } from '../../songs/pageError';
import { track } from '../../seo/track';
import { Sheet } from '../Sheet';
import { makeShare, ownShare, removeShare, updateShare, useShares, type OwnShare } from './share';
import { readyScene } from './store';

export function ShareSheet({ night, onInvite, onClose }: { night: Night; onInvite(): void; onClose(): void }) {
  const mine = useShares()[night.id];
  const [state, setState] = useState<OwnShare | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [sure, setSure] = useState(false);
  const run = async (f: () => Promise<void>) => { setBusy(true); setError(''); try { await f(); setState(await ownShare(night)); } catch (e) { setError(serverErrorText(e)); } finally { setBusy(false); } };
  // how the link is doing, as the sheet opens
  useEffect(() => { let away = false; ownShare(night).then((s) => { if (!away) setState(s); }, (e: unknown) => { if (!away) setError(serverErrorText(e)); }); return () => { away = true; }; }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const url = mine ? `${window.location.origin}${href(boardPath(mine.id))}` : '';
  const copy = async () => { try { await navigator.clipboard.writeText(url); setCopied(true); } catch { setCopied(false); } };
  // what they will read: every name in it, to look at before it goes out
  const names = [night.name || t('table.nights.unnamed'), ...night.scenes.flatMap((s) => { const n = 'ready' in s.src ? s.name || readyScene(s.src.ready)?.name : ''; return n ? [n] : []; }), ...night.themes.map((x) => x.name).filter(Boolean)];
  const own = night.scenes.some((s) => 'ready' in s.src);
  return (
    <Sheet title={t('table.board')} onClose={onClose} own>
      {state?.takenDown && mine ? <p role="alert">{t('table.board.down')}</p> : <>
        <p>{t('table.board.why')}</p>
        <dl className="tb-inside">
          <div><dt>{t('table.board.in')}</dt><dd>{t('table.board.inWhat')} <span className="tb-names">{names.join(t('table.nights.comma'))}</span></dd></div>
          <div><dt>{t('table.board.out')}</dt><dd>{t('table.board.outWhat')}</dd></div>
        </dl>
      </>}
      {mine ? <>
        {!state?.takenDown && <>
          <p className="tb-address" dir="ltr">{url}</p>
          {state && <p role="status">{state.copies ? t('table.board.copies', { count: state.copies }) : t('table.board.noCopies')}{state.behind && <> {t('table.board.behind')}</>}</p>}
        </>}
        <div className="tb-row">
          {!state?.takenDown && <button type="button" className="tb-go" onClick={() => void copy()}>{copied ? t('table.copied') : t('table.copy')}</button>}
          {state?.behind && !state.takenDown && <button type="button" className="tb-go tb-soft" disabled={busy} onClick={() => void run(() => updateShare(night))}>{t('table.board.update')}</button>}
          <button type="button" className="tb-go tb-soft" disabled={busy} onClick={() => { if (!sure) { setSure(true); return; } setSure(false); setCopied(false); void run(() => removeShare(night.id)); }}>{t(sure ? 'table.board.removeSure' : 'table.board.remove')}</button>
        </div>
      </> : <div className="tb-row"><button type="button" className="tb-go" disabled={busy || !own} aria-busy={busy} onClick={() => { track('table-share'); void run(() => makeShare(night)); }}>{t('table.board.make')}</button></div>}
      {error && <p role="alert" className="tb-err">{error}</p>}
      <p className="tb-small">{t('table.board.notInvite')} <button type="button" className="tb-link-btn" onClick={onInvite}>{t('table.link')}</button></p>
    </Sheet>
  );
}
