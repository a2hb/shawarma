// The embed player's script (/embed/<id>, embed.html): the server draws the player (server/src/shares/embed.ts); this
// plays the shared version's MP3, moves the waveform and the time, seeks on a tap in the waveform, counts the first play
// (POST /api/shares/<id>/play with embed: true, and Umami's `embed-play`), and, while the sound is still being made,
// asks every few seconds until it is there. No song code runs here.
import './embed.css';
import { track } from '../seo/track';

/** "1:04" */
export const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

/** The waveform's look at `at` (0..1 of the track): played bars, the bar under the play head, the rest. */
export function barClass(i: number, n: number, at: number): '' | 'on' | 'head' {
  if (at <= 0) return '';
  const f = i / n;
  if (Math.abs(f - at) < 1 / n) return 'head';
  return f < at ? 'on' : '';
}

/** `n` bar heights (percent, 14..100) from the render's peaks (as the server draws them). */
export function barHeights(peaks: readonly number[], n: number): number[] {
  return Array.from({ length: n }, (_, i) => {
    const from = Math.floor((i * peaks.length) / n);
    const to = Math.max(from + 1, Math.floor(((i + 1) * peaks.length) / n));
    return Math.max(14, Math.round(Math.max(...peaks.slice(from, to)) * 100));
  });
}

const POLL_MS = 5000;
const BAR_PX = 7;
/** A phone-wide frame's waveform is short: thinner bars there (its gap is one pixel). */
const NARROW_BAR_PX = 3.5;
const NARROW_WAVE = 400;
export const barCount = (width: number) => Math.max(24, Math.min(120, Math.round(width / (width < NARROW_WAVE ? NARROW_BAR_PX : BAR_PX))));
const POLL_FOR_MS = 10 * 60 * 1000;

export function startPlayer(ep: HTMLElement, win: Window = window): void {
  const id = ep.dataset.id ?? '';
  const btn = ep.querySelector<HTMLButtonElement>('.ep-play');
  const audio = ep.querySelector<HTMLAudioElement>('audio');
  const wave = ep.querySelector<HTMLElement>('.ep-wave');
  const time = ep.querySelector<HTMLElement>('.ep-time');
  if (!id || !btn || !audio || !wave) return;
  const bars = () => Array.from(wave.querySelectorAll<HTMLElement>('b'));
  let total = Number(ep.dataset.seconds) || 0;
  let peaks = (ep.dataset.peaks ?? '').split(',').map(Number).filter((n) => Number.isFinite(n));
  // the waveform at the frame's width (the server drew a fixed number of bars)
  const layout = () => {
    if (!peaks.length || !wave.clientWidth) return;
    const n = barCount(wave.clientWidth);
    if (bars().length === n) return;
    wave.replaceChildren(...barHeights(peaks, n).map((h) => { const b = win.document.createElement('b'); b.style.height = `${h}%`; return b; }));
    draw();
  };
  let counted = false;
  let frame = 0;
  const rtl = () => win.getComputedStyle(ep).direction === 'rtl';
  const state = (s: string) => {
    ep.dataset.state = s;
    btn.setAttribute('aria-label', (s === 'playing' ? ep.dataset.pause : ep.dataset.play) ?? '');
  };
  const draw = () => {
    const at = total ? Math.min(1, audio.currentTime / total) : 0;
    const list = bars();
    list.forEach((b, i) => { b.className = barClass(i, list.length, at); });
    if (time && total) time.textContent = audio.currentTime > 0 ? `${clock(audio.currentTime)} / ${clock(total)}` : clock(total);
  };
  const tick = () => { draw(); if (ep.dataset.state === 'playing') frame = win.requestAnimationFrame(tick); };
  const play = async () => {
    state('loading');
    try { await audio.play(); return; } catch (e) {
      // the browser refused (no tap yet): wait for one; a load that broke off: once more from a fresh load
      ep.dataset.error = (e as Error).name;
      if ((e as Error).name === 'NotAllowedError') { state('idle'); return; }
    }
    try { audio.load(); await audio.play(); delete ep.dataset.error; } catch (e) { ep.dataset.error = (e as Error).name; state('idle'); }
  };

  layout();
  win.addEventListener('resize', layout);
  btn.addEventListener('click', () => {
    if (ep.dataset.state === 'playing') audio.pause();
    else void play();
  });
  audio.addEventListener('loadedmetadata', () => { if (Number.isFinite(audio.duration) && audio.duration > 0) total = audio.duration; draw(); });
  audio.addEventListener('playing', () => {
    state('playing');
    win.cancelAnimationFrame(frame);
    frame = win.requestAnimationFrame(tick);
    if (counted) return;
    counted = true;
    void fetch(`/api/shares/${encodeURIComponent(id)}/play`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ embed: true }) }).catch(() => {});
    track('embed-play', {}, win);
  });
  audio.addEventListener('pause', () => { if (!audio.ended) state('paused'); draw(); });
  audio.addEventListener('ended', () => { state('idle'); audio.currentTime = 0; draw(); });
  audio.addEventListener('error', () => { if (audio.getAttribute('src')) state('idle'); });
  wave.addEventListener('click', (e) => {
    if (!total || !audio.getAttribute('src')) return;
    const r = wave.getBoundingClientRect();
    const x = rtl() ? (r.right - e.clientX) / r.width : (e.clientX - r.left) / r.width;
    audio.currentTime = Math.max(0, Math.min(1, x)) * total;
    draw();
    if (ep.dataset.state !== 'playing') void play();
  });

  // the sound is still being made: ask until it is there, then the player is ready
  if (ep.dataset.state === 'preparing') {
    const until = Date.now() + POLL_FOR_MS;
    const ask = async () => {
      try {
        const r = await fetch(`/api/shares/${encodeURIComponent(id)}/audio.json`, { cache: 'no-store' });
        const j = r.ok ? await r.json() as { status: string; seconds: number | null; peaks: number[] | null } : null;
        if (j?.status === 'done') {
          total = j.seconds ?? 0;
          if (j.peaks?.length) { peaks = j.peaks; wave.replaceChildren(); layout(); }
          audio.src = `/api/shares/${encodeURIComponent(id)}/audio.mp3?v=${Date.now()}`;
          btn.disabled = false;
          state('idle');
          draw();
          return;
        }
      } catch { /* offline for a moment: ask again */ }
      if (Date.now() < until) win.setTimeout(() => { void ask(); }, POLL_MS);
    };
    win.setTimeout(() => { void ask(); }, POLL_MS);
  }
}

const ep = typeof document !== 'undefined' ? document.querySelector<HTMLElement>('.ep[data-id]') : null;
if (ep) startPlayer(ep);
