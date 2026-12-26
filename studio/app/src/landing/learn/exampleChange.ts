// The boxes "Change this beat by asking" of the Learn pages (ChangeExample.tsx): a chip or typed words ask the server for one
// free change of that example (POST /api/try/example, server demo/exampleChange.ts); then the changed track takes the
// box's place as the visitor's own card, playing, with "Keep my track" and "Share link" (landing/tryBox.ts).
// Nothing is asked of the server before a visitor asks for a change.
import { t } from '../../i18n';
import { songHtml, wireChange, wireSong, type FreeChange, type TrySong } from '../tryBox';

export const EXAMPLE_API = '/api/try/example';

export function installExampleChanges(doc: Document): void {
  const win = doc.defaultView;
  if (!win) return;
  doc.querySelectorAll<HTMLDetailsElement>('details[data-example-change]').forEach((el) => {
    const example = el.dataset.exampleChange!;
    let wired = false;
    const wire = () => {
      if (wired || !el.open) return;
      wired = true;
      wireChange(win, el, { id: '', request: '', code: '' }, {
        changed: ({ song, change, packsUrl }) => showTrack(doc, win, el, song, change, packsUrl),
      }, { example, openHref: el.dataset.openHref });
    };
    wire();
    el.addEventListener('toggle', wire);
  });
}

function showTrack(doc: Document, win: Window, el: HTMLElement, song: TrySong, change: FreeChange, packsUrl: string | undefined) {
  const box = doc.createElement('div');
  box.className = 'ld-change-got';
  box.innerHTML = songHtml(song, false, { change });
  const card = box.firstElementChild as HTMLElement;
  el.replaceWith(box);
  wireSong(win, card, song, packsUrl, true, change);
  card.querySelector<HTMLElement>('[data-try-play]')?.focus({ preventScroll: true });
  // said once for a screen reader: the box it was in is gone
  const said = doc.createElement('p');
  said.className = 'visually-hidden';
  said.setAttribute('role', 'status');
  box.append(said);
  win.setTimeout(() => { said.textContent = t('learn.change.done'); }, 100);
}
