import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { claimSound, onOtherSound } from '../audio/oneSound';
import { preferPlaybackSession } from '../audio/audioSession';
import { t, type MessageKey } from '../i18n';
import { track } from '../seo/track';
import { wallClock, wallKinds, wallShown, wallTracks, type WallKind, type WallTrack } from './wall';

/**
 * The styles wall, behind "Start from a ready track": every ready track the product ships (projects/wall.ts), to
 * point at instead of finding words. A tap plays a card at once, from its recording: no wait, no free change, one
 * sound at a time. The bar at the foot says what plays, with Stop and "Make it mine"; it stays on the card after its
 * recording ends, so the track can still be taken. "Make it mine" (`onMine`) makes the person's own copy and opens
 * its chat. `children`: what the screen keeps under the wall (the simple beat, the trash). `foot`: what must stay in
 * sight with the bar (why a copy could not be made, with the way to more tracks).
 */
export function StylesWall(props: {
  /** A copy is being made (the card's id), or other work runs: nothing can be tapped. */
  busy: string | null;
  onMine(track: WallTrack): void;
  /** A sound starts here: whatever else the app plays stops. */
  onHear?: () => void;
  children?: ReactNode;
  foot?: ReactNode;
}) {
  const tracks = useMemo(() => wallTracks(), []);
  const kinds = useMemo(() => wallKinds(tracks), [tracks]);
  const [kind, setKind] = useState<WallKind | null>(null);
  /** The card the bar is on, and whether its recording plays now. */
  const [picked, setPicked] = useState<WallTrack | null>(null);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const audio = useRef<HTMLAudioElement>(null);
  // which press plays: a press that was stopped must not stop the one after it (its play() rejects late)
  const press = useRef(0);

  const stop = () => {
    const a = audio.current;
    if (a && !a.paused) a.pause();
    press.current++;
    setPlaying(false);
  };
  // another player of the page starts: this one stops; and nothing plays on after the screen has gone
  useEffect(() => onOtherSound('wall', stop), []);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { const a = audio.current; if (a) { a.pause(); a.removeAttribute('src'); } }, []);

  const play = (x: WallTrack) => {
    const a = audio.current;
    if (!a) return;
    preferPlaybackSession();   // iPhone: heard with the silent switch on
    claimSound('wall');
    props.onHear?.();
    track('wall-play', { track: x.id });
    const mine = ++press.current;
    a.src = x.src;
    a.currentTime = 0;
    setPicked(x);
    setAt(0);
    setPlaying(true);
    a.play().catch(() => { if (mine === press.current) setPlaying(false); });
  };
  const tap = (x: WallTrack) => { if (picked?.id === x.id && playing) stop(); else play(x); };
  const mine = (x: WallTrack) => {
    stop();
    track('wall-make-mine', { track: x.id });
    props.onMine(x);
  };

  const shown = wallShown(tracks, kind);
  const chip = (k: WallKind | null, label: string) => (
    <button key={k ?? 'all'} type="button" className={`wall-chip${kind === k ? ' on' : ''}`} aria-pressed={kind === k} onClick={() => setKind(k)}>{label}</button>
  );
  return (
    <>
      <p className="wall-sub">{t('studio.wall.sub', { count: tracks.length })}</p>
      {kinds.length > 1 && (
        <div className="wall-chips" role="group" aria-label={t('studio.wall.kinds')}>
          {chip(null, t('studio.wall.all', { count: tracks.length }))}
          {kinds.map((k) => chip(k.kind, t(`studio.wall.kind.${k.kind}` as MessageKey)))}
        </div>
      )}
      <ul className="wall-grid" aria-label={t('studio.start.cards')}>
        {shown.map((x) => {
          const on = picked?.id === x.id && playing;
          return (
            <li key={x.id}>
              <button type="button" className={`wall-card${picked?.id === x.id ? ' picked' : ''}`} data-wall={x.id} data-playing={on} disabled={props.busy !== null}
                aria-label={t(on ? 'studio.wall.stop' : 'studio.wall.play', { name: x.name })} onClick={() => tap(x)}>
                <span className={`wall-cover wall-cover-${x.cover}`}><span className="wall-cover-play" aria-hidden="true" /></span>
                <span className="wall-name">{x.name}</span>
                <span className="wall-sound">{x.sound}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {props.children}
      {/* a real element, so its state can be read (and one recording at a time is one element) */}
      <audio ref={audio} preload="none" data-wall-audio
        onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)}
        onEnded={() => { press.current++; setPlaying(false); }}
        onError={(e) => { if (e.currentTarget.getAttribute('src')) { press.current++; setPlaying(false); } }} />
      {(picked || props.foot) && (
        <div className="wall-foot">
          {props.foot}
          {picked && (
            <section className="wall-bar" aria-label={t('studio.wall.bar')} data-wall-bar={picked.id} data-playing={playing}>
              <span className={`wall-bar-art wall-cover-${picked.cover}`} aria-hidden="true" />
              <span className="wall-bar-text">
                <strong>{picked.name}</strong>
                <span role="status">{playing ? t('studio.wall.playing', { at: wallClock(at), total: wallClock(picked.seconds) }) : picked.sound}</span>
              </span>
              {playing
                ? <button type="button" className="btn btn-outline wall-stop" disabled={props.busy !== null} onClick={stop}>{t('studio.player.stop')}</button>
                : <button type="button" className="btn btn-outline wall-stop" disabled={props.busy !== null} onClick={() => play(picked)}>{t('studio.player.play')}</button>}
              <button type="button" className="wall-mine" disabled={props.busy !== null} aria-busy={props.busy === picked.id} onClick={() => mine(picked)}>
                {props.busy === picked.id ? t('studio.wall.copying') : t('studio.wall.mine')}
              </button>
            </section>
          )}
        </div>
      )}
    </>
  );
}
