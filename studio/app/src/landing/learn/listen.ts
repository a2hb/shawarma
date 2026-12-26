// The Listen buttons of the public pages (prerendered as <button data-listen="/learn-audio/…">, see Code.tsx).
// One audio element for the page, made on the first press: nothing loads before someone presses Listen,
// one recording plays at a time (and nothing else on the page with it: audio/oneSound.ts), pressing it again (or
// Escape) stops it. A long press is a press too: on Android a
// finger held about half a second fires "contextmenu" and cancels the touch, so no click comes.

import { t } from '../../i18n';
import { showPlayingNotes } from './playingNotes';
import { preferPlaybackSession } from '../../audio/audioSession';
import { claimSound, onOtherSound } from '../../audio/oneSound';

const label = (btn: HTMLElement, playing: boolean) => {
  btn.dataset.playing = playing ? 'true' : 'false';
  const text = btn.querySelector('.ld-listen-text');
  if (text) text.textContent = playing ? t('learn.stop') : t('learn.listen');
  const name = btn.dataset.name;
  if (name) btn.setAttribute('aria-label', t(playing ? 'learn.stopName' : 'learn.listenTo', { name }));
};

export function installListen(doc: Document = document) {
  const w = doc.defaultView as (Window & { __shawarmaListen?: boolean }) | null;
  if (!w || w.__shawarmaListen) return;
  w.__shawarmaListen = true;
  let audio: HTMLAudioElement | null = null;
  let current: HTMLElement | null = null;
  // which press is playing: a press that was stopped must not stop the one after it (its play() rejects late)
  let press = 0;
  // the code's notes, lit while its recording plays (playingNotes.ts)
  let unlight = () => {};

  const stop = () => {
    if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load(); }
    if (current) label(current, false);
    unlight();
    unlight = () => {};
    current = null;
  };
  onOtherSound('listen', () => { if (current) stop(); }, w);

  const makeAudio = () => {
    const a = new Audio();
    a.preload = 'none';
    a.addEventListener('ended', stop);
    // a button that plays only its first seconds (the home page's style chips: data-listen-seconds)
    a.addEventListener('timeupdate', () => {
      const max = Number(current?.dataset.listenSeconds);
      if (max > 0 && a.currentTime >= max) stop();
    });
    a.addEventListener('error', () => { if (a.getAttribute('src')) stop(); });
    return a;
  };

  doc.addEventListener('click', (e) => {
    const btn = (e.target as Element | null)?.closest?.<HTMLElement>('button[data-listen]');
    if (!btn) return;
    const again = btn === current;
    stop();
    if (again) return;
    preferPlaybackSession();   // iPhone: heard with the silent switch on (audio/audioSession.ts)
    claimSound('listen', w);
    const a = audio ?? (audio = makeAudio());
    current = btn;
    label(btn, true);
    a.src = btn.dataset.listen!;
    const mine = ++press;
    a.play().catch(() => { if (mine === press) stop(); });
    // the home page's mark moves to it (landing/markBeat.ts): in the tap, so a meter's audio context may start
    w.dispatchEvent(new CustomEvent('shawarma:listen-audio', { detail: a }));
    unlight = showPlayingNotes(doc, btn, a);
  });
  // the long press: played by a click of our own; the click some phones still send when the finger lifts is dropped
  let lastTouch = 0;
  let held: { btn: HTMLElement; at: number } | null = null;
  doc.addEventListener('touchstart', () => { lastTouch = Date.now(); }, { capture: true, passive: true });
  doc.addEventListener('contextmenu', (e) => {
    const btn = (e.target as Element | null)?.closest?.<HTMLElement>('button[data-listen]');
    const touch = (e as PointerEvent).pointerType === 'touch' || Date.now() - lastTouch < 2000;
    if (!btn || !touch) return;
    e.preventDefault();
    held = null;
    btn.click();
    held = { btn, at: Date.now() };
  });
  doc.addEventListener('click', (e) => {
    const h = held;
    held = null;
    if (h && Date.now() - h.at < 1000 && (e.target as Element | null)?.closest?.('button[data-listen]') === h.btn) e.stopImmediatePropagation();
  }, { capture: true });
  doc.addEventListener('keydown', (e) => { if (e.key === 'Escape' && current) stop(); });
}
