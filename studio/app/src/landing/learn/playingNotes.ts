// The notes sounding right now, outlined in a guide's code while its recording plays. Each recording has its notes
// saved next to it (scripts/render-learn-audio.mjs: [start s, end s, places in the code][]); listen.ts says when one
// plays. The places are wrapped in spans once (only where a place sits inside one run of text), then lit by the
// recording's own clock, with a thin progress line under the code. No library, no song engine.

type Note = [start: number, end: number, locs: [number, number][]];
const cache = new Map<string, Promise<Note[]>>();
/** A note stays lit at least this long, so a short hit is still seen. */
const MIN_LIT = 0.12;

function load(win: Window, url: string): Promise<Note[]> {
  let p = cache.get(url);
  if (!p) {
    p = win.fetch(url).then((r) => (r.ok ? r.json() as Promise<Note[]> : [])).catch(() => []);
    cache.set(url, p);
  }
  return p;
}

/** Wraps each place in the code in a span (by character offset), once per block; returns the spans by place. */
export function wrapPlaces(doc: Document, code: HTMLElement, places: [number, number][]): Map<string, HTMLElement> {
  const out = new Map<string, HTMLElement>();
  for (const el of Array.from(code.querySelectorAll<HTMLElement>('[data-note]'))) out.set(el.dataset.note!, el);
  if (code.dataset.notesWrapped) return out;
  code.dataset.notesWrapped = '1';
  // the text nodes with their offsets in the code
  const runs: { node: Text; at: number }[] = [];
  const walker = doc.createTreeWalker(code, NodeFilter.SHOW_TEXT);
  let at = 0;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) { runs.push({ node: n as Text, at }); at += (n as Text).data.length; }
  const sorted = [...new Map(places.map((p) => [`${p[0]}:${p[1]}`, p])).values()].sort((a, b) => b[0] - a[0]);
  let lastStart = Infinity;
  for (const [s, e] of sorted) {
    if (e > lastStart || e <= s) continue;   // overlapping places: the later one is kept
    const run = runs.find((r) => s >= r.at && e <= r.at + r.node.data.length);
    if (!run) continue;
    const range = doc.createRange();
    range.setStart(run.node, s - run.at);
    range.setEnd(run.node, e - run.at);
    const span = doc.createElement('span');
    span.className = 'ld-note';
    span.dataset.note = `${s}:${e}`;
    range.surroundContents(span);
    out.set(span.dataset.note, span);
    lastStart = s;
  }
  return out;
}

/** Lights the notes of the playing recording; listen.ts calls it on play, and stop() when it stops. */
export function showPlayingNotes(doc: Document, btn: HTMLElement, audio: HTMLAudioElement): () => void {
  const win = doc.defaultView ?? window;
  const url = btn.dataset.notes;
  const fig = btn.closest('.ld-codefig');
  const code = fig?.querySelector<HTMLElement>('pre code');
  const progress = fig?.querySelector<HTMLElement>('[data-code-progress]');
  if (!url || !code) return () => {};
  let stopped = false;
  let frame = 0;
  let lit: HTMLElement[] = [];
  if (progress) { progress.hidden = false; progress.style.setProperty('--p', '0'); }
  void load(win, url).then((notes) => {
    if (stopped || !notes.length) return;
    const spans = wrapPlaces(doc, code, notes.flatMap(([, , l]) => l));
    const tick = () => {
      if (stopped) return;
      const t = audio.currentTime;
      const now = new Set<HTMLElement>();
      for (const [s, e, locs] of notes) {
        if (t < s || t >= Math.max(e, s + MIN_LIT)) continue;
        for (const [a, b] of locs) { const el = spans.get(`${a}:${b}`); if (el) now.add(el); }
      }
      for (const el of lit) if (!now.has(el)) el.classList.remove('on');
      for (const el of now) el.classList.add('on');
      lit = [...now];
      if (progress && audio.duration > 0) progress.style.setProperty('--p', String(Math.min(1, t / audio.duration)));
      frame = win.requestAnimationFrame(tick);
    };
    tick();
  });
  return () => {
    stopped = true;
    win.cancelAnimationFrame(frame);
    for (const el of lit) el.classList.remove('on');
    lit = [];
    if (progress) progress.hidden = true;
  };
}
