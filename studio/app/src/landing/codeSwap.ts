// The home page's code section (HomeSections.tsx CodeSection): a part's ring, its name and its line light together, and
// one track in three versions (as it was, the melody on an oud, the chords on strings). The versions run side by side
// from the same moment, so a change is heard in place; the words that changed are marked in the code.
import { claimSound, onOtherSound } from '../audio/oneSound';
import { preferPlaybackSession } from '../audio/audioSession';
import { reportBrowserError } from '../errorReports';
import { track } from '../seo/track';
import { CODE_LINES, SWAPS } from './homeCode';

const FADE = 0.03;   // seconds between two versions

export function installCode(doc: Document): () => void {
  const root = doc.querySelector<HTMLElement>('[data-code]');
  if (!root) return () => {};
  const win = doc.defaultView ?? window;
  // the code's own font loads when the code is a screen away, not with the page (home.css)
  const near = () => { root.dataset.near = ''; };
  const io = 'IntersectionObserver' in win ? new win.IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { near(); io?.disconnect(); } }, { rootMargin: '100% 0%' }) : null;
  if (io) io.observe(root); else near();

  // ---- a part and its line
  let pinned = '';
  const light = (part: string) => {
    root.querySelectorAll<HTMLElement>('[data-part], [data-line]').forEach((el) => { el.toggleAttribute('data-lit', part !== '' && (el.dataset.part ?? el.dataset.line) === part); });
    root.querySelectorAll('[data-code-part]').forEach((b) => b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.codePart === pinned)));
  };
  const partAt = (e: Event) => { const el = (e.target as Element | null)?.closest<HTMLElement>('[data-part], [data-code-part], [data-line]'); return el ? el.dataset.part ?? el.dataset.codePart ?? el.dataset.line ?? '' : ''; };
  const onOver = (e: PointerEvent) => { if (e.pointerType === 'mouse') light(partAt(e) || pinned); };
  const onLeave = () => light(pinned);
  const onFocus = (e: FocusEvent) => { const p = partAt(e); if (p) light(p); };

  // ---- the three versions
  const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-swap]'));
  let ctx: AudioContext | null = null;
  let files: Promise<AudioBuffer[]> | null = null;
  let run: { nodes: AudioBufferSourceNode[]; gains: GainNode[] } | null = null;
  let version = 0, playing = false, turn = 0;
  const paint = () => {
    for (const b of buttons) { const mine = Number(b.dataset.swap) === version; b.setAttribute('aria-pressed', String(mine)); b.dataset.playing = String(mine && playing); }
    root.querySelectorAll<HTMLElement>('[data-by]').forEach((el) => { const p = CODE_LINES.find((l) => l.part === el.dataset.by)?.pieces.find((x) => x.by); if (p?.by) el.textContent = p.by[version]; });
    root.querySelectorAll<HTMLElement>('[data-line]').forEach((li) => li.toggleAttribute('data-changed', li.dataset.line === SWAPS[version].part));
  };
  const stop = () => {
    turn++;
    if (run && ctx) for (const [i, n] of run.nodes.entries()) { run.gains[i].gain.setTargetAtTime(0, ctx.currentTime, FADE); n.stop(ctx.currentTime + FADE * 6); }
    run = null; playing = false; paint();
  };
  const load = (c: AudioContext) => {
    const got = files ??= Promise.all(buttons.map(async (b) => { const r = await win.fetch(b.dataset.swapSrc!); if (!r.ok) throw new Error(`${b.dataset.swapSrc}: ${r.status}`); return c.decodeAudioData(await r.arrayBuffer()); }));
    got.catch(() => { files = null; });
    return got;
  };
  const start = async () => {
    preferPlaybackSession();
    ctx ??= new win.AudioContext();
    const c = ctx, mine = ++turn;
    void c.resume().catch(() => {});
    claimSound('code', win);
    playing = true; paint();
    try {
      const buffers = await load(c);
      if (mine !== turn) return;
      const at = c.currentTime + 0.05;
      const gains = buffers.map((_, i) => { const g = c.createGain(); g.gain.value = i === version ? 1 : 0; g.connect(c.destination); return g; });
      const nodes = buffers.map((b, i) => { const n = c.createBufferSource(); n.buffer = b; n.connect(gains[i]); n.start(at); return n; });
      nodes[0].addEventListener('ended', () => { if (mine === turn) stop(); });
      run = { nodes, gains };
    } catch (e) { if (mine === turn) stop(); reportBrowserError(e); }
  };
  const pick = (i: number) => {
    if (playing && i === version) { stop(); return; }
    version = i;
    track('hear-example', { song: `swap-${i}` }, win);
    if (!playing) { void start(); return; }
    if (run && ctx) for (const [n, g] of run.gains.entries()) g.gain.setTargetAtTime(n === i ? 1 : 0, ctx.currentTime, FADE);
    paint();
  };

  const onClick = (e: MouseEvent) => {
    const swap = (e.target as Element | null)?.closest<HTMLElement>('[data-swap]');
    if (swap) { pick(Number(swap.dataset.swap)); return; }
    const part = partAt(e);
    if (part) { pinned = pinned === part ? '' : part; light(pinned); }
  };
  root.addEventListener('pointerover', onOver);
  root.addEventListener('pointerleave', onLeave);
  root.addEventListener('focusin', onFocus);
  root.addEventListener('focusout', onLeave);
  root.addEventListener('click', onClick);
  const offOther = onOtherSound('code', () => { if (playing) stop(); }, win);
  return () => {
    io?.disconnect();
    if (playing) stop();
    offOther();
    void ctx?.close().catch(() => {});
    root.removeEventListener('pointerover', onOver);
    root.removeEventListener('pointerleave', onLeave);
    root.removeEventListener('focusin', onFocus);
    root.removeEventListener('focusout', onLeave);
    root.removeEventListener('click', onClick);
  };
}
