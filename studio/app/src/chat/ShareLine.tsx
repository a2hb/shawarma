// "Share after Keep": one small row under a change that was kept and then heard once more (useHeardAgain): "Copy
// link" (a phone: its share sheet), "Copy for Discord" (the title and the link, which plays there: server
// render/shareVideo.ts) and "Embed" (the player's code). One tap shares: no nickname first (the server gives the
// account a default name). The line then shows the link, the name the page shows with "Change the name", and,
// because the tap made the track public, the sentence that says so with "Stop sharing". Rules (the chat mounts it
// only under the change in the review bar, never while a reply runs):
//  - never for a track that cannot be shared (taken down after a report), and not until the server said so;
//  - once per track, for good (songs/shareNow.ts askedAt): shown under one change, never under a later one; closed is closed.
// The line asks the server first (may this track be shared?). Until the answer is in, its room is kept (an unseen
// copy of the ask, nothing to tap), so the chat does not move when it shows; and each time its size changes it tells
// the chat (`onGrew`), which keeps its newest thing in view for a reader who is at the bottom.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { track } from '../seo/track';
import { ShareDialog } from '../songs/ShareDialog';
import { getShare, songUrl, stopSharing, type OwnShare } from '../songs/api';
import { embedSnippet } from '@shawarma/shared';
import { askedAt, copyText, countShare, discordText, HEARD_AGAIN_MS, lineAnswer, sendLink, setAsked, setLineAnswer, shareNow, shortLink, type LineAnswer, type LineWhat } from '../songs/shareNow';
import { ShareIcon } from '../shell/PhoneShell';
import '../songs/songs.css';
import { lang, t } from '../i18n';
import { someoneOf } from '../someone/someone';
import { appErrorText } from '../songs/pageError';

/** Changes whose line was counted as shown ('share-ask'), once each per page load. */
const counted = new Set<string>();

/** What the line shows: nothing, the ask, the result of the tap, or "sharing is off" after Stop sharing. */
export type LineView = 'none' | 'ask' | 'done' | 'stopped';
export function lineView(changeId: string, answer: LineAnswer | null, info: { share: Pick<OwnShare, 'shared' | 'takenDown'> | null; blocked?: boolean } | null, heard = true, asked: string | null = null): LineView {
  if (!info || info.blocked || info.share?.takenDown) return 'none';
  if (!answer) return heard && (asked === null || asked === changeId) ? 'ask' : 'none';
  if (answer.answer === 'not-now' || answer.at !== changeId) return 'none';
  return info.share?.shared ? 'done' : 'stopped';
}

/** The kept change was played once more: a play started after it was kept, or it went on sounding for a while. */
export function useHeardAgain(changeId: string, playing: boolean): boolean {
  const [heard, setHeard] = useState<string | null>(null);
  const was = useRef({ changeId, playing });
  useEffect(() => {
    const before = was.current;
    was.current = { changeId, playing };
    if (!playing) return;
    if (before.changeId === changeId && !before.playing) { setHeard(changeId); return; }
    const timer = setTimeout(() => setHeard(changeId), HEARD_AGAIN_MS);
    return () => clearTimeout(timer);
  }, [changeId, playing]);
  return heard === changeId;
}

