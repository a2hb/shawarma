// "Today's track" on the question screen, under the chosen card's panel: a dark bar with Play, the name, one line
// and "Make your own from this". Shown only while the daily track machine is on and a passed track is public
// (daily/today.ts). Play plays it right here, in a runtime document of its own (runtime/client.ts forSong); when it
// stops or the screen goes, the open track's document comes back. "Make your own from this" puts its request in the
// Describe it box.
import { useEffect, useRef, useState } from 'react';
import type { ArabicPicks } from '@shawarma/shared';
import { getRuntime, type Precheck } from '../runtime/client';
import { claimSound, onOtherSound } from '../audio/oneSound';
import { lang, t } from '../i18n';
import { track } from '../seo/track';
import { countDailyPlay, countMakeOwn, precheckDaily, type DailyView } from '../daily/api';
import { todayWords } from '../daily/today';
import { playErrorText } from '../songs/pageError';

const PlayIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5l11 7-11 7z" fill="currentColor" /></svg>;
const StopIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor" /></svg>;

export function TodayBar(props: {
  view: DailyView;
  busy: boolean;
  /** Whatever the app plays stops. */
  onHear?: () => void;
  /** The open track's runtime key (App's projectId, '' for none): its document comes back after. */
  songKey?: string;
  onMake(words: string, arabic: ArabicPicks | null): void;
}) {
  const { view } = props;
  const words = todayWords(view, lang());
  const [playing, setPlaying] = useState(false);
  const [starting, setStarting] = useState(false);
  const [status, setStatus] = useState('');
  const on = useRef(false);
  const counted = useRef(false);
  const startingNow = useRef(false);
  const songKey = useRef(props.songKey ?? '');
  songKey.current = props.songKey ?? '';

  const stop = async () => {
    if (!on.current) return;
    on.current = false;
    setPlaying(false);
    const rt = getRuntime();
    await rt.request({ type: 'stop' }).catch(() => undefined);
    // the open track's own document (and so its own realm) again
    void rt.forSong(songKey.current);
  };
  useEffect(() => onOtherSound('today', () => void stop()), []);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const rt = getRuntime();
    const off = rt.on('stopped', () => { if (on.current && !startingNow.current) { on.current = false; setPlaying(false); } });
    return () => { off(); void stop(); };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  const play = async () => {
    if (playing) { await stop(); return; }
    setStarting(true); startingNow.current = true; setStatus('');
    claimSound('today');
    props.onHear?.();
    const rt = getRuntime();
    try {
      await rt.forSong(`daily:${view.track.id}`);
      // the daily track's own check; any other code keeps the check it had
      const before = rt.currentPrecheck();
      const daily = precheckDaily((c) => (c === view.track.code ? view.track.id : null));
      const check: Precheck = (c) => (c === view.track.code ? daily(c) : before ? before(c) : Promise.resolve({ hang: false }));
      rt.setPrecheck(check);
      on.current = true;
      await rt.request({ type: 'play', code: view.track.code });
      rt.setPrecheck(before);
      setPlaying(true);
      track('daily-play', { day: view.track.day, place: 'ask' });
      if (!counted.current) { counted.current = true; void countDailyPlay(view.track.id); }
    } catch (e) {
      on.current = false;
      setStatus(playErrorText(e));
    } finally { setStarting(false); startingNow.current = false; }
  };
  const make = () => {
    void stop();
    track('daily-make-own', { day: view.track.day, place: 'ask' });
    void countMakeOwn(view.track.id);
    props.onMake(words.line, view.track.arabic ?? null);
  };

  return (
    <section className="today-bar" aria-label={t('studio.ask.today')} data-playing={playing}>
      <button type="button" className="today-play" disabled={starting} aria-busy={starting} onClick={() => void play()}
        aria-label={t(playing ? 'studio.ask.todayStop' : 'studio.ask.todayPlay', { name: words.name })}>
        {playing ? <StopIcon /> : <PlayIcon />}
      </button>
      <span className="today-text">
        <strong><span>{t('studio.ask.today')}</span> · {words.name}</strong>
        <span className="today-line" role={status ? 'status' : undefined}>{status || words.line}</span>
      </span>
      <button type="button" className="today-make" disabled={props.busy} onClick={make}>{t('chat.daily.makeOwn')}</button>
    </section>
  );
}
