// Brings a "Made for" page's tool to life (made/Tool.tsx draws it, made/tools.ts has the pairs): a new pick shows the
// pair's name, chords or beat and puts its recording on the Listen button (learn/listen.ts plays it; a pair that was
// playing goes on with the new one), and "Make a track from this" puts the pair's request in the page's song box
// (landing/tryBox.ts) with the keyboard up. Plain DOM, on the prerendered page (seo/client.ts); it reads the pairs
// from the page, so the tools' data and the recordings' list stay out of the site's script.
import { t } from '../../i18n';
import type { ToolCombo } from './tools';

/** What this file needs of each pair (made/Tool.tsx writes it into the page). */
export interface ToolPairData { pick: [string, string]; key: string; name: string; sound: string; bpm: number; request: string; src: string | null; chords?: ToolCombo['chords']; steps?: ToolCombo['steps'] }

/** One bar (four beats) and one sixteenth at a tempo, for the lights that follow the recording. */
export const toolTiming = (bpm: number) => ({ '--tl-bar': `${(240 / bpm).toFixed(4)}s`, '--tl-step': `${(15 / bpm).toFixed(4)}s` });

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

function chordsHtml(chords: NonNullable<ToolPairData['chords']>): string {
  return chords.map((c, i) => `<li style="--n:${i}"><b data-tool-chord="">${esc(c.name)}</b><span>${esc(c.numeral)}</span></li>`).join('');
}

function stepsHtml(steps: NonNullable<ToolPairData['steps']>): string {
  return steps.map((r) => `<div class="tl-row"><b>${esc(r.name)}</b>${r.steps.map((on, i) => `<span class="${on ? 'tl-pad tl-on' : 'tl-pad'}" style="--s:${i}"></span>`).join('')}</div>`).join('');
}

export function installTools(doc: Document): () => void {
  const undo = Array.from(doc.querySelectorAll<HTMLElement>('[data-tool]')).map((root) => installTool(doc, root));
  return () => undo.forEach((u) => u());
}

function installTool(doc: Document, root: HTMLElement): () => void {
  const win = doc.defaultView ?? window;
  const data = JSON.parse(root.querySelector('[data-tool-data]')?.textContent ?? '[]') as ToolPairData[];
  const groups = Array.from(root.querySelectorAll<HTMLFieldSetElement>('fieldset'));
  const play = root.querySelector<HTMLButtonElement>('[data-tool-play]');
  const name = root.querySelector<HTMLElement>('[data-tool-name]');
  const sound = root.querySelector<HTMLElement>('[data-tool-sound]');
  const chords = root.querySelector<HTMLElement>('[data-tool-chords]');
  const steps = root.querySelector<HTMLElement>('[data-tool-steps]');
  const picked = () => groups.map((g) => g.querySelector<HTMLInputElement>('input:checked')?.value ?? '');
  const current = () => { const [a, b] = picked(); return data.find((d) => d.pick[0] === a && d.pick[1] === b) ?? null; };

  const show = () => {
    const d = current();
    if (!d) return;
    for (const [k, v] of Object.entries(toolTiming(d.bpm))) root.style.setProperty(k, v);
    if (name) name.textContent = d.name;
    if (sound) sound.textContent = d.sound;
    if (chords && d.chords) chords.innerHTML = chordsHtml(d.chords);
    if (steps && d.steps) steps.innerHTML = stepsHtml(d.steps);
    if (!play || !d.src || play.dataset.listen === d.src) return;
    const wasPlaying = play.dataset.playing === 'true';
    if (wasPlaying) play.click();   // stops the old pair (listen.ts)
    play.dataset.listen = d.src;
    play.dataset.name = d.name;
    play.setAttribute('aria-label', t('made.tool.listen', { name: d.name }));
    if (wasPlaying) play.click();   // and plays the new one
  };
  const onChange = (e: Event) => { if ((e.target as Element | null)?.matches?.('input[type="radio"]')) show(); };
  root.addEventListener('change', onChange);

  const onClick = (e: MouseEvent) => {
    if (!(e.target as Element | null)?.closest?.('[data-tool-make]')) return;
    const d = current();
    const form = doc.querySelector<HTMLFormElement>('[data-try]');
    const input = form?.querySelector<HTMLTextAreaElement>('textarea');
    // no box to fill (a song was already made, or the box is not on this build): the link goes to the end as it is
    if (!d || !form || !input || form.hidden) return;
    e.preventDefault();
    input.value = d.request;
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
    const still = win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    form.scrollIntoView({ block: 'center', behavior: still ? 'auto' : 'smooth' });
  };
  root.addEventListener('click', onClick);
  // a pick the browser kept from before a reload
  show();
  return () => { root.removeEventListener('change', onChange); root.removeEventListener('click', onClick); };
}
