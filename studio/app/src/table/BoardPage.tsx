// The table opened by a link on another device (/s/<id>?board=1): the shared track's scenes in the room (Room.tsx), with
// nothing else on the screen. Works signed out, as the
// track's page does (the server decides what a share link may show: songs/api.ts). This device plays by itself.
import { useEffect, useMemo, useRef, useState } from 'react';
import { findScenes } from '@shawarma/shared';
import { Mark } from '../brand/Mark';
import { ServerError } from '../api';
import { getRuntime, setSoundPacks } from '../runtime/client';
import { countPlay, getSharedSong, precheckShared, reportSong, type SharedSong } from '../songs/api';
import { href, t } from '../i18n';
import { sceneIsFrom, tableChecks } from './checks';
import { codeView } from './doc';
import { Room } from './Room';
import { Sheet } from './Sheet';
import { offAll, useTable } from './store';
import { serverErrorText } from '../songs/pageError';
import { remixHref } from '../songs/SongPage';

type Load = { kind: 'loading' } | { kind: 'ok'; song: SharedSong } | { kind: 'missing' } | { kind: 'error'; message: string };

export function BoardPage({ id }: { id: string }) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  // "Report this track", as on the track's own page (songs/SongPage.tsx): the same route and the same rules
  const [reporting, setReporting] = useState<'closed' | 'open' | 'sent'>('closed');
  const [reason, setReason] = useState('');
  const [reportError, setReportError] = useState('');
  const counted = useRef(false);
  const b = useTable();

  useEffect(() => {
    getSharedSong(id).then((song) => {
      // a shared track with no scenes has no board: its own page
      if (!findScenes(song.code).length) { window.location.replace(href(`/s/${id}`)); return; }
      document.title = t('studio.board.pageTitle', { name: song.name });
      setSoundPacks('hosted', song.packsUrl ?? null);
      setLoad({ kind: 'ok', song });
    }).catch((e: unknown) => {
      if (e instanceof ServerError && e.status === 404) setLoad({ kind: 'missing' });
      else setLoad({ kind: 'error', message: serverErrorText(e) });
    });
  }, [id]);

  useEffect(() => {
    if (load.kind !== 'ok') return;
    const rt = getRuntime();
    rt.setPrecheck(tableChecks(precheckShared(id)));
    void rt.forSong(`shared:${id}`);   // a shared track runs in a runtime document of its own (as on its page)
    return () => { offAll(); };
  }, [load.kind, id]);

  // the first scene played counts as one play of the shared track (as its page's Play does)
  useEffect(() => {
    if (load.kind !== 'ok' || b.scene === null || counted.current) return;
    counted.current = true;
    void countPlay(id);
  }, [load.kind, b.scene, id]);

  const sendReport = async () => {
    setReportError('');
    try { await reportSong(id, reason); setReporting('sent'); } catch (e) { setReportError(serverErrorText(e)); }
  };
  const view = useMemo(() => {
    if (load.kind !== 'ok') return null;
    const v = codeView(`shared:${id}`, load.song.name, load.song.code);
    for (const x of v.scenes) sceneIsFrom(x.code, load.song.code);
    return v;
  }, [load, id]);
  const home = <a className="tb-home" href={href('/')} aria-label={t('chat.trackPage.home')}><Mark size={30} /></a>;
  const gone = (title: string, why: string) => <div className="tb-alone"><div className="tb-gone">{home}<h1>{title}</h1><p>{why}</p></div></div>;
  if (load.kind === 'loading') return <div className="tb-alone"><div className="tb-gone" role="status"><p>{t('common.loading')}</p></div></div>;
  if (load.kind === 'missing') return gone(t('chat.trackPage.gone'), t('chat.trackPage.goneWhy'));
  if (load.kind === 'error' || !view) return gone(t('chat.trackPage.loadFailed'), load.kind === 'error' ? load.message : '');
  return (
    <main className="tb-alone">
      <Room view={view} title={<div className="tb-owner">{home}<h1 className="tb-title">{load.song.name}</h1></div>}
        {...(load.song.remix ? { tools: <a className="tb-tool" href={remixHref(id)}>{t('table.nights.keep')}</a> } : {})}
        more={<p className="tb-report">{reporting === 'sent' ? <span role="status">{t('chat.trackPage.thanks')}</span>
          : <button type="button" className="tb-quiet" onClick={() => setReporting('open')}>{t('chat.trackPage.report')}</button>}</p>}
        over={reporting === 'open' ? (
          <Sheet title={t('chat.trackPage.report')} onClose={() => setReporting('closed')}>
            <label className="tb-field">{t('chat.trackPage.reportWhy')}<textarea value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></label>
            {reportError && <p className="tb-err" role="alert">{reportError}</p>}
            <div className="tb-row"><button type="button" className="tb-go" onClick={() => void sendReport()}>{t('chat.trackPage.sendReport')}</button></div>
          </Sheet>) : undefined} />
    </main>
  );
}
