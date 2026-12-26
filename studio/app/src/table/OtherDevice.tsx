// "Open on another device": the board on a second screen (a tablet on the game table) by a link. The link is the
// track's own share link (songs/api.ts: the same rules as Share: the saved track, anyone with the link, stopped in
// Share) with ?board=1, which opens the board alone (BoardPage.tsx). Each device plays by itself: nothing is kept in
// step between them, and the panel says so.
import { useEffect, useRef, useState } from 'react';
import { getShare } from '../songs/api';
import { shareNow } from '../songs/shareNow';
import { serverErrorText } from '../songs/pageError';
import { href, t } from '../i18n';
import { track } from '../seo/track';

/** The address that opens a shared track's board (in the page's language). */
export const boardUrl = (shareId: string, origin = window.location.origin) => `${origin}${href(`/s/${shareId}`)}?board=1`;
/** A share page's address asks for the board. */
export const boardAsked = (search: string) => new URLSearchParams(search).has('board');

/** Why the link could not be made, in plain words (songs/pageError.ts): never the server's bare text. */
export const linkFailedText = (e: unknown) => t('studio.board.otherFailed', { error: serverErrorText(e) });

type State = { kind: 'checking' } | { kind: 'ask' } | { kind: 'making' } | { kind: 'ready'; url: string } | { kind: 'failed'; message: string };

export function OtherDevice({ projectId }: { projectId: string }) {
  const [st, setSt] = useState<State>({ kind: 'checking' });
  const [copied, setCopied] = useState(false);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    setSt({ kind: 'checking' });
    // shared already, and the link plays what is saved now: the link is ready with no more taps
    getShare(projectId).then(({ share }) => {
      if (here.current) setSt(share?.shared && !share.takenDown && share.upToDate ? { kind: 'ready', url: boardUrl(share.id) } : { kind: 'ask' });
    }).catch(() => { if (here.current) setSt({ kind: 'ask' }); });
    return () => { here.current = false; };
  }, [projectId]);

  const make = async () => {
    setSt({ kind: 'making' });
    try {
      const { share } = await getShare(projectId);
      // a first share as any other: an account with no public name gets its made-up one with it, so the track's "Share
      // this track" later shows the name and "Change the name", not "Add a name"
      const fresh = share?.shared && !share.takenDown && share.upToDate ? share : (await shareNow(projectId, Boolean(share?.shared && !share.upToDate))).share;
      track('board-other-device');
      if (here.current) setSt({ kind: 'ready', url: boardUrl(fresh.id) });
    } catch (e) {
      if (here.current) setSt({ kind: 'failed', message: linkFailedText(e) });
    }
  };
  const copy = async (url: string) => {
    try { await navigator.clipboard.writeText(url); setCopied(true); } catch { setCopied(false); }
  };

  return (
    <section className="tb-link" aria-label={t('studio.board.other')}>
      <p>{t('studio.board.otherWhy')}</p>
      <p>{t('studio.board.otherSync')}</p>
      {st.kind === 'ready' && (
        <>
          <p className="tb-address" dir="ltr">{st.url}</p>
          <div className="tb-row">
            <button type="button" className="tb-go" onClick={() => void copy(st.url)}>{copied ? t('studio.board.otherCopied') : t('studio.board.otherCopy')}</button>
          </div>
        </>
      )}
      {(st.kind === 'ask' || st.kind === 'making' || st.kind === 'failed') && (
        <div className="tb-row">
          <button type="button" className="tb-go" disabled={st.kind === 'making'} aria-busy={st.kind === 'making'} onClick={() => void make()}>{t('studio.board.otherMake')}</button>
        </div>
      )}
      {st.kind === 'failed' && <p role="alert" className="tb-err">{st.message}</p>}
    </section>
  );
}
