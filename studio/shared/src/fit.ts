// A track made to an exact length BY RULE, with no AI call: "Music for my video", the download's "An exact length",
// and the agent API's length_seconds all use this one way.
//
// The rule, in plain words:
//  - The track keeps its own sections. It starts where the track starts, plays its sections in order, repeats the
//    middle ones when the length is longer than the track, cuts the middle short when it is shorter, and always
//    ends with its last section played to its own end.
//  - Then it ENDS: on the next bar line one home chord with a drum hit (ending.ts) rings out until the length is reached.
//    The ring takes up what is left over after whole bars, so most lengths need no change of tempo at all; when they do,
//    the tempo moves by at most MAX_NUDGE (6%). A slow track may use a half bar, or beats, before the end.
//  - Cut marks (at most MAX_MARKS): a section change is put on the bar line nearest each cut. Among the tempos within
//    the nudge, the one that puts the most cuts on a bar line wins (then the smallest nudge). A cut counts as hit when
//    its section change is within MARK_TOLERANCE_SEC of it; otherwise the change is on the nearest bar and the mark
//    says so.
// The fitted track is new code (fitCode): the arrange() call rewritten, the end added. It is only played and
// rendered; the person's saved track is never changed by it.
import { arrangeInfo, arrangeLayout, lastExpression, parseProgram } from './ast';
import { type EndVoice, endCode, endVoices } from './ending';
import type { NoteRow } from './partsPack';
import { tempoLocked, writtenTempo } from './taps';

/** The tempo moves by at most this much (6%) to make the length exact. */
export const MAX_NUDGE = 0.06;
/** A section change within this of a cut is "on the cut" (about 4 frames at 25 fps). */
export const MARK_TOLERANCE_SEC = 0.15;
/** Cut marks a person can drop on the clip. */
export const MAX_MARKS = 5;
/** The longest clip, and the shortest. */
export const MAX_CLIP_SEC = 60;
export const MIN_CLIP_SEC = 3;
/** The shortest and the longest exact length of a download, and the lengths offered first. */
export const MIN_FIT_SEC = 5;
export const MAX_FIT_SEC = 180;
export const FIT_LENGTHS = [15, 30, 60, 90] as const;
/** The label a fitted track's end has in its code, and the comment that names its length. */
export const END_LABEL = 'the end';
const FIT_NOTE = /^\/\/ made to an exact length: ([\d.]+) s$/m;
/** The exact length a fitted track's code names, or null. */
export const fittedSeconds = (code: string): number | null => { const m = FIT_NOTE.exec(code); return m ? Number(m[1]) : null; };

/** `open`: the track has no sections; it plays on and on from its first bar. */
export interface FitSection { label: string; cycles: number; open?: boolean }
/** `cycles` bars of section `from`, starting at its own bar `skip` (0: its start). */
export interface FitPiece { from: number; cycles: number; skip: number }
/** A cut at `at` seconds: its section change is at bar `cycle`, which is at `landsAt` seconds. */
export interface FitMark { at: number; cycle: number; landsAt: number; hit: boolean }
export interface FitPlan {
  /** The track's own bars, in the order they play; the end comes after them. */
  pieces: FitPiece[];
  /** Bars in all: the pieces and the end. */
  cycles: number;
  /** The end, in bars and in seconds: one chord that rings out. */
  ring: { cycles: number; seconds: number };
  /** The fitted tempo, cycles a second: cycles / cps is the length asked for. */
  cps: number;
  /** How far the tempo moved: 0.03 is 3% faster. */
  nudge: number;
  seconds: number;
  /** The end comes on a bar line (a slow track in a short length may end on a half bar or a beat). */
  endsOnBar: boolean;
  marks: FitMark[];
}
export type FitResult = { ok: true; plan: FitPlan } | { ok: false; reason: 'no-sections' | 'length' | 'tempo' };

const EPS = 1e-9;

/** How long the end may ring for a length: shorter in a short clip. */
export function ringLimits(seconds: number): { min: number; ideal: number; max: number } {
  const between = (lo: number, x: number, hi: number) => Math.min(hi, Math.max(lo, x));
  return { min: between(0.8, seconds * 0.12, 1.2), ideal: between(1.2, seconds * 0.12, 2.6), max: between(1.6, seconds * 0.35, 4.5) };
}

/** The cuts that count: inside the clip, in time order, the first MAX_MARKS. */
const cleanMarks = (marks: readonly number[], seconds: number) =>
  [...new Set(marks.filter((m) => Number.isFinite(m) && m > 0 && m < seconds))].sort((a, b) => a - b).slice(0, MAX_MARKS);

