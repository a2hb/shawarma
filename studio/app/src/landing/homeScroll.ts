// The home page's moving parts (Landing.tsx), loaded after the page shows (seo/client.ts, Landing.tsx): the orb, the code
// section, the "Now playing" pill, the header's mark on the beat, and the two folded places (the box's ideas, the ready
// tracks). Plain DOM; the layout is CSS, so nothing shifts when this runs.
import { SOUND_EVENT } from '../audio/oneSound';
import { track } from '../seo/track';
import { installCode } from './codeSwap';
import { installMarkBeat } from './markBeat';
import { installMiniPlayer } from './miniPlayer';
import { installOrb } from './orbPlay';

export function installHome(doc: Document): () => void {
  const root = doc.querySelector<HTMLElement>('.ld-home');
  if (!root || root.dataset.live !== undefined) return () => {};
  root.dataset.live = '';
  const win = doc.defaultView ?? window;
  const undo: (() => void)[] = [() => { delete root.dataset.live; }];

  undo.push(installOrb(doc));
  undo.push(installCode(doc));
  undo.push(installMiniPlayer(doc, root));
  if (!win.matchMedia?.('(prefers-reduced-motion: reduce)').matches) undo.push(installMarkBeat(doc, root));

  // a sound was heard: from here "Make my track" is the page's strongest button, no longer "Hear a track" (home.css)
  const heard = () => { root.dataset.heard = ''; };
  win.addEventListener(SOUND_EVENT, heard);
  undo.push(() => win.removeEventListener(SOUND_EVENT, heard));

  // "More" ideas: counted when opened; a tap elsewhere or Escape closes it
  const more = () => root.querySelector<HTMLDetailsElement>('[data-ideas-more]');
  const onToggle = (e: Event) => { const d = e.target as HTMLDetailsElement; if (d.matches?.('[data-ideas-more]') && d.open) track('ideas-more', {}, win); };
  const onDown = (e: Event) => { const d = more(); if (d?.open && !d.contains(e.target as Node)) d.open = false; };
  const onKey = (e: KeyboardEvent) => { const d = more(); if (e.key === 'Escape' && d?.open) { d.open = false; d.querySelector('summary')?.focus(); } };
  // a link to a folded place (the footer's "Hear examples") opens it
  const unfold = () => { const id = win.location.hash.slice(1); if (id) doc.getElementById(id)?.closest('details')?.setAttribute('open', ''); };
  root.addEventListener('toggle', onToggle, true);
  doc.addEventListener('pointerdown', onDown);
  doc.addEventListener('keydown', onKey);
  win.addEventListener('hashchange', unfold);
  unfold();
  undo.push(() => {
    root.removeEventListener('toggle', onToggle, true);
    doc.removeEventListener('pointerdown', onDown);
    doc.removeEventListener('keydown', onKey);
    win.removeEventListener('hashchange', unfold);
  });
  return () => { for (const u of undo.reverse()) u(); };
}
