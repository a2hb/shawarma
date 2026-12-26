// First sound fast: new code comes in at the next bar line of what plays now, with no gap. The pattern handed to the
// scheduler is "what plays now, up to bar line B" stacked with "the new code from B on", so the change is on the
// beat and the scheduler's clock never stops. The new code's notes go to audio buses of their own (superdough's
// orbits, moved by BUS per turn); at B the buses of what went out fade to silence, notes still ringing and reverb
// tails included: a crossfade, no click and no hole. Three turns of buses (1 to 3, never the track's own turn 0, so
// a scene's or a part's buses are always apart from a plain play's) are used in a ring, and a fade ends before the
// next bar line, so a bus is silent before it is used again. `restart`: the new code plays from its own start at B
// (a starter gives way to the person's track); without it the new code is taken as it is, on the runtime's clock
// (the same track with more parts: the app hands it over already shifted to the place the track plays at, as it does
// for a seek). ONE helper for both: the scene board's switch (a scene loops from its own start: `restart`, a longer
// fade) and a reply's parts joining the track. They share the state, so a scene switch and a step swap never fight:
// the later one takes the place of one that has not come in yet. New code at another tempo keeps what plays at its
// own tempo up to B: setcpm runs as the code is evaluated, so the old tempo is put back and the new one starts with
// a silent note at B. The engine calls `edit` for every pattern about to play.

import { sceneFadeSec, switchCycle } from '@shawarma/shared';

/** A switch needs this long before its bar line (the scheduler hands notes to the audio clock about 0.15 s ahead). */
export const SWAP_LEAD_SEC = 0.25;
/** The longest fade of what goes out. */
export const SWAP_FADE_SEC = 1.2;
const BUS = 1000;
const TURNS = 3;

/** The next bar line (a whole cycle) at least `leadSec` after `now` (cycles), at `cps` cycles a second. */
export function nextBarLine(now: number, cps: number, leadSec: number = SWAP_LEAD_SEC): number {
  return switchCycle(now, cps, leadSec);
}
/** The fade of what goes out: at most SWAP_FADE_SEC, and over before the bar after the switch. */
export function swapFadeSec(cps: number, fadeSec: number = SWAP_FADE_SEC): number {
  return sceneFadeSec(cps, fadeSec);
}
/** The turn of buses an orbit belongs to (0: the track's own). */
export const turnOfBus = (orbit: number) => Math.floor(Math.max(0, orbit) / BUS);
/** A note's values moved to the buses of `turn`. */
export function onTurn<T>(value: T, turn: number): T {
  if (turn === 0 || typeof value !== 'object' || value === null) return value;
  const v = value as Record<string, unknown>;
  const moved: Record<string, unknown> = { ...v, orbit: (typeof v.orbit === 'number' ? v.orbit : 1) + turn * BUS };
  if (typeof v.duckorbit === 'number') moved.duckorbit = v.duckorbit + turn * BUS;
  return moved as T;
}

type Part = { pat: any; from: number; turn: number };
export interface SwapPlace { /** The bar line (cycle of the runtime's clock) the new code sounds from; 0: it started the playback. */ at: number; fadeSec: number }

export interface BarSwapDeps {
  /** The live scheduler: `now()` in cycles, `cps`, `setCps()`, `pattern`. */
  scheduler(): any;
  playing(): boolean;
  context(): AudioContext;
  /** superdough's buses by orbit number (each has an `output` gain). */
  buses(): Record<string, { output?: GainNode }>;
  stack(...pats: any[]): any;
  /** A pattern of one silent note at cycle `at` that carries `cps` (the scheduler takes a note's tempo as its own). */
  tempo?(cps: number, at: number): any;
}