/** Each cut on its nearest bar line (one change per bar). The last chord counts: a cut may land where the end starts. */
function snapMarks(marks: readonly number[], cycles: number, cps: number): FitMark[] {
  const out: FitMark[] = [];
  for (const at of marks) {
    const cycle = Math.round(at * cps);
    if (cycle <= 0 || cycle > cycles + EPS || out.some((m) => m.cycle === cycle)) continue;
    const landsAt = cycle / cps;
    out.push({ at, cycle, landsAt, hit: Math.abs(landsAt - at) <= MARK_TOLERANCE_SEC + EPS });
  }
  return out;
}

export function fitPlan(input: { sections: readonly FitSection[]; cps: number; seconds: number; marks?: readonly number[]; /** The tempo cannot be rewritten (the code sets it with a name or a sum): keep it. */ fixedTempo?: boolean }): FitResult {
  const sections = input.sections.filter((s) => s.cycles > 0);
  if (!sections.length || sections.length !== input.sections.length) return { ok: false, reason: 'no-sections' };
  const { seconds, cps } = input;
  if (!(seconds > 0) || !Number.isFinite(seconds)) return { ok: false, reason: 'length' };
  if (!(cps > 0) || !Number.isFinite(cps)) return { ok: false, reason: 'tempo' };
  const marks = cleanMarks(input.marks ?? [], seconds);
  const lim = ringLimits(seconds);
  // the tempos worth trying: the track's own, those that put a cut on a bar line, and those that bring the end's ring
  // to its shortest or longest
  const tempos = new Set<number>([cps]);
  const nudge = input.fixedTempo ? 0 : MAX_NUDGE;
  const lo = cps * (1 - nudge), hi = cps * (1 + nudge);
  const add = (x: number) => { if (x >= lo - EPS && x <= hi + EPS) tempos.add(x); };
  for (const m of marks) for (let k = Math.max(1, Math.ceil(m * lo - EPS)); k <= m * hi + EPS; k++) add(k / m);
  type Try = { bars: number; cps: number; marks: FitMark[]; hits: number; nudge: number; cost: number };
  let best: Try | null = null;
  let endsOnBar = true;
  for (const step of [1, 0.5, 0.25, 0.125]) {
    const own = new Set(tempos);
    for (let k = 1; k * step <= seconds * hi; k++) for (const ring of [lim.min, lim.max]) { const x = (k * step) / (seconds - ring); if (x >= lo - EPS && x <= hi + EPS) own.add(x); }
    for (const fitted of own) {
      const nudge = Math.abs(fitted / cps - 1) < EPS ? 0 : fitted / cps - 1;
      for (let bars = step; bars / fitted <= seconds - lim.min + EPS; bars += step) {
        const ring = seconds - bars / fitted;
        if (ring > lim.max + EPS) continue;
        const snapped = snapMarks(marks, bars, fitted);
        const hits = snapped.filter((m) => m.hit).length;
        // phrases are two or four bars: an odd number of bars costs a little
        const cost = Math.abs(ring - lim.ideal) + (bars % 2 ? 0.8 : 0) + (bars % 4 ? 0.3 : 0);
        if (!best || hits > best.hits || (hits === best.hits && (Math.abs(nudge) < Math.abs(best.nudge) - EPS || (Math.abs(Math.abs(nudge) - Math.abs(best.nudge)) <= EPS && cost < best.cost - EPS)))) best = { bars, cps: fitted, marks: snapped, hits, nudge, cost };
      }
    }
    if (best) { endsOnBar = step === 1; break; }
  }
  if (!best) return { ok: false, reason: 'tempo' };
  const b: Try = best;
  const pieces = input.sections.length === 1 && sections[0].open
    ? [{ from: 0, cycles: b.bars, skip: 0 }]
    : arrangePieces(sections, Math.ceil(b.bars - EPS), b.marks.map((m) => m.cycle).filter((c) => c < b.bars - EPS));
  // half bars or beats: the last bar is cut there
  const short = pieces.reduce((n, p) => n + p.cycles, 0) - b.bars;
  if (short > EPS) {
    const at = pieces.length - 1;
    pieces[at] = { ...pieces[at], cycles: pieces[at].cycles - short };
  }
  const total = seconds * b.cps;
  return { ok: true, plan: { pieces: pieces.filter((p) => p.cycles > EPS), cycles: total, ring: { cycles: total - b.bars, seconds: seconds - b.bars / b.cps }, cps: b.cps, nudge: b.nudge, seconds, endsOnBar, marks: b.marks } };
}

