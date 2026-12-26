// Strudel engine inside the sandboxed runtime iframe: live playback, compile-only evaluation,
// chunked offline rendering, level metering and active-hap reporting.
import { rw } from './content/words';
import { getSoundIndex, pure, repl, setPattern as exposeSchedulerPattern, setTime, stack } from '@strudel/core';
import { transpiler } from '@strudel/transpiler';
import { sliderValues } from '@strudel/codemirror';
import {
  connectToDestination, getAudioContext, getLoadedBuffer, getSampleInfo, getSound, getSuperdoughAudioController, loadBuffer, initAudio, resetGlobalEffects,
  samples, setAudioContext, setSuperdoughAudioController, soundMap, superdough, webaudioOutput,
} from '@strudel/webaudio';
import { SuperdoughAudioController } from 'superdough/superdoughoutput.mjs';
// The controller class is only available from superdough's source modules (the dist does not export it),
// and those modules have their own audio-context holder: the orbit effect sends (reverb, delay) create
// their gain nodes from it. It must point at the same context as the dist's, or every hap with
// .room()/.delay() fails to connect in an offline render.
import { setAudioContext as setSourceAudioContext } from 'superdough/audioContext.mjs';
import { clampStrength, createLoopGuard, DARK_HZ, endingNotes, fromProgram, guardLoops, isDrumHit, keyOf, levelGain, loopProgram, midiOf, PLAIN_MIX, seedOf, STRENGTH_DB, surveyBand, themeNotes, tuneSounds, VOICE_DB, VOICE_HZ, VOICE_Q, type LoopGuardError, type SoundPackSet, type Strength, type TableMix } from '@shawarma/shared';
import { installRealmGuards } from './guardRealm';
import { installWorkletLoader, seedWorkletRandom } from './worklets';
import { LIVE_AUDIO_OPTIONS, loadModules, prebake, sliderReads } from '../strudel/setup';
import { DEFAULT_CHUNKING, onsetHaps, planChunks, prerollSamples } from '../audio/chunks';
import { createCeiling } from '../audio/ceiling';
import { codeKey, createLevelChain, LiveLeveller, readMeanSquare, rememberedLevel, rememberLevel, type LevelChain } from '../audio/leveller';
import { installLightSounds } from '../audio/lightSounds';
import { loadSamplesFor, scanWithSamples, type SampleDeps } from '../audio/sampleSlice';
import { playHaps } from '../audio/missing';
import { toErrorInfo } from './errors';
import { createVisuals } from './visuals';
import { soundCatalog, isPitched } from '../sounds/catalog';
import { projectSampleMap, sampleMapUrlOk } from '../sounds/projectSamples';
import { installSongLog } from './songLog';
import { inOrder } from './inOrder';
import { createBarSwap, turnOfBus } from './barSwap';
import { createDeck, notesOf } from './deck';
import { inReach, loadAll, openingSounds, soundsOf, type PreloadDeps } from '../audio/preload';
import type { DeckPlaced, ErrorInfo, Evaluated, Request, RuntimeMessage, SliderInfo, Swapped, WireHap } from './protocol';

type Emit = (m: RuntimeMessage, transfer?: Transferable[]) => void;