export function ShareLine(props: { projectId: string; changeId: string; name: string; phone: boolean; playing: boolean; onGrew?(): void }) {
  const { projectId, changeId } = props;
  const heard = useHeardAgain(changeId, props.playing);
  const [asked, setAskedHere] = useState<string | null>(() => askedAt(projectId));
  const [what, setWhat] = useState<LineWhat>('link');
  const [info, setInfo] = useState<{ projectId: string; share: OwnShare | null; nickname: string | null; blocked?: boolean } | null>(null);
  const [answer, setAnswer] = useState<LineAnswer | null>(() => lineAnswer(projectId));
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [naming, setNaming] = useState(false);
  const load = () => getShare(projectId).then((r) => setInfo({ projectId, ...r })).catch(() => { /* offline: no line */ });
  useEffect(() => {
    setAnswer(lineAnswer(projectId)); setAskedHere(askedAt(projectId)); setError(''); setCopied(false);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, changeId]);

  const view = lineView(changeId, answer, info?.projectId === projectId ? info : null, heard, asked);
  useEffect(() => { if (view === 'ask') setAsked(projectId, changeId); }, [view, projectId, changeId]);
  useEffect(() => {
    if (view !== 'ask' || counted.has(changeId)) return;
    counted.add(changeId);
    track('share-ask');
  }, [view, changeId]);
  // the server's answer is on its way and nothing says the line will stay away: its room, with nothing in it to see
  const waiting = !info && !answer && heard && (asked === null || asked === changeId);
  const shown = `${view}${waiting ? '-waiting' : ''}${copied ? '-copied' : ''}${error ? '-error' : ''}`;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { props.onGrew?.(); }, [shown]);
  if (waiting) {
    return (
      <div className="share-ask waiting" aria-hidden="true">
        <span className="share-ask-text">{t('chat.shareLine.hint')}</span>
        <div className="share-ask-ways"><button type="button" className="btn" disabled tabIndex={-1}><ShareIcon />{t('chat.shareLine.copy')}</button></div>
      </div>
    );
  }
  if (view === 'none' || !info) return null;

  const answerWith = (a: LineAnswer['answer']) => { const x = { answer: a, at: changeId }; setLineAnswer(projectId, x); setAnswer(x); };
  const act = async (fn: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await fn(); } catch (e) { setError(appErrorText(e)); await load(); } finally { setBusy(false); }
  };
  const textOf = (w: LineWhat, id: string) => (w === 'embed'
    ? embedSnippet(window.location.origin, id, props.name, { lang: lang() === 'ar' ? 'ar' : 'en' })
    : discordText(props.name, songUrl(id)));
  const share = (w: LineWhat) => act(async () => {
    const r = await shareNow(projectId);
    setInfo({ projectId, ...r });
    setWhat(w);
    answerWith('shared');
    const how = w === 'link' ? await sendLink(songUrl(r.share.id), props.phone) : await copyText(textOf(w, r.share.id));
    setCopied(how === 'copied');
    countShare('line', how);
    if (w !== 'link') track('share-line-tap', { kind: w });
  });
  const again = (id: string) => act(async () => {
    track('share-line-tap', { kind: 'copy' });
    // "Copy link" copies, on a phone too (its share sheet was the first tap)
    setCopied((await (what === 'link' ? sendLink(songUrl(id), false) : copyText(textOf(what, id)))) === 'copied');
  });
  const stop = () => act(async () => {
    track('share-line-tap', { kind: 'stop' });
    const r = await stopSharing(projectId);
    setInfo({ ...info, share: r.share });
  });
  const problem = error && <p className="share-done-note err-text" role="alert">{error}</p>;

  // made from "A track for someone" in this browser (someone/someone.ts): "Send it to them"
  const forSomeone = someoneOf(projectId) !== null;
  if (view === 'ask') {
    return (
      <div className="share-ask" role="group" aria-label={t('chat.shareLine.label')}>
        {/* a track whose maker turned changes off (in the Share box) is only played; one made for someone: words for them */}
        <span className="share-ask-text">{t(info.share && !info.share.remix ? (forSomeone ? 'someone.share.hintPlay' : 'chat.shareLine.hintPlay') : (forSomeone ? 'someone.share.hint' : 'chat.shareLine.hint'))}</span>
        <button type="button" className="share-ask-close" aria-label={t('chat.shareLine.notNow')} title={t('chat.shareLine.notNow')}
          onClick={() => { track('share-line-tap', { kind: 'not-now' }); answerWith('not-now'); }}>
          <svg className="ic ic-3" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /></svg>
        </button>
        <div className="share-ask-ways">
          <button type="button" className="btn" disabled={busy} onClick={() => void share('link')}><ShareIcon />{t(forSomeone ? 'someone.share.button' : props.phone ? 'chat.shareLine.send' : 'chat.shareLine.copy')}</button>
          {/* one made for someone goes to that person, not to a server or a site */}
          {!forSomeone && <button type="button" className="btn" disabled={busy} onClick={() => void share('discord')}>{t('chat.shareLine.discord')}</button>}
          {!forSomeone && <button type="button" className="btn" disabled={busy} onClick={() => void share('embed')}>{t('chat.shareLine.embed')}</button>}
        </div>
        {problem}
      </div>
    );
  }
  if (view === 'stopped' || !info.share) {
    return <div className="share-done" role="status"><p className="share-done-note">{t('chat.shareLine.stopped')}</p>{problem}</div>;
  }
  const url = songUrl(info.share.id);
  return (
    <div className="share-done" role="status" aria-label={t('chat.shareLine.label')}>
      <div className="share-done-row">
        {copied
          ? <span className="pill ok"><svg className="ic" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4.5 10.5l3.5 3.5 7.5-8" /></svg>{t(what === 'embed' ? 'chat.share.embedCopied' : what === 'discord' ? 'chat.shareLine.discordCopied' : 'chat.shareLine.copied')}</span>
          : <span className="pill dim">{t('chat.shareLine.ready')}</span>}
        <span className="share-done-link" dir="ltr">{shortLink(url)}</span>
        {!copied && <button type="button" className="link-button share-done-copy" disabled={busy} onClick={() => void again(info.share!.id)}>{t('chat.shareLine.copy')}</button>}
      </div>
      {what === 'discord' && <p className="share-done-note">{t('chat.shareLine.discordNote')}</p>}
      <p className="share-done-note">
        {info.nickname && <>{t('chat.share.shownAs', { nickname: info.nickname })} </>}
        <button type="button" className="link-button" onClick={() => { track('share-line-tap', { kind: 'change-name' }); setNaming(true); }}>{t(info.nickname ? 'chat.shareLine.changeName' : 'chat.share.addName')}</button>
      </p>
      {/* the tap made the track public: the line says so, with the way back one tap away */}
      <p className="share-done-note">
        {t('chat.share.live')} <button type="button" className="link-button" disabled={busy} onClick={() => void stop()}>{t('chat.share.stop')}</button>
      </p>
      {problem}
      {naming && <ShareDialog projectId={projectId} projectName={props.name} dirty={false} editName onClose={() => { setNaming(false); void load(); }} />}
    </div>
  );
}
