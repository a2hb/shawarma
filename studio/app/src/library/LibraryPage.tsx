// The library's public pages, in the look of the "made for" pages (header, big title, track cards, change ideas,
// questions, request box, links on, footer):
//   /library             the index: the published pages and loop packs only
//   /library/<id>        a page for one use and one sound: its tracks (each passed by the machine's checks) play here with
//                        no sign-in; "Make your own from this" opens the home page's box with that track's request in it
//                        (signed in: the question screen with it), as the daily track does (landing/askPrefill.ts)
//   /loops/<YYYY-MM>     the month's loop pack: 8 loops that play here, the zip, the Terms' own right-to-use words
// The server sends the same words first (server/src/library/routes.ts), so a crawler reads them; every word comes from
// the repo (studio/shared/src/library.ts). Works signed out, in English and in Arabic (right to left).
import { useEffect, useMemo, useRef, useState } from 'react';
import { libraryPageById, packMonthName, TERMS_LOOP_LINE, TERMS_USE_LINE, themeOf, type Lang, type LibraryPage as Page } from '@shawarma/shared';
import { ServerError } from '../api';
import { askHref } from '../daily/api';
import { useMachinePages } from '../landing/machinePages';
import { defaultLinks } from '../landing/contact';
import { Footer, SiteHeader } from '../landing/DocPage';
import { getRuntime, setSoundPacks } from '../runtime/client';
import { trackPicture } from '../songs/parts';
import { track } from '../seo/track';
import { href, lang as pageLang, t } from '../i18n';
import { TrackMailBox } from '../trackMail/TrackMailBox';
import { rich } from '../i18n/rich';
import {
  bpmOf, clock, countMakeOwn, countPlay, getLibraryIndex, getLibraryPage, getPack, megabytes, precheckLibrary, type LibraryIndex, type LibraryTrack,
} from './api';
import './library.css';
import { playErrorText, serverErrorText } from '../songs/pageError';

type Load<T> = { kind: 'loading' } | { kind: 'ok'; view: T } | { kind: 'missing' } | { kind: 'error'; message: string };

const PlayIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5l11 7-11 7z" fill="currentColor" /></svg>;
const StopIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor" /></svg>;

/** A pattern's notes in its cycle, as [start, length] (0..1): "bd ~ [sd sd]*2" and the like; what it cannot read is one note. */
function patternNotes(pattern: string, from = 0, size = 1): [number, number][] {
  const steps = pattern.match(/(?:\[[^\]]*\]|<[^>]*>|[^\s[\]<>]+)(?:\*\d+)?/g) ?? [];
  const each = size / Math.max(1, steps.length);
  return steps.flatMap((step, i) => {
    const [, what, times] = /^([\s\S]*?)(?:\*(\d+))?$/.exec(step)!;
    const n = Math.min(32, Number(times ?? 1)) || 1;
    if (what === '~' || what === '-') return [];
    return Array.from({ length: n }, (_, k) => k).flatMap((k): [number, number][] => {
      const at = from + each * (i + k / n);
      return what.startsWith('[') ? what.slice(1, -1).split(',').flatMap((l) => patternNotes(l.trim(), at, each / n)) : [[at, each / n]];
    });
  });
}

/** A loop's picture (it has no parts in time): its bar in 16 steps, by how many of its layers sound there. A layer counts
 *  whole where a note starts, half while a pitched note holds (a drum hit does not hold). */
export function loopLevels(code: string): number[] {
  const sum = Array.from({ length: 16 }, () => 0);
  for (const m of code.matchAll(/\b(s|sound|n|note)\("([^"]+)"\)/g)) {
    // commas split layers only outside brackets
    for (const layer of m[2].split(/,(?![^[<]*[\]>])/)) {
      const levels = Array.from({ length: 16 }, () => 0);
      for (const [at, len] of patternNotes(layer.trim())) {
        const first = Math.min(15, Math.floor(at * 16 + 1e-6));
        levels[first] = 1;
        if (m[1] === 'note') for (let i = first + 1; i < Math.min(16, Math.round((at + len) * 16)); i++) levels[i] = Math.max(levels[i], 0.5);
      }
      levels.forEach((x, i) => { sum[i] += x; });
    }
  }
  const top = Math.max(1, ...sum);
  return sum.map((x) => 0.2 + 0.8 * (x / top));
}