/**
 * The pieces for `total` bars with a section change at each of `cuts` (bar numbers, in order). The segments between
 * cuts are filled in turn from one cursor over the sections: the first starts with the track's first section, each
 * next one with the section after the one before it, the last ends with the track's ending.
 */
function arrangePieces(sections: readonly FitSection[], total: number, cuts: readonly number[]): FitPiece[] {
  const n = sections.length;
  const last = n - 1;
  // the middle sections repeat; a two-section track repeats its second, a one-section track itself
  const body = n >= 3 ? sections.map((_, i) => i).slice(1, last) : [last];
  const edges = [0, ...cuts, total];
  const pieces: FitPiece[] = [];
  let cursor = 0;   // the section the next segment starts with
  const nextAfter = (i: number) => { const at = body.indexOf(i); return at < 0 ? body[0] : body[(at + 1) % body.length]; };
  /** `len` bars from the cursor on, whole sections while they fit, then the start of the next one. */
  const fill = (len: number) => {
    let left = len;
    while (left > EPS) {
      const c = sections[cursor].cycles;
      const take = Math.min(c, left);
      pieces.push({ from: cursor, cycles: take, skip: 0 });
      left -= take;
      cursor = nextAfter(cursor);
    }
  };
  for (let s = 0; s < edges.length - 1; s++) {
    const len = edges[s + 1] - edges[s];
    if (s < edges.length - 2) { fill(len); continue; }
    // the last segment ends with the ending, played to its own end
    let end = sections[last].cycles;
    // a length under the last section is not all ending: the track's start has half of it (under 4 bars, one phrase stays whole)
    if (!pieces.length && n > 1 && len >= 4 && len <= end) end = Math.floor(len / 4) * 2;
    if (len <= end) pieces.push({ from: last, cycles: len, skip: end - len });
    else { fill(len - end); pieces.push({ from: last, cycles: end, skip: sections[last].cycles - end }); }
  }
  return pieces;
}

// ---- the fitted track as code ----

type AnyNode = { type: string; start: number; end: number; [k: string]: unknown };

/** The arrange() call that starts at `at` (a chain after it, `arrange(…).velocity(…)`, starts there too). */
function callAt(code: string, at: number): AnyNode | null {
  const ast = parseProgram(code) as unknown as AnyNode | null;
  if (!ast) return null;
  let found: AnyNode | null = null;
  const visit = (n: unknown) => {
    if (found || !n || typeof n !== 'object') return;
    if (Array.isArray(n)) { for (const x of n) visit(x); return; }
    const node = n as AnyNode;
    if (typeof node.type !== 'string') return;
    const callee = node.callee as AnyNode | undefined;
    if (node.type === 'CallExpression' && node.start === at && callee?.type === 'Identifier' && callee.name === 'arrange') { found = node; return; }
    for (const k of Object.keys(node)) if (k !== 'type' && k !== 'start' && k !== 'end') visit(node[k]);
  };
  visit(ast);
  return found;
}

const num = (x: number) => String(Number(x.toFixed(4)));

/** Writes the plan's tempo where the code writes its own (untouched when the plan keeps it). */
function withTempo(code: string, plan: FitPlan): string {
  const said = writtenTempo(code);
  if (!plan.nudge) return code;
  if (said) return `${code.slice(0, said.from)}${(plan.cps * (said.fn === 'cps' ? 1 : 60)).toFixed(6)}${code.slice(said.to)}`;
  return `setcpm(${(plan.cps * 60).toFixed(6)})\n${code}`;
}

/** Where the top-level statement that holds `at` starts. */
function statementAt(code: string, at: number): number {
  const ast = parseProgram(code) as unknown as { body: AnyNode[] } | null;
  return ast?.body.find((n) => n.start <= at && n.end > at)?.start ?? 0;
}

/** The track is named blocks (`$: ...`, `drums: ...`), which play together. */
const hasBlocks = (code: string) => (parseProgram(code) as unknown as { body: AnyNode[] } | null)?.body.some((n) => n.type === 'LabeledStatement') ?? false;

/**
 * The track's code made to the plan: its arrange() call rewritten to the plan's pieces, the end after them, and the tempo
 * moved when the plan moves it. A track with no arrange() is played for the plan's bars, then ends. Null when the code
 * does not allow it: more than one arrange(), sections that are not plain [cycles, pattern], a plan made for
 * another arrangement, or a plan that moves a tempo the code does not write as a plain number.
 */
