// The game table's player inside the song runtime. The editor's scheduler plays one track; the table needs more: a
// scene that runs on for an evening, another one with its own tempo and key coming in on the bar line, four
// strengths, a tune laid over the scene, and the same bar in every browser at the table. So the deck keeps its own
// time:
//  - a scene is a compiled pattern, its tempo and the moment its bar 0 sounds; everything else is worked out from those
//    (shared/band.ts), so two browsers that agree on the moment play the same notes together;
//  - it hands notes to the audio clock a little ahead of time. In a hidden page (a locked phone, another tab) timers are
//    slowed down to one a second or less, so it works seconds ahead there and the music has no holes;
//  - each scene sounds on audio buses of its own (barSwap.ts onTurn), so what goes out fades with its echo while the
//    new scene starts at full strength.
// No audio nodes in here: the engine gives it a clock, a way to sound a note and a way to fade a set of buses.
import { clampStrength, fadeFor, nextBar, playNote, SURVEY_BARS, surveyBand, type Band, type Note, type Strength } from '@shawarma/shared';
import { onTurn } from './barSwap';

/** How far ahead notes are handed over: in a page that shows, and in a hidden one. */
export const AHEAD_SEC = 0.3;
export const AHEAD_HIDDEN_SEC = 4;
/** A change needs this long before its bar line. */
export const LEAD_SEC = 0.12;
/** The longest fade of a scene that goes out. */
export const FADE_SEC = 1.6;
/** The deck's buses: apart from the track's own (0) and the swap's (1 to 3). */
const FIRST_TURN = 5;
const TURNS = 3;
/** In step with other browsers: a difference larger than this jumps, a smaller one is taken away little by little. */
const JUMP_SEC = 0.12;
const NUDGE_SEC = 0.004;

export interface DeckDeps {
  /** The audio clock, in seconds. */
  now(): number;
  /** What the listener hears now is this many seconds behind the audio clock (the output's latency). */
  latency(): number;
  /** The page's clock (Date.now), in ms. */
  epoch(): number;
  hidden(): boolean;
  sound(value: Record<string, unknown>, at: number, sec: number, cps: number, cycle: number): void;
  /** From `at`, the buses of turn `out` fade to silence in `sec`; those of `into` are open. */
  fade(out: number | null, into: number | null, at: number, sec: number): void;
  /** Something changed on the deck (the page's picture follows). */
  changed(s: DeckState): void;
}

export interface DeckScene {
  id: string;
  /** A Strudel pattern: one cycle is one bar. */
  pat: { queryArc(a: number, b: number): any[] };
  /** Bars a second. */
  cps: number;
  seed: number;
  strength: Strength;
}
export interface DeckState {
  /** The scene that sounds or comes in next, or null: silence. */
  scene: string | null;
  /** The page's time (ms) at which its bar 0 is heard. */
  startMs: number;
  cps: number;
  /** Strength, and the bar it holds from. */
  strengths: { bar: number; strength: Strength }[];
}
interface Run extends DeckScene { t0: number; from: number; until: number; /** handed over up to this bar */ done: number; turn: number; band: Band; strengths: { bar: number; strength: Strength }[]; synced: boolean; overlays: Overlay[] }
interface Overlay { id: string; from: number; notes: Note[]; /** the scene itself is silent for these bars under it */ alone: number }

/** A pattern's notes that start in [from, to) bars; with `held`, those already sounding at `from` too, cut to start there. */
export function notesOf(pat: DeckScene['pat'], from: number, to: number, held = false): Note[] {
  const out: Note[] = [];
  for (const h of pat.queryArc(from, to)) {
    if (!h.whole) continue;
    const a = h.whole.begin.valueOf(), b = h.whole.end.valueOf();
    const value = typeof h.value === 'object' && h.value !== null ? h.value : { value: h.value };
    if (a >= from - 1e-9 && a < to - 1e-9) out.push({ bar: a, len: b - a, value });
    else if (held && a < from && b > from + 1e-3) out.push({ bar: from, len: b - from, value });
  }
  return out;
}

