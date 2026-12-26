// The daily track's public page, /daily (today) and /daily/<date>: player first as a shared track's page
// (songs/SongPage.tsx: the big Play, the parts picture with the line that moves), the honest label "Made by
// Shawarma's machine", the request sentence that made it, ONE main button "Make your own from this" (the home page's
// box with that request in it; signed in, the question screen with it), three one-tap change ideas that go to the
// same place with the idea added, "Yesterday and before" (the last 14), the code behind "See how it is made", and
// Report. The server sends the same words first (server/src/daily/routes.ts dailyPageBody), so a crawler reads them;
// every track here passed the machine's sound checks before it was public. Works signed out.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Lang } from '@shawarma/shared';
import { SiteBrand } from '../songs/SiteBrand';
import { LangSwitch } from '../i18n/LangSwitch';
import { useMachinePages } from '../landing/machinePages';
import { ServerError } from '../api';
import { getRuntime, setSoundPacks } from '../runtime/client';
import { Parts, PlayingOrb } from '../songs/SongPage';
import { TrackOrb } from '../songs/TrackOrb';
import { trackPicture } from '../songs/parts';
import '../songs/songs.css';
import './daily.css';
import { ThemeToggle } from '../landing/DocPage';
import { track } from '../seo/track';
import { href, lang as pageLang, t } from '../i18n';
import { rich } from '../i18n/rich';
import { TrackMailBox } from '../trackMail/TrackMailBox';
import { askHref, countDailyPlay, countMakeOwn, getDaily, precheckDaily, reportDaily, withIdea, type DailyView } from './api';
import { playErrorText, serverErrorText } from '../songs/pageError';

type Load = { kind: 'loading' } | { kind: 'ok'; view: DailyView } | { kind: 'missing' } | { kind: 'error'; message: string };
export const DAILY_IDEAS = ['faster', 'flute', 'night'] as const;

const PlayIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5l11 7-11 7z" fill="currentColor" /></svg>;
const StopIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor" /></svg>;
const ChevronIcon = () => <svg className="ic ic-3" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>;

