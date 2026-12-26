// The public page of a shared track (/s/<id>), player first: a big Play with the title and the maker, the track's
// parts as blocks with a line that moves while it plays, "Make your own" as the main button, and "Change it and send
// it back": a box ON the page where a friend types one change (or taps a suggestion) and gets their own version with
// no sign-in, once per visitor per track (the server decides: server/src/demo/shareChange.ts). The maker's track is
// never changed. After the change the friend hears their version, which has its own page (/s/<id>/v/<version id>,
// this component too), sees "Sent to the maker" and can keep it by signing up. The code sits lower down, closed,
// behind "See how it is made". Works signed out.
//
// "Pass the track", beside the typed change: while the change is on offer the page shows TAP controls in the place
// of the parts picture (TapControls.tsx: Mute and a sound to swap for each part, and the tempo). They cost no AI;
// the friend hears each tap at once, and "Send it back" stores the tapped track as their ONE version of this track
// (the same one a typed change would be: whichever is sent first). Then the page is "Sent back to <maker>": their
// version playing, its link, "Make your own".
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { applyTaps, hasScenes, noTaps, someoneFor, someoneLine, tapControls, tapsChange, type Taps } from '@shawarma/shared';
import { boardUrl } from '../table/OtherDevice';
import { SiteBrand } from './SiteBrand';
import { TrackOrb } from './TrackOrb';
import { ServerError } from '../api';
import { getRuntime, setSoundPacks } from '../runtime/client';
import { playErrorText, serverErrorText } from './pageError';
import {
  CHANGE_CHIPS, CHANGE_MAX, countPlay, getChangeState, getSharedSong, getVersion, precheckSharedOr, precheckTapped, reportSong, reportVersion, sendChange, sendTaps, versionUrl,
  type ChangeChip, type ChangeState, type SharedSong, type SharedVersion,
} from './api';
import { lineAt, trackPicture, type TrackPicture } from './parts';
import { TapControls } from './TapControls';
import { tapWords } from './tapWords';
import { SectionName } from '../player/SectionName';
import './songs.css';
import { ThemeToggle } from '../landing/DocPage';
import { FREE_CHANGES } from '../landing/tryBox';
import { track } from '../seo/track';
import { href, lang, t } from '../i18n';
import { SOMEONE_OPEN } from '../someone/someone';
import { rich } from '../i18n/rich';

export const SONG_PATH = /^\/s\/([a-km-np-z2-9]{6,12})(?:\/v\/([a-z0-9]{12}))?\/?$/;
/** The id in a song page's path (the track's own page, or a friend's version of it), or null. */
export const songIdOf = (pathname: string) => SONG_PATH.exec(pathname)?.[1] ?? null;
/** The friend's version a path names (/s/<id>/v/<version id>), or null. */
export const versionIdOf = (pathname: string) => SONG_PATH.exec(pathname)?.[2] ?? null;
/** Where Remix goes: the editor's /open, which copies the song (signed out, Root sends it through sign-in and back). */
export const remixHref = (id: string) => href(`/open?share=${encodeURIComponent(id)}`);
/** "For games": the same way in, and Downloads opens on the game files; the maker's own track opens itself, not a copy. */
export const gameHref = (id: string, own: string | null) => href(own ? `/open?song=${encodeURIComponent(own)}&for=game` : `/open?share=${encodeURIComponent(id)}&for=game`);
/** "Keep my version": the same way in, with the friend's version instead of the maker's track. */
export const keepVersionHref = (id: string, version: string) => href(`/open?share=${encodeURIComponent(id)}&v=${encodeURIComponent(version)}`);

/**
 * WebKit (every iPhone browser): the first tap on Play has to land in the song runtime, a cross-origin frame, for
 * its sound to start (runtime/client.ts primeOver); until then the frame lies see-through over Play and takes that
 * tap. Without it the first tap only brought up "Tap to turn on sound". Stable, for a ref.
 */
const primePlay = (el: HTMLButtonElement | null) => getRuntime().primeOver(el, 'player');
type Load = { kind: 'loading' } | { kind: 'ok'; song: SharedSong } | { kind: 'missing' } | { kind: 'error'; message: string };
/** The change box: closed (the button), open, the change being made, a change that did not work (it may be asked once more), or no change to have. */
type Box = 'closed' | 'open' | 'making' | 'failed' | 'none';

const PlayIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5l11 7-11 7z" fill="currentColor" /></svg>;
const StopIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor" /></svg>;
const SendIcon = () => <svg className="ic ic-4-5" viewBox="0 0 18 18" aria-hidden="true"><path d="M9 14.5v-11M4.5 8L9 3.5 13.5 8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
const TickIcon = () => <svg className="ic" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6.5l2.3 2.3 4.7-5.3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>;
const ChevronIcon = () => <svg className="ic ic-3" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>;

const pct = (n: number, total: number) => `${(n / total) * 100}%`;

/**
 * The track's parts as blocks (the player's lane shapes), and the line that moves across them while it plays. The
 * line follows the runtime's own clock, in a component of its own so only it redraws on every beat.
 */
/** How far through the track the sound is (0 to 1); null while it does not play. */
export function usePlace(picture: TrackPicture, playing: boolean): number | null {
  const [cycles, setCycles] = useState(0);
  useEffect(() => getRuntime().on('activeHaps', (m) => { if (m.time > 0) setCycles(m.time); }), []);
  useEffect(() => { if (!playing) setCycles(0); }, [playing]);
  return playing ? lineAt(cycles, picture.total) : null;
}

/** The track's orb, its hand moving with the sound. */
export function PlayingOrb({ picture, playing, children }: { picture: TrackPicture; playing: boolean; children: ReactNode }) {
  return <TrackOrb picture={picture} now={usePlace(picture, playing)}>{children}</TrackOrb>;
}

export function Parts({ picture, playing }: { picture: TrackPicture; playing: boolean }) {
  const at = usePlace(picture, playing);
  const now = at === null ? null : at * picture.total;
  return (
    <section className="song-parts" aria-label={t('chat.trackPage.parts')}>
      <div className="player-arrange">
        {picture.sections.length > 0 && (
          <div className="player-row player-ruler">
            <span className="player-row-head player-ruler-label">{t('studio.status.sections')}</span>
            <div className="player-track">
              {picture.sections.map((s, i) => (
                <span key={i} className="player-section" style={{ left: pct(s.start, picture.total), width: pct(s.cycles, picture.total) }}
                  title={s.label} aria-current={now !== null && now >= s.start && now < s.start + s.cycles ? 'true' : undefined}><SectionName name={s.label} /></span>
              ))}
            </div>
          </div>
        )}
        <div className="player-lanes">
          {picture.lanes.map((lane, i) => (
            <div key={i} className={`player-row player-lane${lane.mark ? ` is-${lane.mark}` : ''}`} style={{ ['--lane' as string]: `var(--track-${(i % 6) + 1})` }}>
              <div className="player-row-head"><span className="player-lane-name">{lane.name}</span>
                {/* by the name, not over the lane: on a phone it hid the blocks it speaks of */}
                {lane.mark && <span className="player-badge">{lane.mark === 'new' ? t('studio.player.new') : lane.mark === 'off' ? t('chat.pass.offBadge') : t('studio.player.changed')}</span>}
              </div>
              <div className="player-track">
                {picture.sections.length > 0
                  ? picture.sections.map((s, k) => lane.plays[k] && <span key={k} className="player-block" style={{ left: pct(s.start, picture.total), width: pct(s.cycles, picture.total) }} />)
                  : <span className="player-block player-block-whole" />}
              </div>
            </div>
          ))}
        </div>
        {at !== null && <div className="player-playhead" style={{ ['--at' as string]: at }} aria-hidden="true" />}
      </div>
    </section>
  );
}

