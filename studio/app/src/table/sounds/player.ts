// The table's ambience and effects, played by the page itself: apart from the music, which runs in the song runtime.
// So rain goes on when the music is off, and an effect is heard the moment it is tapped. A loop is a plain looping
// buffer: nothing has to run while it plays, so it goes on in a hidden page.
import { AMBIENCE_LOOPS } from './ambience';
import { AMBIENCES, type AmbienceId } from '../ambience/list';
import { EFFECTS, type EffectId } from './effects';
import type { Ask, Made } from './worker';

/** Ambience is soft noise: half the samples are enough, and half the memory. */
const LOOP_SR = 22050;
const EFFECT_SR = 32000;
/** Seconds an ambience takes to come in or go out. */
export const AMB_FADE = 2.5;
const EFFECT_PEAK = 0.9;

export interface TableSounds {
  /** The level of one ambience, 0 (off) to 1. */
  ambience(id: AmbienceId, level: number, fadeSec?: number): void;
  effect(id: EffectId): void;
  /** The two faders, 0 to 1. */
  levels(l: { ambience: number; effects: number }): void;
  /** Makes or fetches everything named, for play with no network; `step` after each. */
  load(what: { ambience: readonly AmbienceId[]; effects: boolean }, step: () => void): Promise<{ failed: number }>;
  count(what: { ambience: readonly AmbienceId[]; effects: boolean }): number;
  /** A tap in the page: the browser lets the sound start. */
  wake(): void;
  /** e2e: how loud the ambience and the effects are now (RMS). */
  heard(): number;
}

const loud = (x: number) => { const v = Math.min(1, Math.max(0, x)); return v * v; };

export function createTableSounds(make?: (a: Ask) => Promise<Made>): TableSounds {
  let ctx: AudioContext | null = null;
  let amb: GainNode, fx: GainNode, meter: AnalyserNode;
  const buffers = new Map<string, Promise<AudioBuffer>>();
  const playing = new Map<AmbienceId, { out: GainNode; sources: AudioBufferSourceNode[]; level: number }>();
  const wanted = new Map<AmbienceId, number>();
  let faders = { ambience: 0.7, effects: 0.8 };

  const audio = () => {
    if (ctx) return ctx;
    ctx = new AudioContext({ latencyHint: 'interactive' });
    const end = ctx.createDynamicsCompressor();
    end.threshold.value = -6; end.ratio.value = 12; end.attack.value = 0.003; end.release.value = 0.2;
    meter = ctx.createAnalyser();
    amb = ctx.createGain(); fx = ctx.createGain();
    amb.gain.value = loud(faders.ambience); fx.gain.value = loud(faders.effects) * EFFECT_PEAK;
    amb.connect(end); fx.connect(end); end.connect(meter); meter.connect(ctx.destination);
    return ctx;
  };

  // ---- the maker: one worker, first come first served ----
  let worker: Worker | null = null;
  const waiting = new Map<string, { ok(m: Made): void; no(e: Error): void }>();
  const ask = make ?? ((a: Ask) => new Promise<Made>((ok, no) => {
    if (!worker) {
      worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (e: MessageEvent<Made>) => { const w = waiting.get(e.data.key); waiting.delete(e.data.key); w?.ok(e.data); };
      worker.onerror = () => { const all = [...waiting.values()]; waiting.clear(); worker?.terminate(); worker = null; for (const w of all) w.no(new Error('sound maker')); };
    }
    waiting.set(a.key, { ok, no });
    worker.postMessage(a);
  }));

  function buffer(key: string, get: () => Promise<AudioBuffer>): Promise<AudioBuffer> {
    let b = buffers.get(key);
    if (!b) { b = get(); buffers.set(key, b); b.catch(() => buffers.delete(key)); }
    return b;
  }
  const made = async (a: Ask): Promise<AudioBuffer> => {
    const m = await ask(a);
    const b = audio().createBuffer(m.ch.length, m.ch[0].length, m.sr);
    m.ch.forEach((c, i) => b.copyToChannel(c, i));
    return b;
  };
  const loopBuffer = (id: AmbienceId, at: number) => buffer(`${id}/${at}`, async () => {
    const l = AMBIENCE_LOOPS[id][at];
    if (!l.url) return made({ key: `${id}/${at}`, kind: 'loop', id, at, sr: LOOP_SR });
    const r = await fetch(l.url);
    if (!r.ok) throw new Error(`${l.url} ${r.status}`);
    return audio().decodeAudioData(await r.arrayBuffer());
  });
  const effectBuffer = (id: EffectId) => buffer(id, () => made({ key: id, kind: 'effect', id, sr: EFFECT_SR }));

  function ambience(id: AmbienceId, level: number, fadeSec = AMB_FADE) {
    wanted.set(id, level);
    const p = playing.get(id);
    const c = level > 0 || p ? audio() : null;
    if (!c) return;
    if (p) {
      p.level = level;
      p.out.gain.cancelScheduledValues(c.currentTime);
      p.out.gain.setTargetAtTime(loud(level), c.currentTime, Math.max(0.05, (level > 0 ? Math.min(fadeSec, 0.6) : fadeSec) / 4));
      if (level <= 0) { playing.delete(id); for (const s of p.sources) s.stop(c.currentTime + fadeSec * 1.6); }
      return;
    }
    const out = c.createGain();
    out.gain.value = 0;
    out.gain.setTargetAtTime(loud(level), c.currentTime, fadeSec / 4);
    out.connect(amb);
    const now = { out, sources: [] as AudioBufferSourceNode[], level };
    playing.set(id, now);
    AMBIENCE_LOOPS[id].forEach((l, i) => {
      void loopBuffer(id, i).then((b) => {
        if (playing.get(id) !== now) return;
        const s = c.createBufferSource(), g = c.createGain();
        s.buffer = b; s.loop = true; g.gain.value = l.gain;
        s.connect(g).connect(out);
        // not from its first sample: two evenings do not start alike
        s.start(0, Math.random() * b.duration);
        now.sources.push(s);
      }, () => { /* not made: the other loops of this ambience play */ });
    });
  }

  function effect(id: EffectId) {
    const c = audio();
    if (c.state !== 'running') void c.resume().catch(() => {});
    void effectBuffer(id).then((b) => { const s = c.createBufferSource(); s.buffer = b; s.connect(fx); s.start(); }, () => {});
  }

  const list = (what: { ambience: readonly AmbienceId[]; effects: boolean }) => [
    ...(what.effects ? EFFECTS.map((id) => () => effectBuffer(id)) : []),
    ...AMBIENCES.filter((a) => what.ambience.includes(a)).flatMap((id) => AMBIENCE_LOOPS[id].map((_, i) => () => loopBuffer(id, i))),
  ];
  return {
    ambience, effect,
    levels(l) { faders = l; if (!ctx) return; amb.gain.setTargetAtTime(loud(l.ambience), ctx.currentTime, 0.05); fx.gain.setTargetAtTime(loud(l.effects) * EFFECT_PEAK, ctx.currentTime, 0.05); },
    count: (what) => list(what).length,
    async load(what, step) {
      let failed = 0;
      await Promise.all(list(what).map((get) => get().catch(() => { failed++; }).then(step)));
      return { failed };
    },
    wake() { if (ctx && ctx.state !== 'running') void ctx.resume().catch(() => {}); },
    heard() {
      if (!ctx) return 0;
      const x = new Float32Array(meter.fftSize);
      meter.getFloatTimeDomainData(x);
      return Math.sqrt(x.reduce((a, b) => a + b * b, 0) / x.length);
    },
  };
}