export class EngineError extends Error {
  constructor(readonly info: ErrorInfo) { super(info.message); }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// superdough pools some nodes (filters, compressors, supersaw/wavetable sources) in a module-level
// pool that is not keyed by AudioContext, so after switching between the live and offline contexts
// a node from the other (possibly closed) context could be reused and fail to connect. The pool
// holds WeakRefs: make stale nodes look collected so the pool builds a fresh one instead.
let currentContext: BaseAudioContext | null = null;
const deref = WeakRef.prototype.deref;
WeakRef.prototype.deref = function (this: WeakRef<object>) {
  const v = deref.call(this);
  if (v instanceof AudioNode && currentContext && v.context !== currentContext) return undefined;
  return v;
};
const liveContext = () => { const c = getAudioContext(); currentContext = c; return c as AudioContext; };

// Reverb impulse responses: superdough fills them with Math.random() noise, so every render (and
// every chunk's context) would get a different room, and the lowpassed IR arrives asynchronously,
// possibly after an offline render has started. Here the noise is seeded by the room parameters
// (same room, same IR, in every context) and renders wait until every IR has arrived.
let pendingIRs = 0;
const bufferProp = Object.getOwnPropertyDescriptor(ConvolverNode.prototype, 'buffer')!;
Object.defineProperty(ConvolverNode.prototype, 'buffer', {
  configurable: true,
  get() { return bufferProp.get!.call(this); },
  set(v: AudioBuffer | null) { bufferProp.set!.call(this, v); if (pendingIRs > 0) pendingIRs--; },
});
/** Math.random replaced by a PRNG seeded from `key` (FNV-1a + mulberry32). Returns the restore function. */
function seedRandom(key: string): () => void {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  let a = h >>> 0;
  const random = Math.random;
  Math.random = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return () => { Math.random = random; };
}
function seeded<T>(params: unknown[], fn: () => T): T {
  const restore = seedRandom(JSON.stringify(params.map((p) => (typeof p === 'object' ? null : p))));
  try { return fn(); } finally { restore(); }
}
const reverbProto = BaseAudioContext.prototype as unknown as { createReverb(...a: unknown[]): ConvolverNode & { generate(...a: unknown[]): void } };
const createReverb = reverbProto.createReverb;
reverbProto.createReverb = function (this: BaseAudioContext, ...args: unknown[]) {
  pendingIRs++;
  const node = seeded(args, () => createReverb.apply(this, args));
  const generate = node.generate;
  node.generate = (...g: unknown[]) => { pendingIRs++; seeded(g, () => generate(...g)); };
  return node;
};
// Worklet processors draw random numbers too (supersaw/wavetable voice phases, on a voice's first block): in
// offline renders they are seeded by the frame (seededRandom.worklet.js), so chunks match a single pass.
const RENDER_QUANTUM = 128;
// every worklet module (superdough's effects, the seeded random) loads from this site, never a data: URL
installWorkletLoader();

const sampleDeps: SampleDeps = { getSound, getSampleInfo, getLoadedBuffer, loadBuffer: (url, label) => loadBuffer(url, getAudioContext(), label) };

async function irsReady(timeoutMs = 10_000) {
  const until = Date.now() + timeoutMs;
  while (pendingIRs > 0 && Date.now() < until) await sleep(5);
  if (pendingIRs > 0) throw new Error('reverb impulse responses were not ready in time');
}


/** What a note plays: its pitch (null: a drum hit or a sound with none), its sound, how strong. */
function factsOf(value: unknown): [number | null, string, number] {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const sound = typeof v.s === 'string' ? v.s.slice(0, 200) : '';
  const midi = isDrumHit(v) ? null : midiOf(v);
  return [midi !== null && Number.isFinite(midi) ? midi : null, sound, typeof v.velocity === 'number' && Number.isFinite(v.velocity) ? v.velocity : 1];
}

export function createEngine(emit: Emit, ui: { showUnlock(onClick: () => Promise<boolean>): void; hideUnlock(): void; setPrime(onTap: ((x: number, y: number) => void) | null): void; visuals: HTMLElement }, packs: SoundPackSet = 'all', packsUrl: string | null = null, originals = false) {
  const visuals = createVisuals(ui.visuals, (height) => emit({ type: 'visuals', height }));
  installSongLog(emit);
  // the light copies of the recordings, before the first sound is asked for (audio/lightSounds.ts)
  const light = originals ? null : installLightSounds(packsUrl, location.origin);
  const ready = (async () => { await loadModules(); await prebake(packs, packsUrl); })();
  /** Re-sent on every (re)connect so a late parent still learns it. */
  const announceReady = () => { void ready.then(() => { emit({ type: 'ready' }); visuals.resend(); }, () => {}); };
  let audioInitFor: BaseAudioContext | null = null;
  let started = false;

  /** Live AudioContext running with worklets loaded; asks for a click inside the runtime if autoplay is refused. */
  async function ensureAudio() {
    const ctx = liveContext();
    if (audioInitFor !== ctx) { await initAudio(LIVE_AUDIO_OPTIONS); audioInitFor = ctx; await applySink(ctx).catch(() => {}); }
    if (ctx.state !== 'running') await Promise.race([ctx.resume(), sleep(1000)]);
    if (ctx.state === 'running') return;
    emit({ type: 'audioBlocked' });
    const unlocked = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 60_000);
      ui.showUnlock(async () => {
        await ctx.resume().catch(() => {});
        if (ctx.state !== 'running') return false;
        clearTimeout(timer); resolve(true); return true;
      });
    });
    ui.hideUnlock();
    if (!unlocked) throw new Error(rw().soundStayedOff);
    emit({ type: 'audioUnlocked' });
  }

  // ---- audio output device (AudioContext.setSinkId; Chrome/Edge 110+) ----
  let sink: { deviceId: string; label?: string } = { deviceId: '' };
  async function applySink(ctx: AudioContext) {
    const c = ctx as AudioContext & { setSinkId?(id: string): Promise<void>; sinkId?: unknown };
    if (typeof c.setSinkId !== 'function') {
      throw new Error(rw().noSinkId);
    }
    if (c.sinkId === sink.deviceId) return;
    try {
      await c.setSinkId(sink.deviceId);
    } catch (e) {
      // device ids are per origin, and this frame has its own: fall back to the device with the same name
      const label = sink.label;
      const devices = label ? await navigator.mediaDevices?.enumerateDevices().catch(() => []) ?? [] : [];
      const match = devices.find((d) => d.kind === 'audiooutput' && d.label === label);
      if (!match) throw new Error(rw().sinkFailed(label ?? '', String((e as Error)?.message ?? e)));
      await c.setSinkId(match.deviceId);
    }
  }

  // The compile-only repl is created first so the live repl's trigger/cps hooks (global in
  // @strudel/core's schedulerState) win. Compile evaluations never touch the live repl's pattern,
  // cps, hush/pPatterns or state; the few globals they do touch are restored in restoreGlobals().
  // Every loop of every evaluated song is guarded (see shared/src/loopGuard.ts): a loop that runs for
  // more than LOOP_BUDGET_MS throws, live playback stops and the error is shown, so an endless loop
  // cannot spin this thread (and, in a browser without site isolation, freeze the app). The guard is a
  // non-writable global with a random name the song cannot know when it is written.
  const LOOP_BUDGET_MS = 500;
  const guardName = `__shawarmaLoop${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
  const onLoopTrip = (e: LoopGuardError) => {
    // stop after the throw unwinds (it may be inside a scheduler tick); the next tick must not loop again
    setTimeout(() => {
      if (!started) return;
      live.scheduler.stop();
      emit({ type: 'error', error: { message: e.message } });
    }, 0);
  };
  const loopGuard = createLoopGuard({ budgetMs: LOOP_BUDGET_MS, onTrip: onLoopTrip });
  Object.defineProperty(globalThis, guardName, { value: loopGuard, writable: false, configurable: false });
  // code built at runtime (eval, Function & co., string timers) is guarded too; promise chains count
  installRealmGuards(guardName, loopGuard);
  const guardedTranspiler = (code: string, options?: object) => {
    const r = transpiler(code, options);
    return { ...r, output: guardLoops(r.output, guardName) };
  };
  /**
   * Scheduler watchdog for work outside song loops (e.g. a pattern far too dense for one query): a live
   * query that took longer than SLOW_QUERY_MS stops playback with an error instead of stalling again on
   * every tick.
   */
  const SLOW_QUERY_MS = 250;
  const now = performance.now.bind(performance);
  const watchQueries = (pattern: any) => {
    if (!pattern || pattern.__watched) return;
    const query = pattern.queryArc;
    Object.defineProperty(pattern, '__watched', { value: true });
    pattern.queryArc = function (...args: unknown[]) {
      const t0 = now();
      try { return query.apply(this, args); } finally {
        const took = now() - t0;
        if (took > SLOW_QUERY_MS && started && live.scheduler.pattern === pattern) {
          setTimeout(() => {
            if (!started) return;
            live.scheduler.stop();
            emit({ type: 'error', error: { message: rw().tooHeavy(Math.round(took)) } });
          }, 0);
        }
      }
    };
  };
  const compiler = repl({ defaultOutput: async () => {}, getTime: () => 0, transpiler: guardedTranspiler });
  const live = repl({
    defaultOutput: webaudioOutput,
    getTime: () => getAudioContext().currentTime,
    transpiler: guardedTranspiler,
    beforeEval: async () => { await ready; await ensureAudio(); routeVolume(); visuals.beforeLiveEval(); },
    // every pattern about to play passes here: a board's scene or a reply's parts are put on their bar line (one
    // helper, runtime/barSwap.ts); anything else plays as it is and ends the board's scene
    editPattern: (pat: any) => editPattern(pat),
    onToggle: (s: boolean) => {
      started = s;
      if (s || !deckOn) levelToggle(s);
      if (!s) barSwap.reset();
      visuals.onToggle(s, live.scheduler);
      // the table takes over from a track: what plays goes on, for the page
      if (s || !deckOn) emit({ type: s ? 'started' : 'stopped' });
      if (s) startHapLoop(); else stopHapLoop();
    },
  });

  const restoreGlobals = () => {
    setTime(() => live.scheduler.now());
    if (live.scheduler.pattern) exposeSchedulerPattern(live.scheduler.pattern);
  };

  /** Compiles without sound. Slider values are restored by the returned `done()` (after a render). */
  let compiling: Promise<unknown> = Promise.resolve();
  function compile(code: string) {
    // one at a time: the compiler keeps the last pattern (the table's requests do not wait in the queue)
    const next = compiling.then(() => compileOne(code), () => compileOne(code));
    compiling = next.catch(() => {});
    return next;
  }
  async function compileOne(code: string) {
    await ready;
    const sliders = { ...sliderValues };
    compiler.scheduler.setCps(0.5);
    await visuals.whileCompiling(() => compiler.evaluate(code, false));
    restoreGlobals();
    const done = () => { for (const k of Object.keys(sliderValues)) delete sliderValues[k]; Object.assign(sliderValues, sliders); };
    const err = compiler.state.evalError;
    if (err) { done(); throw new EngineError(toErrorInfo(err)); }
    return { pattern: compiler.state.pattern, cps: Number(compiler.scheduler.cps), done };
  }

  // ---- one bar-line swap (runtime/barSwap.ts) for a reply's parts joining ----
  // While something plays, the pattern handed to the scheduler is "what plays now, up to bar line B" stacked with "the
  // new code from B on", on audio buses of its own; at B what went out fades to silence: on the beat, no gap, no click.
  /** A swap loads the sounds of the new code's first two bars first, waiting at most 3 s for them (then it goes ahead). */
  const SWAP_PRELOAD_CYCLES = 2;
  const SWAP_PRELOAD_WAIT_MS = 3000;
  const barSwap = createBarSwap({
    scheduler: () => live.scheduler,
    playing: () => started,
    context: () => getAudioContext() as AudioContext,
    buses: () => ((getSuperdoughAudioController() as any).nodes ?? {}) as Record<string, { output?: GainNode }>,
    stack,
    tempo: (cps, at) => (pure({ cps }) as any).filterHaps((h: any) => Number(h.whole.begin.valueOf()) === at).onTrigger(() => {}, true),
  });
  /** The pattern the scheduler gets (the repl's editPattern): a track plays now, so the table's scene is over. */
  function editPattern(pat: any) {
    if (deckOn) endDeck(0.3);
    if (mix !== PLAIN_MIX) { mix = PLAIN_MIX; applyMix(); }
    return barSwap.edit(pat);
  }

  // first sound fast: new code at the next bar line of what plays, what played fading out. Its sounds are loaded
  // first (what plays keeps playing meanwhile): a sample still loading when its first note is due is dropped by
  // superdough, a hole after the fade (fastSound.spec.ts). From its own start (`restart`), or from where the clock is.
  async function swap(code: string, restart: boolean): Promise<Swapped> {
    if (started) {
      try {
        const { pattern, done } = await compile(code);
        done();
        const from = restart ? 0 : Number(live.scheduler.now()) || 0;
        await loadSamplesFor(pattern, from, from + SWAP_PRELOAD_CYCLES, sampleDeps, SWAP_PRELOAD_WAIT_MS);
      } catch { /* the code does not compile: the evaluation below reports it */ }
    }
    barSwap.ask(restart);
    try {
      const ev = await play(code);
      return { ...ev, ...barSwap.place() };
    } finally { barSwap.done(); }
  }

  // ---- the game table (runtime/deck.ts): scenes that run on, on their own time ----
  let deckOn = false;
  let mix: TableMix = PLAIN_MIX;
  let deckStrength: Strength = 3;
  /** The last scene asked for: one still loading gives way to it. */
  let deckTurn = 0;
  let deckTimer: ReturnType<typeof setInterval> | undefined;
  const nodesOf = (turn: number): GainNode[] => Object.entries(((getSuperdoughAudioController() as any).nodes ?? {}) as Record<string, { output?: GainNode }>)
    .flatMap(([key, bus]) => (turnOfBus(Number(key)) === turn && bus?.output?.gain ? [bus.output] : []));
  const deck = createDeck({
    now: () => getAudioContext().currentTime,
    latency: () => { const c = getAudioContext() as AudioContext; return c.outputLatency || c.baseLatency || 0; },
    epoch: () => Date.now(),
    hidden: () => document.hidden,
    sound: (written, at, sec, cps, cycle) => {
      const value = inReach(written, noSuchPitch, preload);
      if (mix.drumsOff && isDrumHit(value)) return;
      // (superdough gives a promise, or throws at once for a sound it does not know: that note stays silent)
      try { void Promise.resolve(superdough(value, at, sec, cps, cycle)).catch(() => {}); } catch { /* silent */ }
      deckHaps.push({ begin: at, end: at + sec, locs: [], value: wireValue(value) });
    },
    fade: (out, into, at, sec) => {
      if (into !== null) for (const n of nodesOf(into)) { n.gain.cancelScheduledValues(0); n.gain.setValueAtTime(1, getAudioContext().currentTime); }
      if (out !== null) for (const n of nodesOf(out)) { n.gain.cancelScheduledValues(at); n.gain.setValueAtTime(n.gain.value, at); n.gain.linearRampToValueAtTime(0, at + Math.max(0.02, sec)); }
    },
    changed: (s) => emit({ type: 'deck', ...s }),
  });
  let deckHaps: WireHap[] = [];
  const preload: PreloadDeps = {
    ...sampleDeps,
    loadFont: async (font, midi) => { await light?.ready(font, midi); const { getFontBufferSource } = await import('@strudel/soundfonts'); await getFontBufferSource(font, { note: midi }, getAudioContext()); },
    indexOf: (n, count) => getSoundIndex(n, count),
  };
  const loadedSounds = new Set<string>();
  /** Pitches an instrument does not have, asked for by the table's octave moves. */
  const noSuchPitch = new Set<string>();
  const NO_BAND = surveyBand([], 0);
  /** Scenes compiled in this document, so a tap on one again needs no work. */
  const compiled = new Map<string, { pat: any; cps: number }>();
  async function sceneOf(code: string) {
    let c = compiled.get(code);
    if (!c) {
      const { pattern, cps, done } = await compile(code);
      done();
      c = { pat: pattern, cps };
      compiled.set(code, c);
      if (compiled.size > 40) compiled.delete(compiled.keys().next().value!);
    }
    return c;
  }
  /** The sounds of a scene's first `bars` that are not loaded yet. */
  const wantedBy = (pat: any, bars: number) => { const notes = notesOf(pat, 0, bars); return soundsOf(notes, surveyBand(notes, 0), preload, loadedSounds); };
  const openingOf = (pat: any, strength: number, bars = 2) => openingSounds(notesOf(pat, 0, bars), strength, preload, loadedSounds);
  function deckLoop(on: boolean) {
    clearInterval(deckTimer);
    deckTimer = undefined;
    if (!on) return;
    let slow = 0;
    deckTimer = setInterval(() => {
      const t0 = now();
      try { deck.tick(); } catch (e) { endDeck(0.1); emit({ type: 'error', error: toErrorInfo(e) }); return; }
      const took = now() - t0;
      // a pattern far too heavy for this device would stall every tick: stop, as the scheduler's watchdog does
      slow = took > SLOW_QUERY_MS ? slow + 1 : 0;
      if (slow > 3) { endDeck(0.1); emit({ type: 'error', error: { message: rw().tooHeavy(Math.round(took)) } }); return; }
      if (!deck.busy()) { deckLoop(false); return; }
      // what is heard now, for the page's picture and the checks
      const at = getAudioContext().currentTime;
      const haps = deckHaps.filter((h) => h.begin <= at);
      deckHaps = deckHaps.filter((h) => h.begin > at);
      const c = deck.current();
      if (haps.length) emit({ type: 'activeHaps', time: c?.bar ?? 0, haps: haps.slice(0, 64) });
    }, 50);
  }
  document.addEventListener('visibilitychange', () => { if (deck.busy()) deck.tick(); });
  function endDeck(fadeSec: number) {
    deckTurn++;
    if (!deckOn) return;
    deckOn = false;
    deckHaps = [];
    deck.stop(fadeSec);
    // (a track that takes over has its own notices)
    if (!started) { levelToggle(false); emit({ type: 'stopped' }); }
  }
  /** Changes of the level that wait for their bar line; a later wish drops the ones before it. */
  let levelWaits: ReturnType<typeof setTimeout>[] = [];
  /**
   * The level of a scene at a strength, from `atSec` on: what it had last time, else a guess from the strength before.
   * `heardAs`: how loud it is meant to be (an ending is as loud as a fight, though the scene after it is calm).
   */
  function deckLevel(code: string, strength: Strength, was: Strength | null, atSec: number, heardAs: Strength = strength, more = false) {
    if (!more) { for (const t of levelWaits) clearTimeout(t); levelWaits = []; }
    const key = `${codeKey(code)}:${heardAs === strength ? strength : 'end'}`;
    levelWaits.push(setTimeout(() => {
      if (!deckOn) return;
      deckStrength = heardAs;
      const guess = rememberedLevel(key) ?? (was === null ? undefined : lastLevelDb - (strength - was) * 1.5);
      levelKey = key;
      if (guess !== undefined) rememberLevel(key, guess);
      levelToggle(true);
      applyMix();
    }, Math.max(0, atSec * 1000)));
  }
  let deckCode = '';
  async function playDeck(req: Extract<Request, { type: 'deck' }>): Promise<DeckPlaced | null> {
    const mine = ++deckTurn;
    await ready;
    await ensureAudio();
    const c = await sceneOf(req.code);
    // its first sounds, so its first bar is whole; a scene that plays goes on meanwhile. From silence somebody waits:
    // only bar 1 is waited for, and what is late then joins at its next note
    await loadAll(openingOf(c.pat, clampStrength(req.strength), deckOn ? 2 : 1), loadedSounds, deckOn ? 4000 : 1200, 8, noSuchPitch);
    if (mine !== deckTurn) return null;
    tableOn = true;
    const first = !deckOn;
    const strength = clampStrength(req.strength);
    deckOn = true;
    if (started) live.scheduler.stop();
    routeVolume();
    const cps = req.cpm !== undefined && Number.isFinite(req.cpm) ? Math.min(3, Math.max(0.05, req.cpm / 60)) : c.cps;
    const p = deck.play({ id: req.id, pat: c.pat, cps, seed: seedOf(req.id), strength }, {
      ...(req.startMs !== undefined ? { startMs: req.startMs } : {}), ...(req.strengths ? { strengths: req.strengths.map((s) => ({ bar: s.bar, strength: clampStrength(s.strength) })) } : {}),
    });
    deckCode = req.code;
    deckLevel(req.code, strength, null, p.at - getAudioContext().currentTime);
    deckLoop(true);
    if (first) emit({ type: 'started' });
    // the rest of its sounds, while it plays: bar 2 as it opens first
    void loadAll(openingOf(c.pat, strength), loadedSounds, Infinity, 8, noSuchPitch).then(() => loadAll(wantedBy(c.pat, 64), loadedSounds, Infinity, 8, noSuchPitch));
    return { atMs: p.atMs, fadeSec: p.fadeSec, cps };
  }

  // ---- a track's sounds, loaded before their notes are due ----
  // superdough loads a recording when its first note is due and drops that note when it comes late. So while a track
  // plays, its sounds are loaded in the order they are heard, up to LOAD_AHEAD_CYCLES ahead of the clock; nothing waits for them.
  const LOAD_AHEAD_CYCLES = 8;
  let loadTurn = 0;
  async function loadAhead(pat: any) {
    const mine = ++loadTurn;
    const failed = new Set<string>();
    let at = 0;
    while (mine === loadTurn && started && live.scheduler.pattern === pat) {
      const clock = Math.floor(Number(live.scheduler.now()) || 0);
      at = Math.max(at, clock, 0);
      if (at > clock + LOAD_AHEAD_CYCLES) { await sleep(500); continue; }
      let wanted;
      try { wanted = soundsOf(notesOf(pat, at, at + 1), NO_BAND, preload, loadedSounds).filter((w) => !failed.has(w.key)); } catch { return; }
      if (wanted.length) for (const key of (await loadAll(wanted, loadedSounds)).failed) failed.add(key);
      else await sleep(0);
      at++;
    }
  }

  // a tempo set by a slider (setcpm(slider(…))): which slider, and the tempo per unit of its value
  let tempoSlider: { id: string; perUnit: number } | null = null;

  async function play(code: string): Promise<Evaluated> {
    levelKey = codeKey(code);
    sliderReads.reads.length = 0;
    sliderReads.tracking = true;
    try { await live.evaluate(code, true); } finally { sliderReads.tracking = false; }
    const read = sliderReads.reads.at(-1);
    const cpsNow = barSwap.cps();
    tempoSlider = read && read.value !== 0 && Number.isFinite(cpsNow) ? { id: read.id, perUnit: cpsNow / read.value } : null;
    const err = live.state.evalError;
    if (err) {
      const info = toErrorInfo(err);
      emit({ type: 'error', error: info });
      throw new EngineError(info);
    }
    watchQueries(live.scheduler.pattern);
    void loadAhead(live.scheduler.pattern);
    const widgets = (live.state.widgets ?? []) as Array<SliderInfo & { type: string; to: number }>;
    visuals.afterLiveEval(widgets, live.state.pattern, live.scheduler);
    return {
      code,
      miniLocations: (live.state.miniLocations ?? []).map(([a, b]: number[]) => [a, b] as [number, number]),
      sliders: widgets.filter((w) => w.type === 'slider').map(({ from, to, value, min, max, step }) => ({ from, to, value: String(value), min, max, step })),
      cps: cpsNow,
    };
  }

  // ---- active haps (highlighting + playback verification) ----
  let hapTimer: ReturnType<typeof setInterval> | undefined;
  let lastQuery = 0;
  const wireValue = (v: unknown): WireHap['value'] => {
    if (typeof v !== 'object' || v === null) return { value: v as string | number };
    const out: WireHap['value'] = {};
    for (const [k, x] of Object.entries(v)) if (typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean') out[k] = x;
    return out;
  };
  function startHapLoop() {
    stopHapLoop();
    lastQuery = live.scheduler.now();
    hapTimer = setInterval(() => {
      const pat = live.scheduler.pattern;
      if (!started || !pat) return;
      const t = live.scheduler.now();
      try {
        const from = Math.max(lastQuery, t - 0.1);
        lastQuery = t;
        // the scheduler starts every run at cycle 0 (playFrom/loop shift the song so the section begins
        // there) and only triggers onsets from there on: a hap that began before 0 never sounded, so it
        // is not reported (neither as an onset nor as still active)
        const haps = pat.queryArc(Math.max(0, from), t + 1e-3)
          .filter((h: any) => h.whole && h.whole.begin.valueOf() >= 0 && (h.hasOnset() || h.isActive(t)));
        emit({
          type: 'activeHaps',
          time: t,
          haps: haps.slice(0, 256).map((h: any): WireHap => ({
            begin: h.whole.begin.valueOf(),
            end: h.whole.end.valueOf(),
            locs: (h.context?.locations ?? []).map((l: { start: number; end: number }) => [l.start, l.end] as [number, number]),
            value: wireValue(h.value),
          })),
        });
      } catch { /* a query error is the song's problem; the scheduler reports it */ }
    }, 33);
  }
  function stopHapLoop() {
    clearInterval(hapTimer);
    hapTimer = undefined;
    emit({ type: 'activeHaps', time: 0, haps: [] });
  }

  // ---- listening volume: superdough's output -> ceiling -> this gain -> the speakers ---- After the level meter's
  // tap. Squared, so the slider's middle sounds like half as loud. superdough rebuilds its output on Stop, so the
  // route is checked again before every play. The ceiling (audio/ceiling.ts) comes first: a loud track never clips, at
  // any volume; offline renders get the same ceiling (renderRange).
  let volume = 1;
  // The table's mix sits after the level gain and the limiter, before the ceiling: low-pass (Darker) -> a dip where
  // voices are -> level, so nothing it does can clip or be undone by the limiter. In the path only once the table was
  // used in this document; with everything off the low-pass is wide open and the level is the track's own.
  let master: { ctx: AudioContext; node: GainNode; input: AudioNode; from: AudioNode | null; via: AudioNode | null; table: { lp: BiquadFilterNode; dip: BiquadFilterNode; level: GainNode } | null; level: LevelChain; tapFrom: AudioNode | null; ceilingIn: AudioNode } | null = null;
  let tableOn = false;
  function applyMix() {
    const b = master?.table;
    if (!b || !master) return;
    const now = master.ctx.currentTime;
    b.lp.frequency.setTargetAtTime(mix.dark ? DARK_HZ : master.ctx.sampleRate / 2, now, 0.08);
    b.dip.gain.setTargetAtTime(mix.voice ? VOICE_DB : 0, now, 0.15);
    // a track plays at its own level; a scene at the table's, with its strength
    b.level.gain.setTargetAtTime(deckOn ? levelGain(mix.level) * 10 ** (STRENGTH_DB[deckStrength] / 20) : 1, now, 0.12);
  }
  function routeVolume() {
    const ctx = currentContext;
    if (!ctx || ctx instanceof OfflineAudioContext || rendering) return;
    let from: AudioNode | null = null;
    try { from = getSuperdoughAudioController().output.destinationGain as AudioNode | null; } catch { return; }
    if (!from) return;
    let m = master;
    if (!m || m.ctx !== ctx) {
      const node = ctx.createGain();
      node.connect(ctx.destination);
      const ceiling = createCeiling(ctx);
      ceiling.output.connect(node);
      // the level gain and the limiter come before the ceiling (audio/leveller.ts): the ceiling is the last safety only
      const level = createLevelChain(ctx);
      level.output.connect(ceiling.input);
      level.input.gain.value = 10 ** (lastLevelDb / 20);
      m = master = { ctx: ctx as AudioContext, node, input: level.input, from: null, via: null, table: null, level, tapFrom: null, ceilingIn: ceiling.input };
      if (import.meta.env.DEV) (globalThis as any).__levelNode = level.input;   // e2e: the level the track is played at
      if (import.meta.env.DEV) (globalThis as any).__volumeNode = node;   // e2e: measures what reaches the speakers
    }
    m.node.gain.setTargetAtTime(volume * volume, ctx.currentTime, 0.015);
    if (tableOn && !m.table) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = Math.SQRT1_2;
      lp.frequency.value = ctx.sampleRate / 2;
      const dip = ctx.createBiquadFilter();
      dip.type = 'peaking';
      dip.frequency.value = VOICE_HZ;
      dip.Q.value = VOICE_Q;
      dip.gain.value = 0;
      const level = ctx.createGain();
      lp.connect(dip).connect(level);
      m.level.output.disconnect();
      m.level.output.connect(lp);
      level.connect(m.ceilingIn);
      m.table = { lp, dip, level };
      applyMix();
    }
    const via: AudioNode = m.input;
    if (m.from === from && m.via === via) return;
    try { from.disconnect(ctx.destination); } catch { /* not connected there */ }
    if (m.from === from && m.via) { try { from.disconnect(m.via); } catch { /* not connected there */ } }
    from.connect(via);
    m.from = from;
    m.via = via;
    // the level is measured on superdough's own output, before the table's mix (its level stays audible)
    if (m.tapFrom !== from) { from.connect(m.level.tap); m.tapFrom = from; }
  }

  // ---- the level: measured while the track plays, the gain follows (audio/leveller.ts) ----
  let levelKey = '';
  let lastLevelDb = 0;
  let leveller: LiveLeveller | null = null;
  let levelTimer: ReturnType<typeof setInterval> | undefined;
  const levelBuf = new Float32Array(2048);
  function levelToggle(on: boolean) {
    clearInterval(levelTimer);
    levelTimer = undefined;
    if (!on) { if (leveller && levelKey) rememberLevel(levelKey, leveller.gainDb()); leveller = null; return; }
    lastLevelDb = rememberedLevel(levelKey) ?? lastLevelDb;
    leveller = new LiveLeveller(lastLevelDb);
    const m = master;
    if (m && m.ctx === currentContext) m.level.setGainDb(lastLevelDb, m.ctx.currentTime);
    let at = performance.now();
    levelTimer = setInterval(() => {
      const mm = master;
      if (!leveller || !mm || mm.ctx !== currentContext || mm.ctx.state !== 'running') return;
      const now = performance.now();
      leveller.feed(readMeanSquare(mm.level.analysers, levelBuf), (now - at) / 1000);
      at = now;
      const db = leveller.gainDb();
      if (Math.abs(db - lastLevelDb) >= 0.25) { lastLevelDb = db; mm.level.setGainDb(db, mm.ctx.currentTime); if (levelKey) rememberLevel(levelKey, db); }
    }, 100);
  }

  // ---- level meter: master output -> splitter -> one analyser per output channel ----
  let levelsOn = false;
  let tap: { from: AudioNode; analysers: AnalyserNode[]; buf: Float32Array<ArrayBuffer> } | null = null;
  let lastPeak = 0;
  const ensureTap = () => {
    const ctx = currentContext;
    if (!ctx || ctx instanceof OfflineAudioContext || ctx.state !== 'running') return null;
    const from = getSuperdoughAudioController().output.destinationGain as AudioNode | null;
    if (!from) return null;
    if (tap?.from === from) return tap;
    // as many channels as the output really has (a muted/headless device can be mono)
    const n = Math.max(1, Math.min(2, ctx.destination.channelCount));
    const split = ctx.createChannelSplitter(n);
    from.connect(split);
    const analysers = Array.from({ length: n }, (_, ch) => {
      const a = ctx.createAnalyser();
      a.fftSize = 2048;
      split.connect(a, ch);
      return a;
    });
    tap = { from, analysers, buf: new Float32Array(2048) };
    return tap;
  };
  setInterval(() => {
    if (!levelsOn) return;
    const t = ensureTap();
    if (!t) return;
    const peak: number[] = [], rms: number[] = [];
    for (const a of t.analysers) {
      a.getFloatTimeDomainData(t.buf);
      let p = 0, s = 0;
      for (let i = 0; i < t.buf.length; i++) { const x = t.buf[i]; const ax = Math.abs(x); if (ax > p) p = ax; s += x * x; }
      peak.push(p); rms.push(Math.sqrt(s / t.buf.length));
    }
    const top = Math.max(...peak);
    if (!started && top === 0 && lastPeak === 0) return; // idle: nothing new to report
    lastPeak = top;
    emit({ type: 'levels', peak, rms });
  }, 50);

  // ---- offline render, chunked ----
  async function renderRange(req: Extract<Request, { type: 'renderRange' }>, onChunk: (index: number, channels: Float32Array[], startSample: number) => Promise<void>) {
    live.scheduler.stop(); // live haps must not leak into the offline context
    const { pattern, cps: compiledCps, done } = await compile(req.code);
    const cps = req.cps ?? compiledCps;
    const sr = req.sampleRate;
    const chunking = { ...DEFAULT_CHUNKING, ...req.chunking };
    // seams where nothing older than the pre-roll cap still rings (one pass over the song's onsets)
    const { grid, sliceSec } = await scanWithSamples(pattern, req.begin, req.end, cps, chunking, sampleDeps);
    const plans = planChunks(req.begin, req.end, cps, sr, grid, chunking);
    const missing = new Set<string>();
    try {
      const liveCtx = getAudioContext();
      if (liveCtx.state !== 'closed') await liveCtx.close();
      tap = null;
      for (let k = 0; k < plans.length; k++) {
        const p = plans[k];
        // pre-roll (bounded by the seam choice): everything still ringing at the chunk start is replayed
        // the context starts on a render-quantum boundary of the single pass (128 frames), so worklet
        // voices, which start on quantum boundaries, start on the same frames in both
        const ctxStart = Math.floor((p.startSample - prerollSamples(pattern, p.c0, p.startSample, req.begin, cps, sr, chunking.maxPrerollSec, sliceSec)) / RENDER_QUANTUM) * RENDER_QUANTUM;
        const pre = p.startSample - ctxStart;
        const ctxBegin = req.begin + (ctxStart / sr) * cps; // cycle at this context's time 0
        const haps = onsetHaps(pattern, Math.max(req.begin, ctxBegin), p.c1, cps);
        const ctx = new OfflineAudioContext(2, pre + p.length, sr);
        currentContext = ctx;
        setAudioContext(ctx);
        setSourceAudioContext(ctx);
        setSuperdoughAudioController(new SuperdoughAudioController(ctx));
        await initAudio({ maxPolyphony: 1024, multiChannelOrbits: false });
        // No ceiling here: the render stays raw float, peaks over full scale included, and whoever takes it levels it to -14
        // LUFS and limits its peaks in one exact pass (the server for downloads and the render worker, video/sound.ts for a
        // video made on the device). A ceiling here bent 6% of a loud track's samples first.
        await seedWorkletRandom(ctx, ctxStart);
        pendingIRs = 0;
        // randomness drawn while a hap is set up (e.g. crackle noise) is seeded by that hap, so it is the
        // same whichever context (chunk or single pass) plays it
        const play = async (v: any, t: number, d: number, c: number, hap: any) => {
          const restore = seedRandom(`${hap.whole.begin.toFraction?.() ?? hap.whole.begin.valueOf()}|${JSON.stringify(hap.value)}`);
          try { return await superdough(v, t, d, c, t); } finally { restore(); }
        };
        for (const m of await playHaps(haps, play, ctxBegin, cps, req.gainScale)) missing.add(m);
        await irsReady();
        const buf = await ctx.startRendering();
        resetGlobalEffects();
        // keep only the chunk itself (copies, so the context's buffer can go)
        await onChunk(k, [buf.getChannelData(0).slice(pre), buf.getChannelData(1).slice(pre)], p.startSample);
      }
    } finally {
      done();
      setAudioContext(null);
      setSourceAudioContext(null);
      setSuperdoughAudioController(null);
      resetGlobalEffects();
      try { const ctx = liveContext(); await initAudio(LIVE_AUDIO_OPTIONS); audioInitFor = ctx; if (sink.deviceId) await applySink(ctx).catch(() => {}); }
      catch (e) { console.warn('could not restore live audio after render', e); }
    }
    const kinds = { normal: 0, long: 0, single: 0 };
    for (const p of plans) kinds[p.kind]++;
    return { sampleRate: sr, length: plans.reduce((n, p) => n + p.length, 0), chunks: plans.length, kinds, missing: [...missing] };
  }

  // ---- sound browser: list, audition, the project's own samples ----
  let rendering = 0;
  /** Waits for the built-in sounds; a request must not sit behind a slow CDN until the parent's timeout resets the runtime. */
  const soundsReady = () => Promise.race([
    ready,
    sleep(15_000).then(() => { throw new EngineError({ message: rw().stillLoading }); }),
  ]);
  type Voice = { node?: AudioNode; stop?(t: number): void };
  let voice: Voice | undefined;
  /**
   * Stop means silence now: the scheduler stops, and every voice already sounding (the notes scheduled ahead,
   * reverb and delay tails) is cut by rebuilding superdough's output graph. The next play builds fresh buses.
   */
  function hardStop() {
    deckTurn++;
    if (deckOn) { deckOn = false; deckHaps = []; deck.clear(); deckLoop(false); if (!started) { levelToggle(false); emit({ type: 'stopped' }); } }
    live.scheduler.stop();
    stopAudition();
    // an export swaps superdough onto its offline context meanwhile: never reset that one
    if (rendering) return;
    try { getSuperdoughAudioController().reset(); } catch { /* no audio yet */ }
    master = master && { ...master, from: null };   // the rebuilt output is routed on the next play
  }

  function stopAudition() {
    const v = voice;
    voice = undefined;
    if (!v) return;
    try { v.stop?.(getAudioContext().currentTime + 0.01); } catch { /* already ended */ }
    setTimeout(() => { try { v.node?.disconnect(); } catch { /* gone */ } }, 120);
  }
  async function audition(name: string, n = 0) {
    if (rendering) throw new EngineError({ message: rw().exportRendering });
    await soundsReady();
    const sound = getSound(name) as { onTrigger(t: number, v: object, onended: () => void, cps?: number): Promise<Voice | undefined>; data?: Record<string, unknown> } | undefined;
    if (!sound) throw new EngineError({ message: rw().noSound(name) });
    // no unlock overlay here (that is for Play): an audition only sounds once the browser allows audio
    const ctx = liveContext();
    if (audioInitFor !== ctx) { await initAudio(LIVE_AUDIO_OPTIONS); audioInitFor = ctx; }
    if (ctx.state !== 'running') await Promise.race([ctx.resume().catch(() => {}), sleep(500)]);
    if (ctx.state !== 'running') throw new EngineError({ message: rw().notAllowed });
    stopAudition();
    routeVolume();   // the sound browser plays at the listening volume too
    const params = { s: name, n: Math.max(0, Math.floor(n)), clip: 1, sustain: 1, release: 0.3, duration: 0.5, ...(isPitched(sound.data) ? { note: 48 } : {}) };
    // a sample loads on its first trigger; a trigger whose time passed while loading is dropped, so retry
    for (let attempt = 0; attempt < 10; attempt++) {
      let ref: Voice | undefined;
      ref = await sound.onTrigger(ctx.currentTime + 0.05, params, () => { try { ref?.node?.disconnect(); } catch { /* gone */ } }, 0.5);
      if (ref?.node) { connectToDestination(ref.node); voice = ref; return null; }
      await sleep(150);
    }
    throw new EngineError({ message: rw().soundSlow(name) });
  }
  /** The last project's sounds (and the built-in entries they had replaced), undone on the next load. */
  let projectSounds: { names: string[]; replaced: Record<string, unknown> } = { names: [], replaced: {} };
  const loadProjectSamples = inOrder(async (url: string, version?: string) => {
    await soundsReady();
    const next: Record<string, unknown> = { ...soundMap.get() };
    for (const k of projectSounds.names) { if (k in projectSounds.replaced) next[k] = projectSounds.replaced[k]; else delete next[k]; }
    soundMap.set(next);
    projectSounds = { names: [], replaced: {} };
    if (!url) return { names: [] };
    if (!sampleMapUrlOk(url)) throw new EngineError({ message: rw().uploadsFailed });
    const res = await fetch(url, { cache: 'no-store' }).catch(() => null);
    if (!res?.ok) throw new EngineError({ message: res ? rw().uploadsFailedStatus(res.status) : rw().uploadsOffline });
    const map = projectSampleMap(await res.json().catch(() => null), version);
    const current = soundMap.get() as Record<string, unknown>;
    const replaced: Record<string, unknown> = {};
    for (const k of Object.keys(map)) if (current[k]) replaced[k] = current[k];
    await samples(map, new URL('./', url).href, { tag: 'project' });
    projectSounds = { names: Object.keys(map), replaced };
    return { names: projectSounds.names };
  });

  // chunk acknowledgements from the parent (back-pressure: one chunk in flight)
  const acks = new Map<string, { resolve(): void; reject(e: Error): void }>();
  const waitAck = (id: number, index: number) => new Promise<void>((resolve, reject) => acks.set(`${id}:${index}`, { resolve, reject }));

  return {
    announceReady,
    async handle(id: number, req: Request): Promise<unknown> {
      switch (req.type) {
        case 'play': return play(req.code);
        case 'playFrom': return play(fromProgram(req.code, req.startCycle));
        case 'loop': return play(loopProgram(req.code, req.startCycle, req.cycles));
        case 'deck': return playDeck(req);
        case 'deckStrength': {
          const was = deck.current()?.strength ?? null;
          const r = deck.strength(req.strength, req.bar);
          if (r) deckLevel(deckCode, r.strength, was, (r.atMs - Date.now()) / 1000);
          return r;
        }
        case 'deckStop': endDeck(Math.min(20, Math.max(0.05, Number(req.fadeSec) || 0.05))); return null;
        case 'deckMix':
          mix = { level: Number.isFinite(req.level) ? req.level : PLAIN_MIX.level, dark: Boolean(req.dark), drumsOff: Boolean(req.drumsOff), voice: Boolean(req.voice) };
          tableOn = true;
          routeVolume();
          applyMix();
          return null;
        case 'deckTune': {
          const now = deck.current();
          if (!now) return null;
          const key = keyOf(notesOf(now.pat, 0, 8));
          const t = req.tune;
          const { notes, bars } = t.kind === 'ending' ? endingNotes(t.which, key, now.cps) : themeNotes(t.theme, t.form, key, now.cps);
          await loadAll(soundsOf(notes, NO_BAND, preload, loadedSounds), loadedSounds, 2500);
          const at = deck.lay(t.kind, notes, t.kind === 'ending' ? bars : 0, req.bar);
          if (!at) return null;
          // after an ending the scene comes back calm
          if (t.kind === 'ending') { const s = deck.strength(1, at.bar); if (s) { const sec = (at.atMs - Date.now()) / 1000; deckLevel(deckCode, 1, null, sec, 3); deckLevel(deckCode, 1, null, sec + bars / now.cps, 1, true); } }
          return { bar: at.bar, bars, atMs: at.atMs, cps: now.cps };
        }
        case 'deckLoad': {
          const c = await sceneOf(req.code);
          const cps = req.cpm ? req.cpm / 60 : c.cps;
          const wanted = req.opens ? openingOf(c.pat, clampStrength(req.opens)) : [...new Map([...wantedBy(c.pat, 64), ...soundsOf(tuneSounds(keyOf(notesOf(c.pat, 0, 8)), req.themes ?? [], cps), NO_BAND, preload, loadedSounds)].map((w) => [w.key, w])).values()];
          const { failed } = await loadAll(wanted, loadedSounds, Infinity, 8, noSuchPitch);
          return { sounds: wanted.length, failed: failed.length };
        }
        case 'deckFollow': deck.follow(req.startMs); return null;
        case 'deckTogether': deck.together(req.sec); return null;
        case 'swap': return swap(req.code, Boolean(req.restart));
        case 'stop': hardStop(); return null;
        // silence now, and where it was (the cycle since this run began): the app plays on from there. Strudel's own
        // pause is no use: its clock runs on through the pause when started again, so the track would jump ahead
        case 'pause': { const cycle = started ? Number(live.scheduler.now()) : 0; hardStop(); return { cycle: Number.isFinite(cycle) ? Math.max(0, cycle) : 0 }; }
        case 'check': { const { cps, done } = await compile(req.code); done(); return { cps }; }
        case 'notes': case 'noteFacts': {
          const { pattern, cps, done } = await compile(req.code);
          try {
            const haps = pattern.queryArc(req.begin, req.end).filter((h: any) => h.whole && h.hasOnset() && h.whole.begin.valueOf() >= req.begin);
            return {
              cps,
              notes: haps.slice(0, 20000).map((h: any) => [h.whole.begin.valueOf(), h.whole.end.valueOf(),
                (h.context?.locations ?? []).map((l: { start: number; end: number }) => [l.start, l.end]),
                ...(req.type === 'noteFacts' ? factsOf(h.value) : [])]),
            };
          } finally { done(); }
        }
        case 'renderRange':
          rendering++;
          stopAudition();
          return renderRange(req, async (index, channels, startSample) => {
            const acked = req.ack ? waitAck(id, index) : Promise.resolve();
            emit({ type: 'renderChunk', id, index, startSample, channels }, channels.map((c) => c.buffer));
            await acked;
          }).finally(() => { rendering--; });
        case 'renderAck': {
          const key = `${req.renderId}:${req.index}`;
          const w = acks.get(key);
          acks.delete(key);
          if (req.abort) w?.reject(new Error(req.abort)); else w?.resolve();
          return null;
        }
        case 'levels': levelsOn = req.enabled; return null;
        case 'setOutput':
          sink = { deviceId: req.deviceId, ...(req.label ? { label: req.label } : {}) };
          await applySink(liveContext());
          return null;
        case 'setVolume':
          volume = Math.min(1, Math.max(0, Number.isFinite(req.volume) ? req.volume : 1));
          routeVolume();
          return null;
        case 'spin': { const t0 = performance.now(); while (performance.now() - t0 < Math.min(1000, req.ms)) { /* isolation probe */ } return null; }
        case 'listSounds': await soundsReady(); return soundCatalog(soundMap.get());
        case 'audition': return audition(req.name, req.n);
        case 'auditionStop': stopAudition(); return null;
        case 'prime':
          // the tap lands in this document, so WebKit lets its audio start (now and for every later context)
          ui.setPrime(req.on ? (x, y) => {
            const ctx = getAudioContext();
            if (ctx instanceof AudioContext && ctx.state !== 'running' && ctx.state !== 'closed') void ctx.resume().catch(() => {});
            emit({ type: 'primed', x, y });
          } : null);
          return null;
        case 'loadSamples': return loadProjectSamples(req.url, req.version);
        case 'slider':
          if (sliderValues[req.id] !== undefined) sliderValues[req.id] = req.value;
          // the tempo follows its slider at once (Strudel reads a tempo only when the song is evaluated)
          if (tempoSlider?.id === req.id && Number.isFinite(req.value)) live.scheduler.setCps(req.value * tempoSlider.perUnit);
          emit({ type: 'slider', id: req.id, value: sliderValues[req.id] ?? req.value });
          return null;
      }
    },
    /** Requests that must not wait behind a long render. */
    isImmediate: (req: Request) => req.type === 'spin' || req.type === 'stop' || req.type === 'pause' || req.type === 'slider' || req.type === 'levels' || req.type === 'renderAck' || req.type === 'setVolume' || req.type === 'deck' || req.type === 'deckStrength' || req.type === 'deckStop' || req.type === 'deckTune' || req.type === 'deckMix' || req.type === 'deckFollow' || req.type === 'deckTogether'
      // the sound browser never waits behind a long render (an audition refuses to play during one)
      || req.type === 'listSounds' || req.type === 'audition' || req.type === 'auditionStop' || req.type === 'loadSamples' || req.type === 'prime',
  };
}