/** The card's little picture: for each of `n` steps along the track, the share of its parts playing there (0..1). */
export function strip(code: string, n = 24): number[] {
  const p = trackPicture(code);
  const lanes = Math.max(1, p.lanes.length);
  if (!p.sections.length || p.total <= 0) return loopLevels(code);
  return Array.from({ length: n }, (_, i) => {
    const at = ((i + 0.5) / n) * p.total;
    const k = p.sections.findIndex((s) => at >= s.start && at < s.start + s.cycles);
    const playing = k < 0 ? 0 : p.lanes.filter((l) => l.plays[k]).length;
    return Math.max(0.2, playing / lanes);
  });
}

/** Play and stop the page's tracks on the in-page engine; counts a play once per track on the page. */
function usePlayer(tracks: LibraryTrack[], key: string, packsUrl: string | undefined) {
  const [playing, setPlaying] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const want = useRef<string | null>(null);
  const counted = useRef(new Set<string>());
  const codes = useMemo(() => new Map(tracks.map((x) => [x.code, x.id])), [tracks]);
  useEffect(() => {
    if (!tracks.length) return;
    setSoundPacks('hosted', packsUrl ?? null);
    const rt = getRuntime();
    void rt.forSong(`library:${key}`);
    rt.setPrecheck(precheckLibrary((code) => codes.get(code) ?? null));
    const offs = [
      rt.on('started', () => setPlaying(want.current)),
      rt.on('stopped', () => setPlaying(null)),
      rt.on('error', () => setStatus(t('chat.trackPage.err.play'))),
    ];
    return () => { offs.forEach((o) => o()); void rt.request({ type: 'stop' }).catch(() => undefined); };
  }, [codes, key, packsUrl, tracks.length]);
  const play = async (x: LibraryTrack) => {
    if (playing === x.id) { await getRuntime().request({ type: 'stop' }).catch(() => undefined); return; }
    want.current = x.id;
    setStatus('');
    try {
      await getRuntime().request({ type: 'play', code: x.code });
      setPlaying(x.id);
      if (!counted.current.has(x.id)) { counted.current.add(x.id); track('library-play', { page: key }); void countPlay(x.id); }
    } catch (e) { setStatus(playErrorText(e)); }
  };
  return { playing, status, play };
}

function Shell({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`landing lib-page ${className}`}>
      <SiteHeader links={defaultLinks} />
      <main className="lib-main">{children}</main>
      <Footer links={defaultLinks} />
    </div>
  );
}

function Crumbs({ here }: { here: string }) {
  return (
    <nav className="lib-crumbs" aria-label={t('chat.library.crumbs')}>
      <a href={href('/')}>{t('chat.library.home')}</a><span aria-hidden="true">/</span>
      <a href={href('/library')}>{t('chat.library.crumb')}</a><span aria-hidden="true">/</span>
      <span aria-current="page">{here}</span>
    </nav>
  );
}

function Missing() {
  return (
    <Shell>
      <div className="lib-missing">
        <h1>{t('chat.library.missing')}</h1>
        <p>{t('chat.library.missingWhy')}</p>
        <p><a className="lib-pill" href={href('/library')}>{t('chat.library.crumb')}</a></p>
      </div>
    </Shell>
  );
}

/** One track's card: Play, tempo and length, its name, its sound, its picture, "Make your own from this". */
function Card({ x, l, sound, meta, playing, onPlay, onOwn }: { x: LibraryTrack; l: Lang; sound: string; meta: string[]; playing: boolean; onPlay: () => void; onOwn: () => void }) {
  const bars = useMemo(() => strip(x.code), [x.code]);
  return (
    <li className={`lib-card${playing ? ' is-playing' : ''}`}>
      <div className="lib-card-top">
        <button type="button" className="lib-play" onClick={onPlay} aria-label={playing ? t('chat.trackPage.stop') : t('chat.daily.playOne', { name: x.title[l] })}>
          {playing ? <StopIcon /> : <PlayIcon />}
        </button>
        <span className="lib-meta">{meta.map((m, i) => <span key={m}>{i > 0 && ' · '}<bdi>{m}</bdi></span>)}</span>
      </div>
      <h3>{x.title[l]}</h3>
      <p className="lib-sound">{sound}</p>
      <div className="lib-bars" aria-hidden="true">{bars.map((h, i) => <span key={i} style={{ ['--h' as string]: String(h) }} />)}</div>
      <a className="lib-own" href={askHref(href('/'), x.request[l], x.arabic)} onClick={onOwn}>{t('chat.daily.makeOwn')}</a>
    </li>
  );
}