export function fitCode(code: string, plan: FitPlan, voices: readonly EndVoice[]): string | null {
  if (plan.nudge && tempoLocked(code)) return null;
  const note = `// made to an exact length: ${num(plan.seconds)} s\n`;
  let name = 'theEnd';
  for (let n = 2; new RegExp(`\\b${name}\\b`).test(code); n++) name = `theEnd${n}`;
  const end = `const ${name} = ${voices.length ? endCode(voices, plan.ring.cycles, plan.ring.seconds) : 'silence'}\n`;
  const endRow = `[${num(plan.ring.cycles)}, ${name}],  // ${END_LABEL}`;
  const info = arrangeInfo(code);
  if (!info.calls) {
    const bars = num(plan.cycles - plan.ring.cycles);
    if (plan.pieces.length !== 1) return null;
    if (hasBlocks(code)) return `${note}${withTempo(`${code}\n${end}all(x => arrange(\n  [${bars}, x],\n  ${endRow}\n))\n`, plan)}`;
    const last = lastExpression(code);
    if (!last) return null;
    const at = statementAt(code, last.from);
    return `${note}${withTempo(`${code.slice(0, at)}${end}${code.slice(at, last.from)}arrange(\n  [${bars}, ${last.text}],\n  ${endRow}\n)${code.slice(last.to)}`, plan)}`;
  }
  const layout = arrangeLayout(code);
  if (!info.labels || !layout || info.calls !== 1) return null;
  const call = callAt(code, layout.call);
  if (!call) return null;
  const args = call.arguments as AnyNode[];
  if (args.length !== layout.entries.length || plan.pieces.some((p) => p.from >= args.length)) return null;
  const pattern = args.map((a) => {
    const el = (a.elements as (AnyNode | null)[])[1];
    return el ? { text: code.slice(el.start, el.end), name: el.type === 'Identifier' } : null;
  });
  if (pattern.some((p) => !p)) return null;
  // a section's label written as a comment after it comes along with each of its pieces
  const labelOf = (i: number) => {
    const auto = pattern[i]!.text.replace(/\s+/g, ' ').slice(0, 32);
    return info.labels![i] !== auto ? info.labels![i] : null;
  };
  const indent = /\n([ \t]+)\[/.exec(code.slice(call.start, call.end))?.[1] ?? '  ';
  const lines = plan.pieces.map((p) => {
    const src = pattern[p.from]!;
    // its own last bars: the pattern shifted earlier by the bars skipped
    const body = p.skip > 0 ? `${src.name ? src.text : `(${src.text})`}.early(${num(p.skip)})` : src.text;
    const label = labelOf(p.from);
    return `${indent}[${num(p.cycles)}, ${body}],${label ? `  // ${label}` : ''}`;
  });
  const callee = code.slice(call.start, (call.callee as AnyNode).end);
  const at = statementAt(code, call.start);
  return `${note}${withTempo(`${code.slice(0, at)}${end}${code.slice(at, call.start)}${callee}(\n${lines.join('\n')}\n${indent}${endRow}\n)${code.slice(call.end)}`, plan)}`;
}

/** Bars of notes the end is chosen from, at most (a very long track says its key well before that). */
export const FIT_NOTE_BARS = 64;
/** The bars to read notes from for a fit: the whole track, or its last FIT_NOTE_BARS (with no sections: its first 16). */
export function fitNoteRange(sections: readonly FitSection[]): { from: number; to: number } {
  if (!sections.length || sections[0].open) return { from: 0, to: 16 };
  const total = sections.reduce((n, s) => n + s.cycles, 0);
  return { from: Math.max(0, total - FIT_NOTE_BARS), to: total };
}
/** A track with no sections of its own, as fitPlan takes it. */
export const OPEN_TRACK: FitSection[] = [{ label: '', cycles: 1, open: true }];

export type Fitted = { ok: true; code: string; plan: FitPlan } | { ok: false; reason: 'no-sections' | 'length' | 'tempo' };
/**
 * The one way to a track of an exact length: its sections (OPEN_TRACK when it has none), its tempo, and its notes in
 * its own bars (fitNoteRange says which are needed).
 */
export function fitTrack(o: { code: string; sections: readonly FitSection[]; cps: number; seconds: number; marks?: readonly number[]; rows: readonly NoteRow[] }): Fitted {
  const r = fitPlan({ ...o, fixedTempo: tempoLocked(o.code) });
  if (!r.ok) return r;
  const { from, to } = fitNoteRange(o.sections);
  const lastBars = o.sections[0].open ? to : o.sections.at(-1)!.cycles;
  const code = fitCode(o.code, r.plan, endVoices(o.code, o.rows, Math.max(from, to - lastBars), to));
  return code ? { ok: true, code, plan: r.plan } : { ok: false, reason: 'no-sections' };
}
