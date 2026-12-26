// The home page's ready tracks and the box's ideas (Landing.tsx, SongBox.tsx). learn/listen.ts plays the recordings; this
// adds: the time so far on the row that plays ("0:07 / 0:20"), an idea's request written into the box, and "Make it mine",
// which puts a track's sentence in the box and brings the box onto the screen. Plain DOM; undone by the function it returns.
import { track } from '../seo/track';
import { clock } from './homeScrollLogic';

/** The row's time while it plays: "0:07 / 0:20" with a total, "0:07" without (a style chip). */
export const timeText = (at: number, total: string | undefined) => (total ? `${clock(at)} / ${total}` : clock(at));

export function installReadyTracks(doc: Document): () => void {
  const root = doc.querySelector<HTMLElement>('.ld-home');
  const win = doc.defaultView as (Window & { __shawarmaReady?: boolean }) | null;
  if (!root || !win || win.__shawarmaReady) return () => {};
  win.__shawarmaReady = true;

  let audio: HTMLAudioElement | null = null;
  let current: HTMLElement | null = null;
  const secs = (btn: HTMLElement | null) => btn?.querySelector<HTMLElement>('[data-secs]') ?? null;
  const rest = (btn: HTMLElement | null) => { const el = secs(btn); if (el) el.textContent = el.dataset.total ?? ''; };
  const tick = () => {
    const el = secs(current);
    if (el && audio && current?.dataset.playing === 'true') el.textContent = timeText(audio.currentTime, el.dataset.total);
  };

  // a style chip of the box starts its five seconds: its full request goes into the box, for the visitor to edit;
  // nothing is made until "Make my track". Stopping the chip writes nothing (the visitor's edits stay)
  const pickStyle = (btn: HTMLElement) => {
    const id = btn.dataset.style ?? '';
    track('style-preview', { style: id }, win);
    const form = btn.closest<HTMLFormElement>('form[data-try]');
    const input = form?.querySelector<HTMLTextAreaElement>('textarea');
    if (!form || form.hidden || !input) return;
    input.value = btn.dataset.styleAsk ?? '';
    input.dataset.tryStyle = id;
    input.dataset.tryStyleAsk = input.value;
  };

  // the same style chip tapped again, its words still in the box as written: that tap makes the track, as the button
  // does. Before learn/listen.ts sees it (capture): the preview stops, nothing new plays. Edited words, another chip,
  // or no words of this chip: the tap previews as before
  let passing = false;
  const onAgain = (e: MouseEvent) => {
    if (passing) return;
    const btn = (e.target as Element | null)?.closest?.<HTMLElement>('button[data-style-ask]');
    const form = btn?.closest<HTMLFormElement>('form[data-try]');
    const input = form?.querySelector<HTMLTextAreaElement>('textarea');
    if (!btn || !form || form.hidden || !input) return;
    if (input.dataset.tryStyle !== btn.dataset.style || input.value !== input.dataset.tryStyleAsk || !input.value.trim()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (btn.dataset.playing === 'true') { passing = true; try { btn.click(); } finally { passing = false; } }   // listen.ts stops it
    form.requestSubmit();
  };
  doc.addEventListener('click', onAgain, { capture: true });

  // a row's button says it plays (learn/listen.ts): the one before it shows its length again
  const watch = new MutationObserver((records) => {
    for (const r of records) {
      const btn = r.target as HTMLElement;
      if (!btn.matches('[data-listen]')) continue;
      if (btn.dataset.playing === 'true') {
        if (current && current !== btn) rest(current);
        current = btn;
        if (btn.dataset.styleAsk) pickStyle(btn);
        tick();
      } else {
        rest(btn);
      }
    }
  });
  watch.observe(root, { subtree: true, attributes: true, attributeFilter: ['data-playing'] });

  const onAudio = (e: Event) => {
    const a = (e as CustomEvent<HTMLAudioElement>).detail;
    if (!a || a === audio) return;
    audio?.removeEventListener('timeupdate', tick);
    audio = a;
    a.addEventListener('timeupdate', tick);
  };
  win.addEventListener('shawarma:listen-audio', onAudio);

  // "Make it mine": the tile's sentence goes into the box, for the visitor to change and send
  const onClick = (e: MouseEvent) => {
    const mine = (e.target as Element | null)?.closest?.<HTMLElement>('[data-mine]');
    if (!mine) return;
    track('make-mine', { track: mine.dataset.mineId ?? '' }, win);
    const form = root.querySelector<HTMLFormElement>('form[data-try]');
    const input = form?.querySelector<HTMLTextAreaElement>('textarea');
    // no box (the visitor's own track is in its place): the link goes to the top of the page, as it is
    if (!form || form.hidden || !input) return;
    e.preventDefault();
    input.value = mine.dataset.mine ?? '';
    input.dataset.tryReady = input.value;
    delete input.dataset.tryStyle;   // these words are a ready track's, not a style chip's
    const still = Boolean(win.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    form.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' });
    input.focus({ preventScroll: true });
  };
  doc.addEventListener('click', onClick);
  // the visitor emptied the box: what they type next did not start from a style
  const onInput = (e: Event) => {
    const input = e.target as HTMLTextAreaElement | null;
    if (input?.matches?.('form[data-try] textarea') && !input.value.trim()) delete input.dataset.tryStyle;
  };
  doc.addEventListener('input', onInput);

  return () => {
    watch.disconnect();
    doc.removeEventListener('click', onAgain, { capture: true });
    win.removeEventListener('shawarma:listen-audio', onAudio);
    audio?.removeEventListener('timeupdate', tick);
    doc.removeEventListener('click', onClick);
    doc.removeEventListener('input', onInput);
    delete win.__shawarmaReady;
  };
}