export function createDeck(d: DeckDeps) {
  /** The scenes that sound: what goes out (until its bar line) and the newest, last. */
  let runs: Run[] = [];
  let turn = 0;
  /** A change waits for the first bar line at least this far away: more while other browsers play along. */
  let lead = LEAD_SEC;
  const current = (): Run | null => { const r = runs.at(-1); return r && r.until === Infinity ? r : null; };
  const ahead = () => (d.hidden() ? AHEAD_HIDDEN_SEC : AHEAD_SEC);
  const barAt = (r: Run, t: number) => (t - r.t0) * r.cps;
  const timeAt = (r: Run, bar: number) => r.t0 + bar / r.cps;
  const strengthAt = (r: Run, bar: number): Strength => { let s = r.strengths[0].strength; for (const x of r.strengths) if (x.bar <= bar + 1e-6) s = x.strength; return s; };
  const toEpoch = (t: number) => d.epoch() + (t - d.now() + d.latency()) * 1000;
  const fromEpoch = (ms: number) => d.now() + (ms - d.epoch()) / 1000 - d.latency();

  const state = (): DeckState => {
    const r = current();
    return r ? { scene: r.id, startMs: toEpoch(r.t0), cps: r.cps, strengths: r.strengths.map((x) => ({ ...x })) } : { scene: null, startMs: 0, cps: 0, strengths: [] };
  };

  function send(r: Run, n: Note, t: number) {
    d.sound(onTurn(n.value, r.turn) as Record<string, unknown>, t, n.len / r.cps, r.cps, n.bar);
  }
  /** Hands over what `r` plays up to audio time `to`. */
  function hand(r: Run, to: number, now: number) {
    const a = r.done, b = barAt(r, Math.min(to, r.until));
    if (b <= a + 1e-9) return;
    r.done = b;
    // a page that slept longer than it worked ahead: what is past stays silent, the music goes on in its place
    const late = now + 0.005;
    for (const n of notesOf(r.pat, a, b)) {
      if (r.overlays.some((o) => n.bar >= o.from - 1e-9 && n.bar < o.from + o.alone - 1e-9)) continue;
      for (const x of playNote(n, r.band, strengthAt(r, n.bar))) { const t = timeAt(r, x.bar); if (t >= late && t < r.until) send(r, x, t); }
    }
    for (const o of r.overlays) for (const n of o.notes) {
      const bar = o.from + n.bar;
      if (bar >= a - 1e-9 && bar < b - 1e-9 && timeAt(r, bar) >= late) send(r, { ...n, bar }, timeAt(r, bar));
    }
    r.overlays = r.overlays.filter((o) => o.from + o.alone > b || o.notes.some((n) => o.from + n.bar >= b));
  }
  /** What a scene joined in the middle holds at that moment: long notes that began before it. */
  function holdFrom(r: Run, t: number, only?: (n: Note) => boolean) {
    const bar = barAt(r, t);
    for (const n of notesOf(r.pat, bar, bar + 1e-6, true)) {
      if (n.bar !== bar || n.len < 0.2 || (only && !only(n))) continue;
      for (const x of playNote(n, r.band, strengthAt(r, bar)).slice(0, 1)) send(r, x, t);
    }
  }

  function tick() {
    const now = d.now();
    const gone = runs.filter((r) => r.until + 0.05 < now);
    if (gone.length) runs = runs.filter((r) => !gone.includes(r));
    for (const r of runs) hand(r, now + ahead(), now);
  }

  /** The first bar line of what plays that can still be changed: nothing after it was handed over. */
  function nextLine(r: Run, now: number): number {
    return Math.max(nextBar(now, r.t0, 1 / r.cps, lead), timeAt(r, Math.max(0, Math.ceil(r.done - 1e-6))));
  }

  /**
   * Plays a scene: at once from silence, else on the next bar line. `startMs`: in step with other browsers, its bar 0
   * is heard at that moment of the page's clock, which may be past (it joins in the middle).
   */
  function play(s: DeckScene, o: { startMs?: number; strengths?: { bar: number; strength: Strength }[]; fadeSec?: number } = {}): { at: number; atMs: number; fadeSec: number } {
    const now = d.now();
    const before = current();
    const t0 = o.startMs !== undefined ? fromEpoch(o.startMs) : before && before.from <= now ? nextLine(before, now) : before ? before.from : now + Math.max(0.08, lead === LEAD_SEC ? 0 : lead);
    // before its first note sounds: on its line, or (joining one that began already) in a moment
    const from = Math.max(t0, now + 0.04);
    turn = (turn % TURNS) + 1;
    const run: Run = {
      ...s, t0, from, until: Infinity, done: Math.max(0, (from - t0) * s.cps), turn: FIRST_TURN + turn,
      band: surveyBand(notesOf(s.pat, 0, SURVEY_BARS), s.seed),
      strengths: o.strengths?.length ? o.strengths.map((x) => ({ ...x })) : [{ bar: 0, strength: s.strength }],
      synced: o.startMs !== undefined || lead !== LEAD_SEC, overlays: [],
    };
    const fadeSec = before ? fadeFor(1 / before.cps, o.fadeSec ?? FADE_SEC) : 0;
    // one that waited for the same line never sounds
    if (before && before.from > now) runs = runs.filter((r) => r !== before);
    for (const r of runs) r.until = Math.min(r.until, from);
    const out = runs.at(-1) ?? null;
    runs = [...runs, run];
    d.fade(out?.turn ?? null, run.turn, from, fadeSec);
    if (from > t0 + 0.02) holdFrom(run, from);
    if (out && before && from > now) way(out, run, from - now, strengthAt(run, 0) - strengthAt(before, Math.max(0, barAt(before, now))));
    tick();
    d.changed(state());
    return { at: from, atMs: toEpoch(from), fadeSec };
  }

  /** The way from one scene into the next: air that rises to the bar line, and a low drum on it when it gets hotter. */
  function way(out: Run, into: Run, sec: number, hotter: number) {
    if (sec > 0.35) d.sound(onTurn({ s: 'pink', attack: sec * 0.9, release: 0.08, hpf: hotter > 0 ? 500 : 1800, gain: hotter > 0 ? 0.07 : 0.025, orbit: 90 }, out.turn), into.from - sec + 0.02, sec, out.cps, 0);
    if (hotter > 0) d.sound(onTurn({ s: 'sine', note: 31, penv: 14, pattack: 0.06, decay: 1.1, sustain: 0, gain: 0.5, orbit: 90 }, into.turn), into.from, 0.2, into.cps, 0);
  }

  /** The scene's strength, from the next bar line (`bar`: from that bar, as another browser says). */
  function strength(to: number, bar?: number): { bar: number; atMs: number; strength: Strength } | null {
    const r = current();
    if (!r) return null;
    const s = clampStrength(to);
    const now = d.now();
    const at = bar ?? Math.max(0, Math.round(barAt(r, r.from > now ? r.from : nextLine(r, now))));
    const was = strengthAt(r, at);
    r.strengths = [...r.strengths.filter((x) => x.bar < at), { bar: at, strength: s }];
    if (r.strengths.length > 8) r.strengths = [{ bar: 0, strength: r.strengths[r.strengths.length - 8].strength }, ...r.strengths.slice(-7)];
    // a part that joins in the middle of a long note is heard from the line, not at its next note
    if (s > was) holdJoin(r, at, was, s);
    d.changed(state());
    return { bar: at, atMs: toEpoch(timeAt(r, at)), strength: s };
  }
  function holdJoin(r: Run, bar: number, was: Strength, s: Strength) {
    const t = Math.max(timeAt(r, bar), d.now() + 0.02);
    for (const n of notesOf(r.pat, bar, bar + 1e-6, true)) {
      if (n.len < 0.2 || notesOf(r.pat, bar, bar + 1e-6).some((x) => x.value === n.value)) continue;
      if (playNote(n, r.band, was).length) continue;
      for (const x of playNote(n, r.band, s).slice(0, 1)) send(r, x, t);
    }
  }

  /** Notes laid over the scene from the next bar line (a theme, an ending): `bar` counts from there. `alone`: the scene
   *  is silent under it for so many bars, then goes on. */
  function lay(id: string, notes: Note[], alone = 0, bar?: number): { bar: number; atMs: number } | null {
    const r = current();
    if (!r) return null;
    const now = d.now();
    const from = bar ?? Math.max(0, Math.round(barAt(r, r.from > now ? r.from : nextLine(r, now))));
    r.overlays = [...r.overlays.filter((o) => o.id !== id), { id, from, notes, alone }];
    tick();
    return { bar: from, atMs: toEpoch(timeAt(r, from)) };
  }
  const unlay = (id: string) => { for (const r of runs) r.overlays = r.overlays.filter((o) => o.id !== id); };

  /** Silence after a fade: the scene plays on under it. */
  function stop(sec: number): void {
    const now = d.now();
    for (const r of runs) { r.until = Math.min(r.until, now + sec); d.fade(r.turn, null, now + 0.01, sec); }
    d.changed(state());
  }

  /** In step with other browsers: the page's clock and the audio clock drift apart (a second in some hours). `startMs`:
   *  where bar 0 should be heard, as the page's clock says now. A small difference goes a little at a time. */
  function follow(startMs: number): number {
    const r = current();
    if (!r?.synced) return 0;
    const off = fromEpoch(startMs) - r.t0;
    r.t0 += Math.abs(off) > JUMP_SEC ? off : Math.max(-NUDGE_SEC, Math.min(NUDGE_SEC, off));
    return off;
  }

  /** Other browsers play along: every change is told this many seconds before it is heard (0: nobody does). */
  function together(sec: number): void {
    lead = Math.max(LEAD_SEC, Math.min(3, sec || 0));
    if (lead !== LEAD_SEC) for (const r of runs) r.synced = true;
  }

  return {
    play, strength, together, lay, unlay, stop, tick, follow, state,
    playing: () => current() !== null,
    /** Something still sounds (a fade too). */
    busy: () => runs.length > 0,
    /** Silence now. */
    clear() { runs = []; d.changed(state()); },
    /** The scene, bar and strength now (for a tune in the scene's own key). */
    current: () => { const r = current(); return r ? { id: r.id, band: r.band, bar: Math.max(0, barAt(r, d.now())), cps: r.cps, pat: r.pat, seed: r.seed, strength: strengthAt(r, barAt(r, d.now())) } : null; },
  };
}