/** "10 November 2026" / «10 نوفمبر 2026» (Western digits), the page's day in UTC. */
export const dailyLongDate = (day: string, l: Lang) => new Date(`${day}T00:00:00Z`).toLocaleDateString(l === 'ar' ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
/** Words in quotes as each language writes them: “…” / «…». */
export const quoted = (s: string, l: Lang) => (l === 'ar' ? `«${s}»` : `“${s}”`);
/** "9 Nov" / «9 نوفمبر», for the earlier tracks. */
export const dailyShortDate = (day: string, l: Lang) => new Date(`${day}T00:00:00Z`).toLocaleDateString(l === 'ar' ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export function DailyPage({ date }: { date: string | null }) {
  const machines = useMachinePages();
  const l = pageLang();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  // which track plays: today's, or one of the earlier ones (its id)
  const [playing, setPlaying] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [status, setStatus] = useState('');
  const [reporting, setReporting] = useState<'closed' | 'open' | 'sent'>('closed');
  const [reason, setReason] = useState('');
  const counted = useRef(new Set<string>());
  const want = useRef<string | null>(null);

  useEffect(() => {
    let off = false;
    getDaily(date).then((view) => {
      if (off) return;
      document.title = t('chat.daily.title', { name: view.track.title[l] });
      setSoundPacks('hosted', view.packsUrl ?? null);
      setLoad({ kind: 'ok', view });
      track('daily-open', { day: view.track.day, today: date ? 'no' : 'yes' });
    }).catch((e: unknown) => {
      if (off) return;
      if (e instanceof ServerError && e.status === 404) { document.title = t('chat.daily.notFoundTitle'); setLoad({ kind: 'missing' }); }
      else setLoad({ kind: 'error', message: serverErrorText(e) });
    });
    return () => { off = true; };
  }, [date]);   // eslint-disable-line react-hooks/exhaustive-deps

  const view = load.kind === 'ok' ? load.view : null;
  const codes = useMemo(() => {
    const m = new Map<string, string>();
    if (view) { m.set(view.track.code, view.track.id); for (const e of view.earlier) if (!m.has(e.code)) m.set(e.code, e.id); }
    return m;
  }, [view]);
  useEffect(() => {
    if (!view) return;
    const rt = getRuntime();
    void rt.forSong(`daily:${view.track.id}`);
    rt.setPrecheck(precheckDaily((code) => codes.get(code) ?? null));
    const offs = [
      rt.on('started', () => setPlaying(want.current)),
      rt.on('stopped', () => setPlaying(null)),
      rt.on('error', () => setStatus(t('chat.trackPage.err.play'))),
    ];
    return () => { offs.forEach((o) => o()); void rt.request({ type: 'stop' }).catch(() => undefined); };
  }, [view, codes]);
  const picture = useMemo(() => trackPicture(view?.track.code ?? ''), [view]);

  const shell = (body: React.ReactNode) => (
    <div className="song-page daily-page">
      <header className="song-top">
        <SiteBrand />
        <span className="song-top-tools"><LangSwitch className="song-lang" /><ThemeToggle /><a className="song-make" href={href('/')}>{t('chat.trackPage.makeYourOwn')}</a></span>
      </header>
      <main className="song-main">{body}</main>
      <footer className="song-foot">
        <span>{rich('chat.trackPage.madeWith', { a: (c) => <a href={href('/')}>{c}</a> })}</span>
        <a href={href('/learn')}>{t('chat.trackPage.learn')}</a>
        <a href={href('/privacy')}>{t('chat.trackPage.privacy')}</a>
        <a href={href('/terms')}>{t('chat.trackPage.terms')}</a>
      </footer>
    </div>
  );

  if (load.kind === 'loading') return <div className="song-page daily-page"><div className="loading">{t('common.loading')}</div></div>;
  if (load.kind === 'missing') {
    return shell(
      <div className="song-missing">
        <h1>{t('chat.daily.missing')}</h1>
        <p className="song-about">{t('chat.daily.missingWhy')}</p>
        {/* today's track only when there is one (else this page would link to itself, a 404 too) */}
        <p>{machines.daily ? <a className="btn btn-primary" href={href('/daily')}>{t('chat.daily.today')}</a> : <a className="btn btn-primary" href={href('/')}>{t('chat.library.home')}</a>}</p>
      </div>,
    );
  }
  if (load.kind === 'error' || !view) return shell(<div className="song-missing"><h1>{t('chat.trackPage.loadFailed')}</h1><p className="song-about">{load.kind === 'error' ? load.message : ''}</p></div>);

  const today = view.track;
  const request = today.request[l];
  const play = async (id: string, code: string) => {
    if (playing === id) { await getRuntime().request({ type: 'stop' }).catch(() => undefined); return; }
    setStarting(true); setStatus('');
    want.current = id;
    try {
      await getRuntime().request({ type: 'play', code });
      setPlaying(id);
      // a play a person asked for: counted once per track on this page (the server: once a day per visitor)
      if (!counted.current.has(id)) { counted.current.add(id); track('daily-play', { day: id === today.id ? today.day : 'earlier' }); void countDailyPlay(id); }
    } catch (e) {
      setStatus(playErrorText(e));
    } finally { setStarting(false); }
  };
  const makeOwn = () => { track('daily-make-own', { day: today.day }); void countMakeOwn(today.id); };
  const idea = (which: string) => { track('daily-idea', { idea: which }); void countMakeOwn(today.id); };
  const sendReport = async () => {
    try { await reportDaily(today.id, reason); setReporting('sent'); } catch (e) { setStatus(serverErrorText(e)); }
  };
  const plays = today.plays > 0 ? t('chat.daily.plays', { count: today.plays }) : '';

  return shell(
    <>
      <p className="daily-kicker">{t('chat.daily.kicker', { date: dailyLongDate(today.day, l) })}</p>
      <div className="song-head big">
        <PlayingOrb picture={picture} playing={playing === today.id}><button className="song-play" onClick={() => void play(today.id, today.code)} disabled={starting} aria-label={playing === today.id ? t('chat.trackPage.stop') : t('chat.trackPage.play')}>
          {playing === today.id ? <StopIcon /> : <PlayIcon />}
        </button></PlayingOrb>
        <div className="song-title">
          <h1>{today.title[l]}</h1>
          <p data-testid="daily-label">{t('chat.daily.machine')}{plays}</p>
        </div>
      </div>
      {picture.lanes.length > 0 && <Parts picture={picture} playing={playing === today.id} />}

      <p className="daily-label">{t('chat.daily.request')}</p>
      <p className="daily-request">{request}</p>

      <div className="song-actions stack daily-main">
        <a className="btn btn-primary" href={askHref(href('/'), request, today.arabic)} onClick={makeOwn}>{t('chat.daily.makeOwn')}</a>
      </div>
      <p className="song-try">{t('chat.daily.makeOwnNote')}</p>

      <p className="daily-label daily-ideas-label">{t('chat.daily.ideas')}</p>
      <div className="daily-ideas">
        {DAILY_IDEAS.map((k) => {
          const words = t(`chat.daily.idea.${k}`);
          return <a key={k} className="btn btn-outline song-chip" href={askHref(href('/'), withIdea(request, words, l), today.arabic)} onClick={() => idea(k)}>{words}</a>;
        })}
      </div>

      {view.earlier.length > 0 && (
        <section className="daily-earlier" aria-labelledby="daily-earlier">
          <h2 id="daily-earlier">{t('chat.daily.earlier')}</h2>
          <ul>
            {view.earlier.map((e) => (
              <li key={e.id} className="daily-row">
                <TrackOrb picture={trackPicture(e.code)}><button type="button" className="daily-row-play" onClick={() => void play(e.id, e.code)} disabled={starting}
                  aria-label={playing === e.id ? t('chat.trackPage.stop') : t('chat.daily.playOne', { name: e.title[l] })}>
                  {playing === e.id ? <StopIcon /> : <PlayIcon />}
                </button></TrackOrb>
                <a className="daily-row-words" href={href(`/daily/${e.day}`)}>
                  <strong>{e.title[l]}</strong>
                  <span>{quoted(e.request[l], l)}</span>
                </a>
                <time dateTime={e.day}>{dailyShortDate(e.day, l)}</time>
              </li>
            ))}
          </ul>
        </section>
      )}

      <TrackMailBox page="daily" />

      <details className="song-how" onToggle={(e) => { if (e.currentTarget.open) track('how-made'); }}>
        <summary>{t('chat.trackPage.how')}<ChevronIcon /></summary>
        <pre className="song-code" aria-label={t('chat.trackPage.code')}>{today.code}</pre>
      </details>
      {status && <p className="song-status" role="status">{status}</p>}
      {reporting === 'closed' && <p className="song-status"><button className="link-button" onClick={() => setReporting('open')}>{t('chat.trackPage.report')}</button></p>}
      {reporting === 'open' && (
        <div className="song-report">
          <label htmlFor="daily-report-reason">{t('chat.trackPage.reportWhy')}</label>
          <textarea id="daily-report-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          <div className="song-actions">
            <button className="btn btn-primary" onClick={() => void sendReport()}>{t('chat.trackPage.sendReport')}</button>
            <button className="btn btn-ghost" onClick={() => setReporting('closed')}>{t('chat.trackPage.cancel')}</button>
          </div>
        </div>
      )}
      {reporting === 'sent' && <p className="song-status" role="status">{t('chat.trackPage.thanks')}</p>}
    </>,
  );
}
