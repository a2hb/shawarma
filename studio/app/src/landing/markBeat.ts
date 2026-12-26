// The header's Shawarma mark moves to the beat of whatever recording or own track the home page plays (not with reduced
// motion; the orb has its own hand and beat: orbPlay.ts). The level is the page's own output (audio/pageLevel.ts): an analyser
// on a copy of the example recording's stream (HTMLMediaElement.captureStream: the sound itself is never routed through
// it, so it can never go silent; browsers without it, Safari and Firefox, keep the mark still) and the engine's level
// meter for the visitor's own track. Nothing runs when nothing plays or while the mark is off screen.
import { analyserRms, pageLevel, setLevelSource } from '../audio/pageLevel';
import { onOtherSound } from '../audio/oneSound';

/** The beat for a level (RMS 0..1) after the last frame's beat: up at once, down slowly. */
export function beatStep(prev: number, level: number): number {
  const target = Math.min(1, level * 3.5);
  return target > prev ? target : prev * 0.86;
}

type Capturable = HTMLAudioElement & { captureStream?: () => MediaStream };

export function installMarkBeat(doc: Document, root: HTMLElement): () => void {
  const targets = Array.from(root.querySelectorAll<HTMLElement>('.ld-nav .ld-brand-tile'));
  if (!targets.length) return () => {};
  const win = doc.defaultView ?? window;
  const undo: (() => void)[] = [];

  // the example recordings: an analyser on a copy of the stream, made in the tap (so its context may start)
  let ctx: AudioContext | null = null;
  const hooked = new WeakSet<HTMLAudioElement>();
  const onListen = (e: Event) => {
    const a = (e as CustomEvent<Capturable>).detail;
    if (!a || typeof a.captureStream !== 'function' || typeof win.AudioContext !== 'function') return;
    try { ctx ??= new win.AudioContext(); void ctx.resume().catch(() => {}); } catch { return; }
    if (hooked.has(a)) return;
    hooked.add(a);
    const node = ctx.createAnalyser();
    node.fftSize = 1024;
    const buf = new Float32Array(node.fftSize);
    let source: MediaStreamAudioSourceNode | null = null;
    a.addEventListener('playing', () => {
      // a new recording is a new track on the stream: take the current one
      try {
        source?.disconnect();
        const stream = a.captureStream!();
        source = stream.getAudioTracks().length ? ctx!.createMediaStreamSource(stream) : null;
        source?.connect(node);
      } catch { source = null; }
      setLevelSource('listen', () => (source && !a.paused ? analyserRms(node, buf) : 0));
    });
    for (const type of ['pause', 'ended', 'emptied']) a.addEventListener(type, () => setLevelSource('listen', null));
  };
  win.addEventListener('shawarma:listen-audio', onListen);
  undo.push(() => { win.removeEventListener('shawarma:listen-audio', onListen); setLevelSource('listen', null); void ctx?.close().catch(() => {}); });

  // the visitor's own song: the engine's level meter while it plays (the engine is loaded by then: tryBox.ts)
  let tryLevel = 0;
  let meterOn = false;
  const onSound = (e: Event) => {
    if ((e as CustomEvent<string>).detail !== 'try') return;
    void import('../runtime/client').then(({ getRuntime }) => {
      const rt = getRuntime();
      if (!meterOn) {
        meterOn = true;
        rt.on('levels', (m) => { tryLevel = Math.max(0, ...m.rms); });
        rt.on('stopped', () => { tryLevel = 0; setLevelSource('try', null); });
      }
      void rt.request({ type: 'levels', enabled: true }).catch(() => {});
      setLevelSource('try', () => tryLevel);
    }, () => {});
  };
  win.addEventListener('shawarma:sound', onSound);
  undo.push(onOtherSound('try', () => { tryLevel = 0; setLevelSource('try', null); }, win));
  undo.push(() => { win.removeEventListener('shawarma:sound', onSound); setLevelSource('try', null); });

  // a frame loop only while something plays and the mark shows
  let beat = 0;
  let frame = 0;
  const seen = new Set<Element>(targets);
  const paint = () => { for (const t of targets) t.style.setProperty('--beat', beat.toFixed(3)); };
  const playing = () => Boolean(root.querySelector('[data-playing="true"]'));
  const tick = () => {
    frame = 0;
    const level = pageLevel();
    beat = beatStep(beat, level);
    if (seen.size && (playing() || beat > 0.01)) {
      paint();
      frame = win.requestAnimationFrame(tick);
    } else { beat = 0; paint(); }
  };
  const wake = () => { if (!frame && seen.size && playing()) frame = win.requestAnimationFrame(tick); };
  const watch = new MutationObserver(wake);
  watch.observe(root, { subtree: true, attributes: true, attributeFilter: ['data-playing'] });
  const io = 'IntersectionObserver' in win ? new win.IntersectionObserver((entries) => {
    for (const e of entries) { if (e.isIntersecting) seen.add(e.target); else seen.delete(e.target); }
    wake();
  }) : null;
  for (const t of targets) io?.observe(t);
  undo.push(() => {
    watch.disconnect(); io?.disconnect(); win.cancelAnimationFrame(frame);
    for (const t of targets) t.style.removeProperty('--beat');
  });
  return () => { for (const u of undo.reverse()) u(); };
}