/** The request box: the home page's box with these words in it, one tap away (it opens the home page, ready to make). */
function Box({ heading, words }: { heading: string; words: string }) {
  return (
    <section className="lib-end" aria-labelledby="lib-end">
      <h2 id="lib-end">{heading}</h2>
      <p>{t('chat.library.boxText')}</p>
      <form className="lib-box" action={href('/')} method="get">
        <label className="visually-hidden" htmlFor="lib-ask">{t('site.box.label')}</label>
        <textarea id="lib-ask" name="ask" rows={2} maxLength={300} defaultValue={words} />
        <button type="submit" className="lib-make">{t('site.home.makeMine')}</button>
      </form>
      <p className="lib-note">{t('site.box.note')}</p>
    </section>
  );
}

const Title = ({ text, tail }: { text: string; tail: string }) => {
  const lead = text.slice(0, text.length - tail.length).trimEnd();
  return <h1 className="lib-title">{lead} <span>{tail}</span></h1>;
};

// ---- a library page ------------------------------------------------------------------------------------------------

export function LibraryPage({ id }: { id: string }) {
  const l = pageLang();
  const page = libraryPageById(id);
  const [load, setLoad] = useState<Load<{ tracks: LibraryTrack[]; others: string[]; packsUrl?: string }>>({ kind: 'loading' });
  useEffect(() => {
    let off = false;
    if (!page) { setLoad({ kind: 'missing' }); return; }
    getLibraryPage(id).then((view) => {
      if (off) return;
      document.title = `${page.words[l].title} · Shawarma`;
      setLoad({ kind: 'ok', view });
      track('library-open', { page: id });
    }).catch((e: unknown) => {
      if (off) return;
      if (e instanceof ServerError && e.status === 404) { document.title = t('chat.library.notFoundTitle'); setLoad({ kind: 'missing' }); }
      else setLoad({ kind: 'error', message: serverErrorText(e) });
    });
    return () => { off = true; };
  }, [id]);   // eslint-disable-line react-hooks/exhaustive-deps
  const view = load.kind === 'ok' ? load.view : null;
  const player = usePlayer(view?.tracks ?? [], id, view?.packsUrl);

  if (load.kind === 'loading') return <div className="landing lib-page"><div className="loading">{t('common.loading')}</div></div>;
  if (load.kind === 'missing' || !page) return <Missing />;
  if (load.kind === 'error' || !view) return <Shell><div className="lib-missing"><h1>{t('chat.trackPage.loadFailed')}</h1><p>{load.kind === 'error' ? load.message : ''}</p></div></Shell>;

  const w = page.words[l];
  const others = view.others.map((o) => libraryPageById(o)).filter((p): p is Page => Boolean(p)).slice(0, 7);
  const faq: [string, string][] = [[w.faq.q, w.faq.a], [t('chat.library.whoQ'), t('chat.library.whoA')], [t('chat.library.lengthQ'), t('chat.library.lengthA')]];
  return (
    <Shell>
      <Crumbs here={w.title} />
      <Title text={w.title} tail={w.tail} />
      <div className="lib-lede">{w.lede.map((p, i) => <p key={i}>{p}</p>)}</div>

      <section className="lib-sec" aria-labelledby="lib-tracks">
        <h2 id="lib-tracks">{t('chat.library.tracks', { count: view.tracks.length })}</h2>
        <p className="lib-label"><span className="lib-badge" data-testid="library-label">✓ {t('chat.daily.machine')}</span> {t('chat.library.listened')}</p>
        <ul className="lib-cards">
          {view.tracks.map((x) => {
            const bpm = bpmOf(x.code);
            return (
              <Card key={x.id} x={x} l={l} sound={w.tracks[x.slot]?.sound ?? ''} meta={[bpm ? `${bpm} BPM` : '', x.seconds ? clock(x.seconds) : ''].filter(Boolean)} playing={player.playing === x.id}
                onPlay={() => void player.play(x)} onOwn={() => { track('library-make-own', { page: id }); void countMakeOwn(x.id); }} />
            );
          })}
        </ul>
        {player.status && <p className="lib-status" role="status">{player.status}</p>}
      </section>

      <div className="lib-grid">
        <section aria-labelledby="lib-about">
          <h2 id="lib-about">{t('chat.library.about')}</h2>
          <h3>{t('chat.library.tempo')}</h3><p>{w.tempo}</p>
          <h3>{t('chat.library.instruments')}</h3><p>{w.instruments}</p>
          <h3>{t('chat.library.built')}</h3><p>{t('chat.library.builtText')}</p>
        </section>
        <section aria-labelledby="lib-asks">
          <h2 id="lib-asks">{rich('chat.library.asks', { em: (c) => <em>{c}</em> })}</h2>
          <p className="lib-sub">{t('chat.library.asksText')}</p>
          <ul className="lib-asks">{w.asks.map((a) => <li key={a}><span>{t('chat.library.you')}</span>{a}</li>)}</ul>
        </section>
      </div>

      <section className="lib-sec lib-faq" aria-labelledby="lib-faq">
        <h2 id="lib-faq">{t('chat.library.questions')}</h2>
        <dl>{faq.map(([q, a]) => <div key={q}><dt>{q}</dt><dd>{a}</dd></div>)}</dl>
        <p className="lib-credits">{rich('made.page.credits', { a: (c) => <a href={`${href('/terms')}#sound-credits`}>{c}</a> })}</p>
      </section>

      <Box heading={w.box} words={w.request} />
      <TrackMailBox page="library" />

      <nav className="lib-sec lib-others" aria-labelledby="lib-more">
        <h2 id="lib-more">{t('chat.library.more')}</h2>
        <ul>
          {others.map((o) => <li key={o.id}><a href={href(`/library/${o.id}`)}>{o.words[l].title}</a><span>{o.words[l].blurb}</span></li>)}
          <li><a href={href('/library')}>{t('chat.library.all')}</a><span>{t('chat.library.allText')}</span></li>
        </ul>
      </nav>
    </Shell>
  );
}

