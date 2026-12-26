// The live editor of the guides (/learn/cheat-sheet, /learn/tutorial, /learn/drum-patterns, both languages): every code
// example has Edit (LiveButtons.tsx; a tap on the code does the same) and the cheat sheet's dot rows have "add this". They
// all lead to one editor: a column beside the text on a laptop, a sheet at the bottom of the screen below that.
// This file is the light part, on the page from the start: the taps, the hint, the code from last time. The editor and the
// sound engine (LiveEditor.tsx) load with the first tap, never before.
import { t } from '../../i18n';
import { loadOptional } from '../../seo/optionalPart';
import { countGuide, savedCode } from './guideCode';

/** The beat that waits in the column before the first tap (a laptop): something to hear and change at once. The snippet
 *  `starter` and its recording, written here so the page does not load all snippets; liveGuide.test.ts keeps them equal. */
export const STARTER = {
  code: `setcpm(30) // 120 BPM

stack(
  s("bd*4, [~ cp]*2, [~ hh]*4"),
  note("<c2 ab1 f1 g1>").struct("x*8")
    .s("sawtooth").lpf(600).gain(.5),
  n("0 2 4 <6 7>").scale("C4:minor")
    .s("piano").gain(.6),
)`,
  audio: '/learn-audio/starter-fa3b7aaa3c46.mp3',
};

/** What a tap asks for: `edit` this code, `add` this call to the end of what is there, or the code from last time. */
export type LiveAsk =
  | { how: 'edit'; code: string }
  /** `run`: the row's whole example, for an editor with nothing in it. */
  | { how: 'add'; call: string; run: string }
  | { how: 'saved' };
export interface LivePanel { ask(a: LiveAsk, opener: HTMLElement | null): void }

/** `call` (".room(.3)") at the end of `code`, on a line of its own after a comment; the same call is not put there twice. */
export function addCall(code: string, call: string): string {
  const body = code.trimEnd().replace(/;$/, '').trimEnd();
  if (!body) return code;
  if (body.endsWith(call)) return code;
  const last = body.slice(body.lastIndexOf('\n') + 1);
  // a // outside quotes: what follows it on the line would be a comment too
  const comment = /^(?:[^"'`/]|"[^"]*"|'[^']*'|`[^`]*`|\/(?!\/))*\/\//.test(last);
  return `${body}${comment ? '\n  ' : ''}${call}`;
}

/** What a tapped element asks for; null: it is not part of an example that can be edited. */
export function askOf(target: Element | null): { ask: LiveAsk; opener: HTMLElement } | null {
  const add = target?.closest<HTMLElement>('button[data-live-add]');
  if (add) return { ask: { how: 'add', call: add.dataset.liveAdd!, run: add.dataset.liveCode ?? '' }, opener: add };
  const button = target?.closest<HTMLElement>('button[data-live-edit]');
  // the code itself: the block of an example, or the first cell of a cheat sheet row
  const box = button ?? target?.closest('.ld-codefig pre.ld-code, .ld-sheet td:first-child code');
  const opener = button ?? box?.closest('.ld-codefig, .ld-sheet tr')?.querySelector<HTMLElement>('button[data-live-edit]');
  if (!opener) return null;
  const code = opener.dataset.liveCode ?? opener.closest('.ld-codefig')?.querySelector('pre.ld-code')?.textContent ?? '';
  return code.trim() ? { ask: { how: 'edit', code: code.trimEnd() }, opener } : null;
}

const el = (doc: Document, tag: string, cls: string, text = '') => { const e = doc.createElement(tag); e.className = cls; if (text) e.textContent = text; return e; };

export function installLiveGuide(doc: Document, load: () => Promise<typeof import('./LiveEditor')> = () => import('./LiveEditor')): void {
  const guide = doc.querySelector<HTMLElement>('.ld-guide');
  const win = doc.defaultView;
  if (!win || !guide?.querySelector('button[data-live-edit]')) return;

  // rr-block: a visitor's code is never in a replay of the page (seo/recorder.ts)
  const column = el(doc, 'div', 'ld-live-col');
  const host = el(doc, 'section', 'ld-live rr-block');
  host.setAttribute('aria-label', t('learn.live.title'));
  host.dataset.state = 'hint';
  column.append(host);

  const saved = savedCode();
  if (saved) {
    host.dataset.state = 'saved';
    const open = el(doc, 'button', 'ld-listen', t('learn.live.openSaved')) as HTMLButtonElement;
    open.type = 'button';
    open.addEventListener('click', () => run({ how: 'saved' }, null));
    const pre = el(doc, 'pre', 'ld-live-peek', saved);
    host.append(el(doc, 'p', 'ld-live-title', t('learn.live.saved')), pre, open);
  } else {
    // Play is the recording (listen.ts): heard at once, no engine to load
    const play = el(doc, 'button', 'ld-listen') as HTMLButtonElement;
    play.type = 'button';
    play.dataset.listen = STARTER.audio;
    play.innerHTML = guide.querySelector('button[data-listen] svg')?.outerHTML ?? '';
    play.append(el(doc, 'span', 'ld-listen-text', t('learn.listen')));
    const edit = el(doc, 'button', 'ld-pill', t('learn.live.change')) as HTMLButtonElement;
    edit.type = 'button';
    edit.addEventListener('click', () => run({ how: 'edit', code: STARTER.code }, null));
    const foot = el(doc, 'div', 'ld-live-foot');
    foot.append(play, edit);
    host.append(el(doc, 'p', 'ld-live-title', t('learn.live.starter')), el(doc, 'pre', 'ld-live-peek ld-live-starter', STARTER.code), foot, el(doc, 'p', 'ld-live-hint', t('learn.live.hint')));
  }
  guide.append(column);

  let panel: Promise<LivePanel> | null = null;
  const run = (ask: LiveAsk, opener: HTMLElement | null) => {
    if (!panel) {
      const before = Array.from(host.childNodes);
      const state = host.dataset.state;
      host.dataset.state = 'loading';
      // the starter's recording stops: its Stop button goes away with the box
      host.querySelector<HTMLElement>('button[data-listen][data-playing="true"]')?.click();
      const wait = el(doc, 'p', 'ld-live-hint', t('learn.live.loading'));
      wait.setAttribute('role', 'status');
      host.replaceChildren(wait);
      panel = load().then((m) => m.mountLive(host, ask, opener));
      panel.then(() => countGuide('guide-edit', { guide: win.location.pathname.replace(/^\/ar(?=\/)/, ''), how: ask.how }, win), () => {
        // the network dropped: said here, and the next tap tries again
        panel = null;
        host.dataset.state = state === 'hint' ? 'failed' : state;
        wait.textContent = t('learn.live.notLoaded');
        host.replaceChildren(wait, ...(state === 'saved' ? before.slice(1) : []));
      });
      return;
    }
    void loadOptional(() => panel!, (p) => p.ask(ask, opener));
  };

  guide.addEventListener('click', (e) => {
    const target = e.target as Element | null;
    if (host.contains(target)) return;
    const asked = askOf(target);
    if (!asked) return;
    // words of the code being selected (to copy them) are not a tap on it
    if (!target!.closest('button') && !(win.getSelection()?.isCollapsed ?? true)) return;
    run(asked.ask, asked.opener);
  });
}