export function createBarSwap(d: BarSwapDeps) {
  let asked: { restart: boolean; fadeSec: number; cps: number } | null = null;
  /** The tempo that starts at the last swap's bar line (null: the scheduler has it already). */
  let coming: number | null = null;
  let now: Part | null = null;
  let before: Part | null = null;
  let place: SwapPlace = { at: 0, fadeSec: 0 };
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** A fade closed some buses since they were last opened: a plain play must open the track's own again. */
  let closed = false;
  const beginOf = (h: any): number => Number((h.whole ?? h.part).begin.valueOf());
  const buses = (): [number, AudioParam][] => {
    let nodes: Record<string, { output?: GainNode }> = {};
    try { nodes = d.buses() ?? {}; } catch { return []; }
    return Object.entries(nodes).flatMap(([key, bus]) => (bus?.output?.gain && Number.isFinite(Number(key)) ? [[Number(key), bus.output.gain] as [number, AudioParam]] : []));
  };
  /**
   * The audio clock's time of cycle `cycle` (as the scheduler computes a note's time). New code that sets another tempo
   * (a starter at 100 BPM giving way to a track at 120) changes `cps` at once, but the scheduler takes its new reference
   * point only at its next step (`num_ticks_since_cps_change` is 0 until then): the cycle it queried up to (`lastEnd`)
   * at the time of that step (`lastTick` + one step). Taken as the scheduler will take it, or the fade lands up to a
   * bar away from the bar line: a hole in the sound.
   */
  function timeOfCycle(cycle: number): number {
    const sch = d.scheduler();
    const cps = Number(sch.cps) || 0.5;
    const ctx = d.context();
    const step = Number(sch.clock?.duration);
    const pending = Number(sch.num_ticks_since_cps_change) === 0 && Number.isFinite(Number(sch.lastEnd)) && Number.isFinite(Number(sch.lastTick)) && step > 0;
    const fromCycle = pending ? Number(sch.lastEnd) : Number(sch.num_cycles_at_cps_change);
    const fromSec = pending ? Number(sch.lastTick) + step : Number(sch.seconds_at_cps_change);
    const t = (cycle - fromCycle) / cps + fromSec + Number(sch.latency ?? 0.1);
    return Number.isFinite(t) ? t : ctx.currentTime + Math.max(0, cycle - Number(sch.now())) / cps;
  }
  /** At bar line `at`: the buses of turn `out` fade to silence over `fadeSec`; the buses of turn `into` are open. */
  function fade(out: number, into: number, at: number, fadeSec: number) {
    clearTimeout(timer);
    closed = true;
    const ctx = d.context();
    const when = timeOfCycle(at);
    const run = () => {
      const t = ctx.currentTime;
      const t0 = Math.max(when, t);
      for (const [orbit, gain] of buses()) {
        const turn = turnOfBus(orbit);
        if (turn === out) {
          gain.cancelScheduledValues(t);
          gain.setValueAtTime(gain.value, t0);
          gain.linearRampToValueAtTime(0, t0 + Math.max(0.03, fadeSec));
        } else if (turn === into) {
          gain.cancelScheduledValues(t);
          gain.setValueAtTime(1, t);
        }
      }
    };
    // now, on the audio clock (exact, and it holds when the page's timers are slowed down), and again just before the
    // bar line, for buses that the last notes before it made meanwhile
    run();
    timer = setTimeout(run, Math.max(0, (when - ctx.currentTime - 0.04) * 1000));
  }
  /** The track's own buses open now; every other turn's fade out in a moment. */
  function open() {
    clearTimeout(timer);
    closed = false;
    let t = 0;
    try { t = d.context().currentTime; } catch { return; }
    for (const [orbit, gain] of buses()) {
      gain.cancelScheduledValues(t);
      if (turnOfBus(orbit) === 0) { gain.setValueAtTime(1, t); continue; }
      gain.setValueAtTime(gain.value, t);
      gain.linearRampToValueAtTime(0, t + 0.25);
    }
  }
  function reset() {
    now = before = null;
    clearTimeout(timer);
  }
  return {
    /** The evaluation that runs now is a swap (taken by the next `edit`); `fadeSec`: the longest fade of what goes out. */
    ask(restart: boolean, fadeSec: number = SWAP_FADE_SEC) { asked = { restart, fadeSec, cps: Number(d.scheduler()?.cps) }; },
    /** The evaluation ended (also when it failed before any pattern was made). */
    done() { asked = null; },
    /** Where the last swap put the new code. */
    place: () => place,
    /** The tempo of the code last played, also while it waits for its bar line. */
    cps: () => coming ?? Number(d.scheduler().cps),
    /** Playback stopped: the next play starts plain. */
    reset,
    /** A swap is in the pattern that plays (another kind of play must not build on it). */
    live: () => now !== null,
    /** The pattern the scheduler gets, for the pattern `pat` the code made. */
    edit(pat: any): any {
      const a = asked;
      asked = null;
      coming = null;
      const sch = d.scheduler();
      if (!a || !d.playing() || !sch.pattern) {
        // a plain play, or a swap from silence: the code plays as it is, on the track's own buses, from the clock's 0
        // (or, while something plays, from where the clock is: the hot swap the player always made)
        if (now || closed) open();
        reset();
        place = { at: 0, fadeSec: 0 };
        return pat;
      }
      const t = Number(sch.now());
      const wants = Number(sch.cps);
      if (d.tempo && a.cps > 0 && wants > 0 && a.cps !== wants) { coming = wants; sch.setCps(a.cps); }
      const cps = Number(sch.cps) || 0.5;
      // the code asked for a moment ago has not come in yet: this one takes its place (what sounds stays as it is). It
      // has come in once the scheduler queried past its bar line (its first notes are on the audio clock already:
      // cyclist.lastEnd); without that number, once its bar line is within the lead the scheduler works ahead by
      const handed = Number.isFinite(Number(sch.lastEnd)) ? Number(sch.lastEnd) : t + SWAP_LEAD_SEC * cps;
      const pending = now && now.from > handed + 1e-6 ? now : null;
      const out: Part = pending ? before ?? { pat: sch.pattern, from: -Infinity, turn: 0 } : now ?? { pat: sch.pattern, from: -Infinity, turn: 0 };
      const at = nextBarLine(t, cps);
      const turn = (out.turn % TURNS) + 1;
      const fadeSec = swapFadeSec(cps, a.fadeSec);
      const shifted = a.restart ? pat.late(at) : pat;
      const next: Part = { pat: shifted.withValue((v: unknown) => onTurn(v, turn)).filterHaps((h: any) => beginOf(h) >= at), from: at, turn };
      before = out;
      now = next;
      place = { at, fadeSec };
      fade(out.turn, turn, at, fadeSec);
      // the tempo's note comes last: a note after it in the same step would be placed with the wrong tempo
      return d.stack(out.pat.filterHaps((h: any) => beginOf(h) < at), next.pat, ...(coming !== null ? [d.tempo!(coming, at)] : []));
    },
  };
}