// ---- the index -----------------------------------------------------------------------------------------------------

export function LibraryIndexPage() {
  const l = pageLang();
  const machines = useMachinePages();
  const [index, setIndex] = useState<LibraryIndex | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    document.title = t('chat.library.indexTitle');
    getLibraryIndex().then(setIndex, (e: unknown) => setError(serverErrorText(e)));
  }, []);
  const pages = (index?.pages ?? []).map((p) => libraryPageById(p.id)).filter((p): p is Page => Boolean(p));
  return (
    <Shell>
      <h1 className="lib-title">{t('chat.library.indexHeading')}</h1>
      <div className="lib-lede"><p>{t('chat.library.indexAbout')}</p></div>
      {error && <p className="lib-status" role="alert">{error}</p>}
      {index && pages.length === 0 && index.packs.length === 0 && (
        <p className="lib-empty">{machines.daily ? <>{t('chat.library.indexEmpty')} <a href={href('/daily')}>{t('chat.library.daily')}</a></> : t('chat.library.indexSoon')}</p>
      )}
      {pages.length > 0 && (
        <nav className="lib-sec lib-others" aria-label={t('chat.library.indexHeading')}>
          <ul>{pages.map((p) => <li key={p.id}><a href={href(`/library/${p.id}`)}>{p.words[l].title}</a><span>{p.words[l].blurb}</span></li>)}</ul>
        </nav>
      )}
      {index && index.packs.length > 0 && (
        <nav className="lib-sec lib-others" aria-labelledby="lib-packs">
          <h2 id="lib-packs">{t('chat.library.packs')}</h2>
          <ul>{index.packs.map((k) => <li key={k.month}><a href={href(`/loops/${k.month}`)}>{themeOf(k.month).words[l].short}</a><span>{packMonthName(k.month, l)}</span></li>)}</ul>
        </nav>
      )}
      <TrackMailBox page="library" />
    </Shell>
  );
}

// ---- a loop pack ---------------------------------------------------------------------------------------------------

