// The home page's three jobs, today's track and a track for someone (HomeSections.tsx): the links are counted, and today's
// track, in the page hidden, shows only while the daily track machine is on and a passed track is public
// (daily/today.ts), with its name and request; its Play plays it here, on the song engine the song box uses (tryBox.ts player), in a runtime document of its own.
import { lang, t } from '../i18n';
import { track } from '../seo/track';
import { claimSound, onOtherSound } from '../audio/oneSound';
import { countDailyPlay, precheckDaily, type DailyView } from '../daily/api';
import { loadToday, todayWords } from '../daily/today';
import { player } from './tryBox';
import { reportBrowserError } from '../errorReports';

/** Fills and shows today's card (a test calls it with a view). Returns the Play button, or null. */
export function showToday(doc: Document, view: DailyView): HTMLButtonElement | null {
  const card = doc.querySelector<HTMLElement>('[data-start-today]');
  const play = card?.querySelector<HTMLButtonElement>('[data-today-play]');
  const line = card?.querySelector<HTMLElement>('[data-today-line]');
  if (!card || !play || !line) return null;
  const w = todayWords(view, lang());
  line.textContent = `${w.name} · ${w.line}`;
  play.dataset.name = w.name;
  play.setAttribute('aria-label', t('site.home.startTodayPlay', { name: w.name }));
  card.hidden = false;
  return play;
}

export function installStartHere(doc: Document): () => void {
  const root = doc.querySelector<HTMLElement>('[data-start-here]');
  if (!root) return () => {};
  root.querySelectorAll<HTMLAnchorElement>('[data-start-card]').forEach((a) => a.addEventListener('click', () => track('start-here', { card: a.dataset.startCard ?? '' })));
  let gone = false;
  let undo = () => {};
  void loadToday().then((view) => {
    if (gone || !view) return;
    const play = showToday(doc, view);
    if (!play) return;
    const label = play.querySelector<HTMLElement>('[data-today-word]');
    let playing = false;
    let counted = false;
    let listening = false;
    let starting = false;
    const set = (on: boolean) => {
      playing = on;
      play.dataset.playing = String(on);
      if (label) label.textContent = t(on ? 'site.home.startStop' : 'site.home.startPlay');
    };
    const stop = async () => { if (!playing) return; set(false); const rt = await player(view.packsUrl); await rt.request({ type: 'stop' }).catch(() => undefined); };
    const offOther = onOtherSound('today-home', () => void stop());
    const tap = async () => {
      if (playing) { await stop(); return; }
      claimSound('today-home');
      play.disabled = true;
      starting = true;
      try {
        const rt = await player(view.packsUrl);
        await rt.forSong(`daily:${view.track.id}`);
        // the daily track's own check; the song box's own track keeps the check it had
        const before = rt.currentPrecheck();
        const daily = precheckDaily((c) => (c === view.track.code ? view.track.id : null));
        rt.setPrecheck((c) => (c === view.track.code ? daily(c) : before ? before(c) : Promise.resolve({ hang: false })));
        if (!listening) { listening = true; rt.on('stopped', () => { if (playing && !starting) set(false); }); }
        set(true);
        await rt.request({ type: 'play', code: view.track.code }).catch((e: unknown) => { set(false); throw e; });
        rt.setPrecheck(before);
        track('daily-play', { day: view.track.day, place: 'home' });
        if (!counted) { counted = true; void countDailyPlay(view.track.id); }
      } catch (e) {
        reportBrowserError(e);
      } finally { play.disabled = false; starting = false; }
    };
    const onClick = () => void tap();
    play.addEventListener('click', onClick);
    undo = () => { offOther(); play.removeEventListener('click', onClick); void stop(); };
  });
  return () => { gone = true; undo(); };
}
