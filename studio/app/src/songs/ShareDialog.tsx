import { useEffect, useState } from 'react';
import { Modal } from '../projects/Modal';
import { ReportProblem } from '../feedback/ReportProblem';
import { embedSnippet, embedUrl, EMBED_HEIGHT, type EmbedSize } from '@shawarma/shared';
import { countEmbedCopy, getShare, setRemixAllowed, songUrl, stopSharing, type OwnShare } from './api';
import { track } from '../seo/track';
import { saveNameOnly } from './nameForm';
import { countShare, shareNow } from './shareNow';
import './songs.css';
import { lang, t } from '../i18n';
import { appErrorText } from './pageError';

/**
 * Share (hosted): a public link to the saved song that anyone can play, and remix if the maker allows it. No
 * nickname is asked first: the first share gives the account a made-up name ("Quiet Fox 27"), shown on the page, and
 * "Change nickname" opens the name field. `editName`: open on that field ("Change the name" in the chat). `dirty`:
 * the editor has unsaved edits (they are not shared until saved).
 */
export function ShareDialog(props: { projectId: string; projectName: string; dirty: boolean; editName?: boolean; onClose(): void }) {
  const [share, setShare] = useState<OwnShare | null>(null);
  const [nickname, setNick] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [draftNick, setDraftNick] = useState('');
  const [editingNick, setEditingNick] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  // "Put it on a site": the player's size, and which of its two buttons copied last
  const [size, setSize] = useState<EmbedSize>('player');
  const [embedCopied, setEmbedCopied] = useState<'embed' | 'link' | null>(null);

  useEffect(() => {
    getShare(props.projectId)
      .then((r) => { setShare(r.share); setNick(r.nickname); setDraftNick(r.nickname ?? ''); setLoaded(true); if (props.editName) setEditingNick(true); })
      .catch((e: unknown) => { setError(appErrorText(e)); setLoaded(true); });
  }, [props.projectId]);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await fn(); } catch (e) { setError(appErrorText(e)); } finally { setBusy(false); }
  };
  // the name form only saves the name: it never shares, so a stopped or never-shared track stays private
  const pickNickname = () => act(async () => {
    const saved = await saveNameOnly(draftNick);
    setNick(saved); setEditingNick(false);
  });
  const doShare = (update = false) => act(async () => {
    const first = !share?.shared;
    const r = await shareNow(props.projectId, update);
    setShare(r.share);
    if (r.nickname) { setNick(r.nickname); setDraftNick(r.nickname); }
    if (first) countShare('dialog', 'none');
  });
  const doStop = () => act(async () => { setShare((await stopSharing(props.projectId)).share); });
  // the switch moves at once; it moves back if the server refuses
  const doRemix = (on: boolean) => {
    const before = share;
    if (before) setShare({ ...before, remix: on });
    void act(async () => {
      try { setShare((await setRemixAllowed(props.projectId, on)).share); } catch (e) { setShare(before); throw e; }
    });
  };
  const copy = async (url: string) => {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    catch { setError(t('chat.share.copyRefused')); }
  };

  const url = share ? songUrl(share.id) : '';
  const embedLang = lang() === 'ar' ? 'ar' : 'en';
  const snippet = share ? embedSnippet(window.location.origin, share.id, props.projectName, { size, lang: embedLang }) : '';
  const copyEmbed = async (what: 'embed' | 'link') => {
    try {
      await navigator.clipboard.writeText(what === 'embed' ? snippet : url);
      setEmbedCopied(what);
      setTimeout(() => setEmbedCopied((w) => (w === what ? null : w)), 2000);
      if (what === 'embed' && share) { track('embed-copy', { size }); void countEmbedCopy(props.projectId); }
    } catch { setError(t('chat.share.copyRefused')); }
  };
  return (
    <Modal title={t('chat.share.title', { name: props.projectName })} onClose={props.onClose} className="share-dialog">
      {!loaded && <p className="modal-section muted">{t('common.loading')}</p>}

      {loaded && editingNick && (
        <form className="modal-section share-nick" onSubmit={(e) => { e.preventDefault(); void pickNickname(); }}>
          <p>{t('chat.share.nickShows')}</p>
          <label className="field">
            <span>{t('chat.share.nickname')}</span>
            <input type="text" value={draftNick} maxLength={24} autoFocus aria-label={t('chat.share.nickname')} placeholder={t('chat.share.nickExample')}
              onChange={(e) => setDraftNick(e.target.value)} />
          </label>
          <div className="modal-actions">
            <button type="button" className="btn btn-ghost" onClick={() => { setEditingNick(false); setDraftNick(nickname ?? ''); }}>{t('chat.share.cancel')}</button>
            <button type="submit" className="btn btn-primary" disabled={busy || draftNick.trim().length < 2}>{t('chat.share.saveNick')}</button>
          </div>
        </form>
      )}

      {loaded && !editingNick && share?.takenDown && (
        <div className="modal-section">
          <p>{t('chat.share.takenDown')}</p>
        </div>
      )}

      {loaded && !editingNick && !share?.takenDown && (!share || !share.shared) && (
        <div className="modal-section">
          <p>{share ? t('chat.share.off') : t('chat.share.anyone')}</p>
          {props.dirty && <p className="share-note">{t('chat.share.lastSaved')}</p>}
          {nickname
            ? <p className="muted share-hint">{t('chat.share.shownAs', { nickname })} <button type="button" className="link-button" onClick={() => setEditingNick(true)}>{t('chat.share.changeNick')}</button></p>
            : <p className="muted share-hint">{t('chat.share.nameGiven')}</p>}
          <div className="modal-actions">
            <button className="btn btn-ghost" onClick={props.onClose}>{t('chat.share.cancel')}</button>
            <button className="btn btn-primary" disabled={busy} onClick={() => void doShare()}>{share ? t('chat.share.again') : t('chat.share.share')}</button>
          </div>
        </div>
      )}

      {loaded && !editingNick && share?.shared && (
        <div className="modal-section share-live">
          <p>{share.remix ? t('chat.share.liveRemix') : t('chat.share.live')}</p>
          <div className="share-link-row">
            <input type="text" readOnly value={url} aria-label={t('chat.share.link')} onFocus={(e) => e.currentTarget.select()} />
            <button className="btn btn-primary" onClick={() => void copy(url)}>{copied ? t('chat.share.copied') : t('chat.share.copy')}</button>
          </div>
          {!share.upToDate && (
            <div className="share-update">
              <span>{t('chat.share.older')}</span>
              <button className="btn" disabled={busy} onClick={() => void doShare(true)}>{t('chat.share.update')}</button>
            </div>
          )}
          {share.upToDate && props.dirty && <p className="share-note">{t('chat.share.saveFirst')}</p>}
          <label className="switch-row">
            <span>{t('chat.share.remix')}</span>
            <input type="checkbox" switch="" role="switch" checked={share.remix} onChange={(e) => doRemix(e.target.checked)} />
          </label>
          <p className="muted share-hint">
            {t(nickname ? 'chat.share.stats' : 'chat.share.statsNoName', { plays: t('chat.share.plays', { count: share.plays }), remixes: t('chat.share.remixes', { count: share.remixes }), nickname: nickname ?? '' })}{' '}
            <button type="button" className="link-button" onClick={() => setEditingNick(true)}>{t(nickname ? 'chat.share.changeNick' : 'chat.share.addName')}</button>
          </p>
          <div className="share-embed">
            <p className="share-embed-title">{t('chat.share.embedTitle')} <span className="share-new">{t('chat.share.new')}</span></p>
            <div className="share-embed-tabs" role="radiogroup" aria-label={t('chat.share.embedSize')}>
              {(['player', 'small'] as const).map((z) => (
                <button key={z} type="button" role="radio" aria-checked={size === z} onClick={() => setSize(z)}>{t(z === 'player' ? 'chat.share.embedPlayer' : 'chat.share.embedSmall')}</button>
              ))}
            </div>
            {/* the real player, as a site shows it (?preview: not counted as a site's view) */}
            <iframe className="share-embed-preview" key={`${size}-${share.updatedAt}`} src={`${embedUrl(window.location.origin, share.id, { size, lang: embedLang })}${size === 'small' ? '&' : '?'}preview=1&theme=${document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'}`}
              height={EMBED_HEIGHT[size]} title={t('chat.share.embedPreview')} loading="lazy" />
            <pre className="share-embed-code" aria-label={t('chat.share.embedCode')}>{snippet}</pre>
            <div className="share-embed-actions">
              <button type="button" className={embedCopied === 'embed' ? 'btn btn-done' : 'btn btn-primary'} onClick={() => void copyEmbed('embed')}>
                {embedCopied === 'embed' ? t('chat.share.embedCopied') : t('chat.share.copyEmbed')}
              </button>
              <button type="button" className="btn" onClick={() => void copyEmbed('link')}>{embedCopied === 'link' ? t('chat.share.linkCopied') : t('chat.share.copyLinkOnly')}</button>
            </div>
            <p className="muted share-hint">{t('chat.share.embedNote')}</p>
          </div>
          <div className="modal-actions">
            <button className="btn btn-ghost danger" disabled={busy} onClick={() => void doStop()}>{t('chat.share.stop')}</button>
            <a className="btn" href={url} target="_blank" rel="noopener">{t('chat.share.open')}</a>
          </div>
        </div>
      )}

      {error && <p className="err-text share-error" role="alert">{error} <ReportProblem error={error} /></p>}
    </Modal>
  );
}