export function PackPage({ month }: { month: string }) {
  const machines = useMachinePages();
  const l = pageLang();
  const [load, setLoad] = useState<Load<{ loops: LibraryTrack[]; zipBytes: number; files: number; others: string[]; packsUrl?: string }>>({ kind: 'loading' });
  useEffect(() => {
    let off = false;
    getPack(month).then((view) => {
      if (off) return;
      document.title = t('chat.library.packTitle', { name: themeOf(month).words[l].name });
      setLoad({ kind: 'ok', view });
      track('pack-open', { month });
    }).catch((e: unknown) => {
      if (off) return;
      if (e instanceof ServerError && e.status === 404) { document.title = t('chat.library.notFoundTitle'); setLoad({ kind: 'missing' }); }
      else setLoad({ kind: 'error', message: serverErrorText(e) });
    });
    return () => { off = true; };
  }, [month]);   // eslint-disable-line react-hooks/exhaustive-deps
  const view = load.kind === 'ok' ? load.view : null;
  const player = usePlayer(view?.loops ?? [], `pack-${month}`, view?.packsUrl);

  if (load.kind === 'loading') return <div className="landing lib-page"><div className="loading">{t('common.loading')}</div></div>;
  if (load.kind === 'missing') return <Missing />;
  if (load.kind === 'error' || !view) return <Shell><div className="lib-missing"><h1>{t('chat.trackPage.loadFailed')}</h1><p>{load.kind === 'error' ? load.message : ''}</p></div></Shell>;

  const theme = themeOf(month);
  const w = theme.words[l];
  const use = TERMS_USE_LINE[l];
  const others = view.others.map((o) => libraryPageById(o)).filter((p): p is Page => Boolean(p));
  return (
    <Shell className="lib-pack">
      <Crumbs here={w.short} />
      <p className="lib-kicker">{t('chat.library.packKicker', { month: packMonthName(month, l) })}</p>
      <h1 className="lib-title">{rich('chat.library.packHeading', { em: (c) => <span>{c}</span>, name: w.name })}</h1>
      <div className="lib-lede">{w.lede.map((p, i) => <p key={i}>{p}</p>)}</div>
      <p className="lib-download">
        <a className="lib-make" href={`/loops/${month}.zip`} download onClick={() => track('pack-download', { month })}>{t('chat.library.download')}</a>
        <span>{t('chat.library.downloadNote', { files: view.files, size: megabytes(view.zipBytes) })}</span>
      </p>

      <section className="lib-sec" aria-labelledby="lib-loops">
        <h2 id="lib-loops">{t('chat.library.loops')}</h2>
        <p className="lib-label"><span className="lib-badge" data-testid="library-label">✓ {t('chat.daily.machine')}</span> {t('chat.library.loopsListened')}</p>
        <ul className="lib-cards lib-cards-4">
          {view.loops.map((x) => (
            <Card key={x.id} x={x} l={l} sound={w.loops[x.slot]?.sound ?? ''}
              meta={[x.bpm ? `${Math.round(x.bpm)} BPM` : '', x.bars ? t('chat.library.bars', { bars: x.bars }) : '', x.seconds ? clock(x.seconds) : ''].filter(Boolean)}
              playing={player.playing === x.id} onPlay={() => void player.play(x)} onOwn={() => { track('pack-make-own', { month }); void countMakeOwn(x.id); }} />
          ))}
        </ul>
        {player.status && <p className="lib-status" role="status">{player.status}</p>}
      </section>

      <section className="lib-sec lib-use" aria-labelledby="lib-use">
        <h2 id="lib-use">{t('chat.library.use')}</h2>
        <p data-testid="pack-use"><strong>{use.label}</strong> {use.text} <a href={`${href('/terms')}#use-by-plan`}>{t('chat.library.fullTerms')}</a></p>
        <p data-testid="pack-rule">{TERMS_LOOP_LINE[l]}</p>
      </section>

      <Box heading={t('chat.library.makeLoop')} words={w.request} />

      <nav className="lib-sec lib-others" aria-labelledby="lib-more">
        <h2 id="lib-more">{t('chat.library.morePlay')}</h2>
        <ul>
          {others.map((o) => <li key={o.id}><a href={href(`/library/${o.id}`)}>{o.words[l].title}</a><span>{o.words[l].blurb}</span></li>)}
          {machines.daily && <li><a href={href('/daily')}>{t('chat.library.daily')}</a><span>{t('chat.library.dailyText')}</span></li>}
        </ul>
      </nav>
    </Shell>
  );
}