export function SongPage({ id, version: versionId = null }: { id: string; version?: string | null }) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  // the friend's version on the page: the one this address names, or the one made here a moment ago
  const [version, setVersion] = useState<SharedVersion | null>(null);
  const [change, setChange] = useState<ChangeState | null>(null);
  /** The maker is looking at their own page: their track behind it. */
  const [ownProject, setOwnProject] = useState<string | null>(null);
  /** What this visitor may do is known (or cannot be): until then neither the parts picture nor the tap controls are drawn, so the page does not jump. */
  const [asked, setAsked] = useState(false);
  /** This visitor's version made on an earlier visit (the track's own page links to it). */
  const [earlier, setEarlier] = useState<SharedVersion | null>(null);
  const [box, setBox] = useState<Box>('closed');
  const [words, setWords] = useState('');
  const [copied, setCopied] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [starting, setStarting] = useState(false);
  const [status, setStatus] = useState('');
  /** Why the typed change did not go through, said in the box itself (the page's status line is far below it on a phone). */
  const [changeError, setChangeError] = useState('');
  const changeErrorLine = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (changeError) changeErrorLine.current?.scrollIntoView({ block: 'nearest' }); }, [changeError]);
  const [reporting, setReporting] = useState<'closed' | 'open' | 'sent'>('closed');
  const [reason, setReason] = useState('');
  const counted = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  // "Pass the track": the friend's taps so far, the tapped copies this page made (code -> the taps that made it, for
  // the pre-flight check), and "Send it back" on its way
  const [taps, setTaps] = useState<Taps>(noTaps);
  const tappedCodes = useRef(new Map<string, Taps>());
  const [sending, setSending] = useState(false);
  const tapPlay = useRef<number | null>(null);
  const tapped = useRef(false);
  useEffect(() => () => { if (tapPlay.current !== null) window.clearTimeout(tapPlay.current); }, []);

  useEffect(() => {
    let off = false;
    (async () => {
      // a version's page needs both: the version, and the track it is a version of (its name, and what changed)
      const [song, named] = await Promise.all([getSharedSong(id), versionId ? getVersion(id, versionId) : null]);
      if (off) return;
      document.title = named ? t('chat.trackPage.versionTitle', { name: song.name })
        : song.maker ? t('chat.trackPage.titleBy', { name: song.name, maker: song.maker }) : t('chat.trackPage.title', { name: song.name });
      // before the runtime first loads: the self-hosted sound packs, and this song's own pre-flight check
      setSoundPacks('hosted', song.packsUrl ?? null);
      setVersion(named);
      setLoad({ kind: 'ok', song });
      // what this visitor may do here; a server that does not know the question (the release before this one, for
      // a few minutes) leaves the page with no change box
      if (!named) getChangeState(id).then((c) => { if (off) return; setChange(c.state); setOwnProject(c.project ?? null); setEarlier(c.version ?? null); }).catch(() => undefined).finally(() => { if (!off) setAsked(true); });
      else setAsked(true);
    })().catch((e: unknown) => {
      if (off) return;
      if (e instanceof ServerError && e.status === 404) { document.title = t('chat.trackPage.notFoundTitle'); setLoad({ kind: 'missing' }); }
      else setLoad({ kind: 'error', message: serverErrorText(e) });
    });
    return () => { off = true; };
  }, [id, versionId]);

  useEffect(() => {
    if (load.kind !== 'ok') return;
    const rt = getRuntime();
    void rt.forSong(`shared:${id}`);   // a shared track runs in a runtime document of its own
    const offs = [
      rt.on('started', () => setPlaying(true)),
      rt.on('stopped', () => setPlaying(false)),
      rt.on('error', () => setStatus(t('chat.trackPage.err.play'))),
    ];
    return () => { offs.forEach((off) => off()); void rt.request({ type: 'stop' }).catch(() => undefined); };
  }, [load.kind, id]);
  // the pre-flight check knows the track and the version on the page, and nothing else
  // (and the track with this page's own taps: the server makes that code again from the taps, never from the page's)
  useEffect(() => { if (load.kind === 'ok') getRuntime().setPrecheck(precheckTapped(id, version, (c) => tappedCodes.current.get(c) ?? null)); }, [load.kind, id, version]);
  useEffect(() => { if (box === 'open') input.current?.focus(); }, [box]);

  const song = load.kind === 'ok' ? load.song : null;
  // the tap controls are on offer with the change (one version per visitor, by taps or by words)
  const controls = useMemo(() => (song ? tapControls(song.code) : null), [song]);
  const canTap = Boolean(song && controls && !version && change === 'open');
  const tappedCode = useMemo(() => (song && canTap ? applyTaps(song.code, taps) : null) ?? song?.code ?? '', [song, canTap, taps]);
  const tappedChange = useMemo(() => (song && canTap ? tapsChange(song.code, taps) : null), [song, canTap, taps]);
  /** What plays and what is drawn: the friend's version when the page has one, else the maker's track (with the taps so far). */
  const code = version?.code ?? (canTap ? tappedCode : song?.code ?? '');
  // a version made by taps is drawn on the maker's parts, so a part that was turned off still has its row ("Off")
  const picture = useMemo(() => trackPicture(code, version && song ? song.code : undefined, version?.taps), [code, version, song]);
  const versionWords = useMemo(() => (version?.taps && song ? tapWords(song.code, version.taps) : null), [version, song]);

  if (load.kind === 'loading') return <div className="song-page"><div className="loading">{t('common.loading')}</div></div>;

  const shell = (body: React.ReactNode) => (
    <div className="song-page">
      <header className="song-top">
        <SiteBrand />
        <span className="song-top-tools"><ThemeToggle /><a className="song-make" href={href('/')}>{t('chat.trackPage.makeYourOwn')}</a></span>
      </header>
      <main className="song-main">{body}</main>
      <footer className="song-foot">
        {/* the same words the server sends before the app runs (server/src/shares/routes.ts songPageBody) */}
        <span>{rich('chat.trackPage.madeWith', { a: (c) => <a href={href('/')}>{c}</a> })}</span>
        <a href={href('/learn')}>{t('chat.trackPage.learn')}</a>
        <a href={href('/privacy')}>{t('chat.trackPage.privacy')}</a>
        <a href={href('/terms')}>{t('chat.trackPage.terms')}</a>
      </footer>
    </div>
  );

  if (load.kind === 'missing') {
    return shell(
      <div className="song-missing">
        <h1>{t('chat.trackPage.gone')}</h1>
        <p className="song-about">{t('chat.trackPage.goneWhy')}</p>
        <p><a className="btn btn-primary" href={href('/')}>{t('chat.trackPage.makeOne')}</a></p>
      </div>,
    );
  }
  if (load.kind === 'error' || !song) return shell(<div className="song-missing"><h1>{t('chat.trackPage.loadFailed')}</h1><p className="song-about">{load.kind === 'error' ? load.message : ''}</p></div>);

  const play = async (what: string, byTap: boolean) => {
    setStarting(true); setStatus('');
    try {
      await getRuntime().request({ type: 'play', code: what });
      // a play of the maker's track that a person asked for: counted once per page (the server: once a day per
      // visitor). The version that starts by itself after a change, and a version's own page, count nothing.
      if (byTap && !version && !counted.current) { counted.current = true; void countPlay(song.id); }
    } catch (e) {
      setStatus(playErrorText(e));
    } finally { setStarting(false); }
  };
  const toggle = async () => {
    if (playing) { await getRuntime().request({ type: 'stop' }).catch(() => undefined); return; }
    await play(code, true);
  };
  const ask = async (asked: { chip: ChangeChip } | { change: string }) => {
    if (box === 'making') return;
    setBox('making'); setStatus(''); setChangeError('');
    track('friend-change', { how: 'chip' in asked ? asked.chip : 'typed' });
    try {
      const r = await sendChange(song.id, asked);
      if (!r.version) { setBox(r.left ? 'failed' : 'none'); return; }
      track('friend-change-made');
      track('friend-sent-back', { how: 'words' });
      setVersion(r.version); setBox('closed'); setChange('used'); setWords('');
      // the version's own address, so a reload (and the address bar's own Share) stays on it
      window.history.replaceState(null, '', href(`/s/${song.id}/v/${r.version.id}`));
      document.title = t('chat.trackPage.versionTitle', { name: song.name });
      // the friend hears it: it takes the playing track's place (where the browser wants a tap first, Play is there)
      getRuntime().setPrecheck(precheckSharedOr(song.id, r.version));
      await getRuntime().request({ type: 'play', code: r.version.code }).catch(() => undefined);
    } catch (e) {
      // made already in another tab, the track gone, the maker's own page: the server's own sentence
      // a refusal with no code of its own (a guard, too many tries, a fault, offline) spends nothing: the box stays, words and all
      if (!(e instanceof ServerError && e.code) || e.code === 'busy' || e.code === 'invalid') { setBox('open'); setChangeError(serverErrorText(e)); }
      else { setBox('closed'); setChange('spent'); setStatus(serverErrorText(e)); }
    }
  };
  /** A tap: heard at once (the track plays on with it, or starts), and kept for "Send it back". */
  const onTaps = (next: Taps, what: 'mute' | 'sound' | 'tempo') => {
    setTaps(next); setStatus('');
    if (!tapped.current) { tapped.current = true; track('friend-taps', { first: what }); }
    const nextCode = applyTaps(song.code, next) ?? song.code;
    if (nextCode !== song.code) tappedCodes.current.set(nextCode, next);
    if (tappedCodes.current.size > 200) tappedCodes.current.delete(tappedCodes.current.keys().next().value!);
    // where the browser wants a tap on Play first (an iPhone before its first Play), the tap is kept and Play plays it
    if (!playing && getRuntime().soundNeedsTap()) return;
    if (tapPlay.current !== null) window.clearTimeout(tapPlay.current);
    // the tempo slider sends many values while it is dragged: the last one plays
    tapPlay.current = window.setTimeout(() => { tapPlay.current = null; void getRuntime().request({ type: 'play', code: nextCode }).catch((e: unknown) => setStatus(playErrorText(e))); }, what === 'tempo' ? 180 : 0);
  };
  const sendBack = async () => {
    if (sending || !tappedChange?.any) return;
    setSending(true); setStatus('');
    try {
      const r = await sendTaps(song.id, taps);
      track('friend-sent-back', { how: 'taps' });
      setVersion(r.version); setChange('used'); setBox('closed');
      window.history.replaceState(null, '', href(`/s/${song.id}/v/${r.version.id}`));
      document.title = t('chat.trackPage.versionTitle', { name: song.name });
      getRuntime().setPrecheck(precheckSharedOr(song.id, r.version));
      // their version plays on (or starts): the same sound they were hearing
      if (!getRuntime().soundNeedsTap()) await getRuntime().request({ type: 'play', code: r.version.code }).catch(() => undefined);
      document.querySelector('.song-page')?.scrollTo(0, 0);
    } catch (e) {
      setStatus(serverErrorText(e));
    } finally { setSending(false); }
  };
  const submit = (e: React.FormEvent) => { e.preventDefault(); const said = words.trim(); if (said.length >= 3) void ask({ change: said }); };
  const copyLink = async (url: string) => {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    catch { setStatus(t('chat.share.copyRefused')); }
  };
  const sendReport = async () => {
    try { await (version ? reportVersion(song.id, version.id, reason) : reportSong(song.id, reason)); setReporting('sent'); } catch (e) { setStatus(serverErrorText(e)); }
  };

  const under = version
    ? (version.mine
      ? (song.maker ? t('chat.trackPage.yourVersionBy', { maker: song.maker }) : t('chat.trackPage.yourVersion'))
      : (song.maker ? t('chat.trackPage.versionBy', { maker: song.maker }) : t('chat.trackPage.versionOf')))
    : `${song.maker ? t('chat.trackPage.by', { maker: song.maker }) : t('chat.trackPage.madeIn')}${song.plays > 0 ? t('chat.trackPage.plays', { count: song.plays }) : ''}`;
  const link = version ? versionUrl(song.id, version.id) : '';
  const canChange = !version && change === 'open' && box !== 'none';
  // "A track for someone": one line above the title, from the two fixed values only, and its "Make your own" asks
  // "Make one for someone" (the app's card, after sign-in for a visitor)
  const forWhom = song.for ? someoneFor(song.for.occasion, song.for.relation) : null;
  const makeOwn = (label: string, primary: boolean) => {
    const one = Boolean(forWhom) && label === t('chat.trackPage.makeYourOwn');
    return <a className={`btn ${primary ? 'btn-primary' : 'btn-outline'}`} href={href(one ? SOMEONE_OPEN : '/')} onClick={() => track('friend-make-own', one ? { kind: 'someone' } : undefined)}>{one ? t('someone.page.makeOne') : label}</a>;
  };

  const playButton = (
    <button ref={primePlay} className="song-play" onClick={() => void toggle()} disabled={starting} aria-label={playing ? t('chat.trackPage.stop') : t('chat.trackPage.play')}>
      {playing ? <StopIcon /> : <PlayIcon />}
    </button>
  );
  // "Sent back": the friend's own version made by taps, as its page
  if (version?.mine && version.taps && versionWords) {
    return shell(
      <>
        <div className="pt-done" data-sent="">
          <span className="pt-check"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 10.5l3.5 3.5L15 7" /></svg></span>
          <h1>{song.maker ? t('chat.pass.sentTo', { maker: song.maker }) : t('chat.pass.sentBack')}</h1>
          <p>{t('chat.pass.sentWhy')}</p>
        </div>
        <div className="pt-mine">
          <div className="song-head">
            {playButton}
            <div className="song-title">
              <strong>{t('chat.pass.yourVersionOf', { name: song.name })}</strong>
              <span>{[...versionWords.parts, t('chat.pass.bpm', { bpm: versionWords.bpm })].map((w, i) => (i === 0 ? w.charAt(0).toLocaleUpperCase() + w.slice(1) : w)).join(' · ')}</span>
            </div>
          </div>
          {picture.lanes.length > 0 && <Parts picture={picture} playing={playing} />}
        </div>
        <div className="pt-link">
          <span dir="ltr">{link.replace(/^https?:\/\//, '')}</span>
          <button type="button" className="btn btn-outline" onClick={() => void copyLink(link)}>{copied ? t('chat.share.copied') : t('chat.trackPage.copyLink')}</button>
        </div>
        <div className="song-actions stack">{makeOwn(t('chat.trackPage.makeYourOwn'), true)}</div>
        <p className="song-try">{t('chat.pass.free')}</p>
        <p className="song-about">{t('chat.pass.about')}</p>
        <p className="song-try"><a href={keepVersionHref(song.id, version.id)} onClick={() => track('friend-keep')}>{t('chat.trackPage.keepVersion')}</a></p>
        {status && <p className="song-status" role="status">{status}</p>}
      </>,
    );
  }

  return shell(
    <>
      {forWhom && !version && <p className="song-for">{someoneLine(lang(), forWhom)}</p>}
      {canTap && (
        <p className="pt-from">{song.maker ? rich('chat.pass.from', { b: (c) => <b>{c}</b>, maker: song.maker }) : t('chat.pass.fromNoMaker')}</p>
      )}
      <div className="song-head big">
        <PlayingOrb picture={picture} playing={playing}>{playButton}</PlayingOrb>
        <div className="song-title">
          <h1>{song.name}</h1>
          <p>{under}</p>
        </div>
      </div>
      {canTap && controls
        ? <>
            <TapControls controls={controls} taps={taps} disabled={sending || box === 'making'} onTaps={onTaps} />
            <p className="pt-sum" data-taps={tappedChange?.any ? 'some' : 'none'}>
              {t('chat.pass.hear')}{tappedChange?.any ? ` ${t('chat.pass.yourChanges', { list: tapWords(song.code, taps).list.join(t('chat.pass.listJoin')) })}` : ''}
            </p>
          </>
        : (asked || version) && picture.lanes.length > 0 && <Parts picture={picture} playing={playing} />}
      {!canTap && <p className="song-made">{t('chat.trackPage.withAi')}</p>}

      {version?.mine && (
        <div className="sent-card" data-sent="">
          <h2>{t('chat.trackPage.ownLink')}</h2>
          <div className="sent-link">
            <code>{link.replace(/^https?:\/\//, '')}</code>
            <button type="button" className="btn btn-primary" onClick={() => void copyLink(link)}>{copied ? t('chat.share.copied') : t('chat.trackPage.copyLink')}</button>
          </div>
          <p className="sent-ok"><TickIcon /><span>{song.maker ? rich('chat.trackPage.sentTo', { b: (c) => <strong>{c}</strong>, maker: song.maker }) : rich('chat.trackPage.sent', { b: (c) => <strong>{c}</strong> })}</span></p>
          <p>{t('chat.trackPage.usedLine', { changes: FREE_CHANGES })}</p>
        </div>
      )}

      {canChange && box !== 'closed' && (
        <form className="song-change" onSubmit={submit} data-change={box}>
          <h2>{t('chat.trackPage.change')}</h2>
          <p>{box === 'failed' ? t('chat.trackPage.changeFailed') : t('chat.trackPage.changeFree')}</p>
          <div className="composer-box">
            <input ref={input} type="text" value={words} maxLength={CHANGE_MAX} disabled={box === 'making'} enterKeyHint="send" autoComplete="off"
              aria-label={t('chat.trackPage.changeLabel')} placeholder={t('chat.trackPage.changeExample')} onChange={(e) => setWords(e.target.value)} />
            <button type="submit" className={`send-round${words.trim().length >= 3 && box !== 'making' ? ' on' : ''}`} disabled={box === 'making' || words.trim().length < 3} aria-label={t('chat.trackPage.send')}><SendIcon /></button>
          </div>
          <div className="song-chips">
            {CHANGE_CHIPS.map((chip) => (
              <button key={chip} type="button" className="btn btn-outline song-chip" disabled={box === 'making'} onClick={() => void ask({ chip })}>{t(`site.box.chip.${chip}`)}</button>
            ))}
          </div>
          {box === 'making' && <p className="song-making" role="status">{t('chat.trackPage.making')}</p>}
          {box !== 'making' && changeError && <p className="song-making" role="alert" ref={changeErrorLine}>{changeError}</p>}
        </form>
      )}

      <div className="song-actions stack">
        {canTap && (
          <button type="button" className="btn btn-primary" disabled={!tappedChange?.any || sending || box === 'making'} onClick={() => void sendBack()}>{sending ? t('chat.pass.sending') : t('chat.pass.sendBack')}</button>
        )}
        {version?.mine && <a className="btn btn-primary" href={keepVersionHref(song.id, version.id)} onClick={() => track('friend-keep')}>{t('chat.trackPage.keepVersion')}</a>}
        {!canTap && makeOwn(version?.mine ? t('chat.trackPage.newTrack') : t('chat.trackPage.makeYourOwn'), !version?.mine)}
        {canChange && box === 'closed' && (
          <button type="button" className="btn btn-outline" onClick={() => { setBox('open'); track('friend-change-open'); }}>{canTap ? t('chat.pass.typeInstead') : t('chat.trackPage.changeButton')}</button>
        )}
        {version && !version.mine && <a className="btn btn-outline" href={href(`/s/${song.id}`)}>{t('chat.trackPage.firstTrack')}</a>}
        {/* a game-night board's track: its board, the scenes as big buttons, by the same link (board/BoardPage.tsx) */}
        {!version && hasScenes(song.code) && <a className="btn btn-outline song-board" href={boardUrl(song.id)}>{t('studio.board.open')}</a>}
      </div>
      {canTap && <p className="song-try">{song.maker ? t('chat.pass.noSignIn', { maker: song.maker }) : t('chat.pass.noSignInNoMaker')}</p>}
      {canTap && <p className="pt-own">{forWhom
        ? <a href={href(SOMEONE_OPEN)} onClick={() => track('friend-make-own', { kind: 'someone' })}>{t('someone.page.makeOne')}</a>
        : <a href={href('/')} onClick={() => track('friend-make-own')}>{t('chat.trackPage.makeYourOwn')}</a>}</p>}
      {canTap && <p className="song-made">{t('chat.trackPage.withAi')}</p>}
      {canChange && !canTap && box === 'closed' && <p className="song-try">{t('chat.trackPage.changeHint')}</p>}
      {!version && box === 'none' && (
        <p className="song-try">{t('chat.trackPage.changeNone')}{song.remix && <> <a href={remixHref(song.id)}>{t('chat.trackPage.signInChange')}</a></>}</p>
      )}
      {!version && change === 'used' && earlier && (
        <p className="song-try">{t('chat.trackPage.youSent')} <a href={href(`/s/${song.id}/v/${earlier.id}`)}>{t('chat.trackPage.hearYours')}</a></p>
      )}
      {!version && change === 'own' && <p className="song-try">{t('chat.trackPage.ownTrack')}</p>}
      {!version && change === 'off' && <p className="song-try">{t('chat.trackPage.noRemix')}</p>}

      {!version && asked && (song.remix || ownProject) && (
        <p className="song-game">{t('chat.trackPage.gameLine')} <a href={gameHref(song.id, ownProject)} onClick={() => track('game-link')}>{t('chat.trackPage.gameLink')}</a></p>
      )}

      <p className="song-about">{t('chat.trackPage.about')}</p>
      <details className="song-how" onToggle={(e) => { if (e.currentTarget.open) track('how-made'); }}>
        <summary>{t('chat.trackPage.how')}<ChevronIcon /></summary>
        <pre className="song-code" aria-label={t('chat.trackPage.code')}>{code}</pre>
      </details>
      {status && <p className="song-status" role="status">{status}</p>}
      {reporting === 'closed' && <p className="song-status"><button className="link-button" onClick={() => setReporting('open')}>{t('chat.trackPage.report')}</button></p>}
      {reporting === 'open' && (
        <div className="song-report">
          <label htmlFor="song-report-reason">{t('chat.trackPage.reportWhy')}</label>
          <textarea id="song-report-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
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
