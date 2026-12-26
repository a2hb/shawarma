// The tap controls of a person's own track: tempo, key, mute, level and sound of a part, each an edit of the track's
// code (the code stays the truth), with no AI. "Pass the track" (taps.ts) is the friend's side: taps as data, replayed
// on the shared code; here a tap gives new code, saved as a version like any other edit.
//
// Key, level and mute are marks at the END of a part's own expression, always in this order, each at most once:
//   const bass = note("d2 f2").s("sawtooth").lpf(320).gain(.3).add(note(2)).postgain(.7).hush()
// Back at 0, 100% or "on" the mark is gone and the code is, letter for letter, as it was.
//  - Key: `.add(note(n))`, semitones, on every expression that plays pitched notes, the drums left alone. It adds to the
//    note's number, so the steps of a maqam and its quarter tones stay exactly as they are. A track where any note
//    cannot be reached this way offers no key at all: half a track in another key is worse than no control.
//    (Not .transpose(): it silences notes written "cs3" and puts "b" with no octave eleven steps down.)
//  - Level: `.postgain(x)`, after the part's own gain and effects, so its accents and patterns stay.
//  - Mute: `.hush()`.
// A track's code is a person's own program: whatever this file does not understand for sure is not offered.
import * as walk from 'acorn-walk';
import type * as acorn from 'acorn';
import { parseProgram } from './ast';
import { isPitchedSound } from './harmony.mjs';
import { muteParts, songParts, type SongPart } from './parts';
import { findScenes } from './scenes';
import { BANK_KIT, DEFAULT_BPM, KIT_BANK, KIT_DRUMS, PLAIN_SOUND, TAP_PARTS_MAX, tempoLocked, writtenTempo, type Edit } from './taps';

type Node = acorn.Node & { [k: string]: any };

export type PartRole = 'drums' | 'bass' | 'chords' | 'lead';
export type TrackTap =
  | { kind: 'tempo'; bpm: number }
  | { kind: 'key'; at: number }
  | { kind: 'mute'; part: string; on: boolean }
  | { kind: 'level'; part: string; at: number }
  | { kind: 'sound'; part: string; to: string };

export interface TrackPart {
  id: string;
  name: string;
  sound?: string;
  role: PartRole;
  /** Mute can be written on this part. */
  canMute: boolean;
  muted: boolean;
  /** Percent of the part as it was made; null: not offered. */
  level: { at: number; min: number; max: number } | null;
  /** The sounds that suit it, with the one it plays; `current` null: several drum kits at once. */
  swap: { current: string | null; options: string[] } | null;
}
export interface TrackControls {
  tempo: { bpm: number; min: number; max: number } | null;
  /** Semitones from the key it was made in; null: not offered. */
  key: { at: number; min: number; max: number } | null;
  parts: TrackPart[];
}

export const KEY_MIN = -6;
export const KEY_MAX = 6;
export const LEVEL_MIN = 10;
export const LEVEL_MAX = 150;
export const LEVEL_STEP = 10;
export const TRACK_BPM_MIN = 40;
export const TRACK_BPM_MAX = 220;
export const BPM_STEP = 5;

/** The tempo one tap on slower (-1) or faster (1) goes to: the next multiple of BPM_STEP. */
export const tempoStep = (bpm: number, dir: 1 | -1): number =>
  dir > 0 ? (Math.floor(bpm / BPM_STEP) + 1) * BPM_STEP : (Math.ceil(bpm / BPM_STEP) - 1) * BPM_STEP;

// ---- sounds ----

/** What each role may play: all in the hosted packs (soundPacks.ts), the Arabic ones first where they suit. */
const ROLE_SOUNDS: Record<Exclude<PartRole, 'drums'>, readonly string[]> = {
  bass: ['sawtooth', 'sine', 'triangle', 'square', 'gm_acoustic_bass', 'gm_electric_bass_finger', 'gm_slap_bass_1', 'gm_synth_bass_1', 'gm_cello', 'oud'],
  chords: ['piano', 'gm_epiano1', 'oud', 'gm_acoustic_guitar_nylon', 'gm_string_ensemble_1', 'gm_choir_aahs', 'gm_drawbar_organ', 'gm_pad_warm', 'supersaw', 'triangle'],
  lead: ['oud', 'ney', 'piano', 'gm_acoustic_guitar_nylon', 'gm_flute', 'gm_violin', 'gm_trumpet', 'gm_vibraphone', 'gm_marimba', 'triangle', 'square'],
};
export const TRACK_KITS = ['kit', 'kit808', 'kit909', 'hand'] as const;
/** The kit's drums as hand drums (darbuka and riq), one to one, so going back gives the same beat. */
const HAND: Record<string, string> = {
  bd: 'darbuka_doum', sd: 'darbuka_tek', rim: 'darbuka_ka', cp: 'darbuka_slap', hh: 'riq_jingle', oh: 'riq_tek',
  lt: 'conga_low', mt: 'conga_open', ht: 'conga_high', cr: 'riq_doum',
};
const FROM_HAND: Record<string, string> = Object.fromEntries(Object.entries(HAND).map(([a, b]) => [b, a]));

/**
 * The gain a sound usually needs beside the others: the middle of the gains written for it in 497 finished tracks. A
 * swap scales the part's own gain by the two, so a piano in a synth's place is neither lost nor loud.
 */
const USUAL_GAIN: Record<string, number> = {
  sawtooth: 0.3, sine: 0.35, triangle: 0.3, square: 0.25, supersaw: 0.23, piano: 0.45, oud: 0.8, ney: 0.6,
  gm_acoustic_bass: 0.62, gm_electric_bass_finger: 0.42, gm_slap_bass_1: 0.42, gm_synth_bass_1: 0.42, gm_cello: 0.43,
  gm_epiano1: 0.45, gm_acoustic_guitar_nylon: 0.6, gm_string_ensemble_1: 0.35, gm_choir_aahs: 0.3, gm_drawbar_organ: 0.3,
  gm_pad_warm: 0.35, gm_flute: 0.55, gm_violin: 0.45, gm_trumpet: 0.6, gm_vibraphone: 0.4, gm_marimba: 0.65,
};
const GAIN_MAX = 1.2;

/** Soundfont names whose notes are hits, not pitches (harmony.mjs knows the rest). */
const GM_HITS = /^(?:sbd|sh|tom|gm_(?:taiko_drum|melodic_tom|synth_drum|woodblock|agogo|reverse_cymbal|guitar_fret_noise|breath_noise|seashore|bird_tweet|telephone|helicopter|applause|gunshot|fx_rain))$/;
const pitchedSound = (s: string) => isPitchedSound(s) && !GM_HITS.test(s);
/** Sounds that play a pitch even with no note written. */
const TUNED = /^(?:sine|sawtooth|saw|triangle|tri|square|sqr|supersaw|pulse|piano|oud|ney|gm_)/;
const soundWords = (text: string) => text.match(/[A-Za-z_]\w*/g) ?? [];

// ---- reading the code ----

/** Functions that surely give a pattern. */
const MAKERS = new Set(['s', 'sound', 'note', 'n', 'chord', 'stack', 'arrange', 'cat', 'seq', 'slowcat', 'fastcat', 'randcat', 'timecat', 'polymeter', 'polyrhythm', 'silence']);
const GROUPS = new Set(['stack', 'arrange', 'cat', 'seq', 'slowcat', 'fastcat', 'randcat', 'timecat', 'polymeter', 'polyrhythm']);
/** Calls that say what is played; `freq` is a pitch no step in the key reaches. */
const PITCH = new Set(['note', 'n', 'chord', 'freq', 'scale', 'voicing', 'voicings', 'rootNotes']);

const called = (n: Node): string | null =>
  n.type !== 'CallExpression' ? null : n.callee.type === 'Identifier' ? n.callee.name : n.callee.type === 'MemberExpression' && !n.callee.computed ? n.callee.property.name : null;
const isMethod = (n: Node) => n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && !n.callee.computed;

/** `a(…).b(…).c(…)`: what it starts with, and its method calls from first to last; null when it is not such a chain. */
function chain(expr: Node): { root: Node; methods: Node[] } | null {
  const methods: Node[] = [];
  let n = expr;
  while (isMethod(n)) { methods.unshift(n); n = n.callee.object; }
  if (n.type === 'Identifier' || n.type === 'Literal' || n.type === 'TemplateLiteral') return { root: n, methods };
  return n.type === 'CallExpression' && n.callee.type === 'Identifier' ? { root: n, methods } : null;
}
const calls = (n: Node): Node[] => { const out: Node[] = []; walk.full(n, (x: Node) => { if (called(x)) out.push(x); }); return out; };
const literal = (n: Node | undefined, code: string): string | null =>
  !n ? null : n.type === 'Literal' && typeof n.value === 'string' ? n.value : n.type === 'TemplateLiteral' && !n.expressions.length ? code.slice(n.start + 1, n.end - 1) : null;

interface Marks { key: number; postgain: number; hush: boolean }
interface Marked { /** The expression without its marks. */ base: Node; end: number; marks: Marks }
const NO_MARKS: Marks = { key: 0, postgain: 1, hush: false };
const RANK: Record<string, number> = { add: 0, postgain: 1, hush: 2 };
const plainNumber = (n: Node | undefined): number | null =>
  n?.type === 'Literal' && typeof n.value === 'number' ? n.value : n?.type === 'UnaryExpression' && n.operator === '-' && typeof n.argument.value === 'number' ? -n.argument.value : null;

/** An expression and the marks at its end. */
function readMarks(expr: Node, code: string): Marked {
  const marks = { ...NO_MARKS };
  let base = expr;
  let rank = 3;
  while (isMethod(base)) {
    const name = called(base)!;
    const r = RANK[name];
    if (r === undefined || r >= rank) break;
    const args = base.arguments as Node[];
    if (/\/[/*]/.test(code.slice(base.callee.object.end, base.end))) break;   // a comment in between is the person's: leave it
    if (name === 'hush') { if (args.length) break; marks.hush = true; } else {
      const arg = name === 'add' ? (args.length === 1 && args[0].type === 'CallExpression' && args[0].callee.type === 'Identifier' && called(args[0]) === 'note' && args[0].arguments.length === 1 ? args[0].arguments[0] as Node : undefined) : args.length === 1 ? args[0] : undefined;
      const v = plainNumber(arg);
      if (v === null || (name === 'postgain' && v < 0)) break;
      if (name === 'add') marks.key = v; else marks.postgain = v;
    }
    rank = r;
    base = base.callee.object;
  }
  return { base, end: expr.end, marks };
}
const num = (x: number) => String(Number(x.toFixed(3))).replace(/^(-?)0\./, '$1.');
const marksText = (m: Marks) => `${m.key ? `.add(note(${num(m.key)}))` : ''}${m.postgain !== 1 ? `.postgain(${num(m.postgain)})` : ''}${m.hush ? '.hush()' : ''}`;
const remark = (at: Marked, change: Partial<Marks>): Edit => ({ from: at.base.end, to: at.end, insert: marksText({ ...at.marks, ...change }) });

interface Track {
  code: string;
  ast: Node;
  /** Every top-level pattern: the consts by name, then the blocks and the expressions. */
  consts: Map<string, Node>;
  roots: Node[];
  parts: { part: SongPart; root: Node | null }[];
}

function readTrack(code: string): Track | null {
  const ast = parseProgram(code) as Node | null;
  if (!ast) return null;
  const consts = new Map<string, Node>();
  const roots: Node[] = [];
  for (const st of ast.body as Node[]) {
    if (st.type === 'VariableDeclaration') for (const d of st.declarations as Node[]) { if (d.id.type === 'Identifier' && d.init) consts.set(d.id.name, d.init); }
    else if (st.type === 'LabeledStatement') { if (st.body.type === 'ExpressionStatement') roots.push(st.body.expression); }
    else if (st.type === 'ExpressionStatement') roots.push(st.expression);
  }
  const scenes = findScenes(code);
  const parts = songParts(code)
    // a part that holds a scene of a board is not a part of the music: muting it would silence the scene
    .filter((p) => !scenes.some((s) => p.span.from <= s.entry.from && p.span.to >= s.entry.to))
    .slice(0, TAP_PARTS_MAX)
    .map((part) => ({ part, root: rootOf(part, ast) }));
  return { code, ast, consts, roots, parts };
}

/** The part's own expression in the tree (a const's value, a block's pattern, an argument of the stack). */
function rootOf(part: SongPart, ast: Node): Node | null {
  if (part.id.startsWith('label:')) {
    const st = (ast.body as Node[])[Number(part.id.slice(6))];
    return st?.body?.type === 'ExpressionStatement' ? st.body.expression : null;
  }
  let hit: Node | null = null;
  walk.full(ast, (n: Node) => { if (!hit && n.start === part.span.from && n.end === part.span.to && /Expression$|^Identifier$/.test(n.type) && n.type !== 'MemberExpression') hit = n; });
  return hit;
}

/** Whether `expr` is a pattern for sure, so that a mark can stand at its end. */
function isPattern(expr: Node, t: Track, depth = 0): boolean {
  const c = chain(expr);
  if (!c || depth > 8) return false;
  if (c.root.type === 'CallExpression') return MAKERS.has(c.root.callee.name) && !t.consts.has(c.root.callee.name);
  if (c.root.type === 'Identifier') { const init = t.consts.get(c.root.name); return Boolean(init) && isPattern(init!, t, depth + 1); }
  return c.methods.some((m) => PITCH.has(called(m)!) || called(m) === 's' || called(m) === 'sound');   // "c3 e3".note()
}

// ---- key ----

class NoKey extends Error {}

/** Every expression whose notes move with the key. Throws NoKey when a note is written where no mark reaches it. */
function keyTargets(t: Track): Node[] {
  const { code, consts } = t;
  const out: Node[] = [];
  /** Consts that already move (they, or something in them, carry a mark). */
  const moving = new Set<string>();
  const notes = (n: Node) => calls(n).some((x) => PITCH.has(called(x)!));
  const names = (n: Node) => { const s = new Set<string>(); walk.full(n, (x: Node) => { if (x.type === 'Identifier') s.add(x.name); }); return s; };
  const usesMoving = (n: Node) => [...names(n)].some((x) => moving.has(x));
  /** What the pattern's sounds are: pitched, hits, both, or unknown. */
  const kindOf = (n: Node): 'pitched' | 'hits' | 'mixed' | 'none' => {
    let up = false, hit = false;
    for (const x of calls(n)) {
      const f = called(x);
      if (f !== 's' && f !== 'sound') continue;
      if (!(x.arguments as Node[]).length) continue;
      const text = literal(x.arguments[0], code);
      if (text === null) throw new NoKey();
      for (const w of soundWords(text)) if (pitchedSound(w)) up = true; else hit = true;
    }
    return up && hit ? 'mixed' : up ? 'pitched' : hit ? 'hits' : 'none';
  };

  const visit = (expr: Node): void => {
    if (expr.type === 'ArrayExpression') { for (const e of expr.elements as (Node | null)[]) if (e) visit(e); return; }
    if (expr.type === 'Identifier' || expr.type === 'Literal' || expr.type === 'TemplateLiteral') return;
    const base = readMarks(expr, code).base;
    if (!notes(base) && !usesMoving(base)) {
      // no notes: drums and recordings; a tuned sound with no note plays one fixed pitch that cannot move
      if (calls(base).some((x) => (called(x) === 's' || called(x) === 'sound') && soundWords(literal(x.arguments[0], code) ?? '').some((w) => TUNED.test(w) && pitchedSound(w)))) throw new NoKey();
      return;
    }
    const c = chain(base);
    if (!c) throw new NoKey();
    if (calls(base).some((x) => called(x) === 'freq')) throw new NoKey();
    const kind = kindOf(base);
    if (kind === 'hits' && !usesMoving(base)) return;

    const root = c.root;
    if (root.type === 'Identifier') {
      // made from another part: it moves with that one, unless it writes notes of its own
      const own = c.methods.filter((m) => PITCH.has(called(m)!));
      if (!moving.has(root.name)) { if (!consts.has(root.name) || kind === 'mixed' || c.methods.some((m) => usesMovingArgs(m))) throw new NoKey(); if (notes(base)) target(expr); return; }
      if (own.length || kind === 'hits' || kind === 'mixed' || c.methods.some((m) => usesMovingArgs(m))) throw new NoKey();
      return;
    }
    if (root.type === 'CallExpression' && GROUPS.has(root.callee.name) && !consts.has(root.callee.name)) {
      const says = c.methods.some((m) => { const f = called(m)!; return PITCH.has(f) || f === 's' || f === 'sound'; });
      if (!says) {
        // the chain after the group only shapes it: go in, but not when it brings notes of another part along
        for (const m of c.methods) if (usesMovingArgs(m) || (calls(argsOf(m)).some((x) => called(x) === 's' || called(x) === 'sound'))) throw new NoKey();
        for (const a of root.arguments as Node[]) { if (a.type === 'SpreadElement') throw new NoKey(); visit(a); }
        return;
      }
    } else if (root.type === 'CallExpression' && !MAKERS.has(root.callee.name)) throw new NoKey();
    if (kind === 'mixed' || kind === 'hits' || usesMoving(base)) throw new NoKey();
    target(expr);
  };
  const argsOf = (m: Node): Node => ({ type: 'ArrayExpression', elements: m.arguments, start: m.start, end: m.end }) as unknown as Node;
  const usesMovingArgs = (m: Node) => usesMoving(argsOf(m));
  const target = (expr: Node) => {
    // n() picks a recording, not a pitch, unless a scale or a chord reads it
    const f = new Set(calls(expr).map((x) => called(x)));
    if (f.has('n') && !f.has('scale') && !f.has('voicing') && !f.has('note')) throw new NoKey();
    if (f.has('chord') && !f.has('voicing') && !f.has('voicings') && !f.has('rootNotes')) throw new NoKey();
    out.push(expr);
  };

  for (const [name, init] of consts) {
    if (/Function/.test(init.type)) { if (notes(init) && kindOf(init) !== 'hits') throw new NoKey(); continue; }
    if (init.type === 'Identifier') { if (moving.has(init.name)) moving.add(name); continue; }
    if (!notes(init) && !usesMoving(init) && !chain(init)) continue;   // a number, a list, a slider's sum
    const before = out.length;
    visit(init);
    if (out.length > before || usesMoving(init)) moving.add(name);
  }
  for (const r of t.roots) visit(r);
  return out;
}

const keyOf = (targets: Marked[]): number => {
  const count = new Map<number, number>();
  for (const x of targets) count.set(x.marks.key, (count.get(x.marks.key) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
};

function readKey(t: Track): { at: number; targets: Marked[] } | null {
  try {
    const targets = keyTargets(t).map((e) => readMarks(e, t.code));
    return targets.length && targets.every((x) => isPattern(x.base, t)) ? { at: keyOf(targets), targets } : null;
  } catch (e) {
    if (e instanceof NoKey) return null;
    throw e;
  }
}

// ---- the parts ----

interface Swap { current: string | null; options: string[]; edits(to: string): Edit[] }

function roleOf(p: SongPart, root: Node | null, code: string, words: string[]): PartRole {
  if (p.sound === 'drums' || (words.length > 0 && words.every((w) => KIT_DRUMS.has(w) || w in FROM_HAND))) return 'drums';
  const name = p.name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  if (/bass|\bsub\b|808|باص/.test(name) || words.some((w) => /bass/.test(w))) return 'bass';
  if (/chord|pad|string|stab|choir|harmon|keys|comp/.test(name)) return 'chords';
  if (/lead|melod|solo|tune|hook|riff|arp/.test(name)) return 'lead';
  const text = root ? code.slice(root.start, root.end) : '';
  return /\bchord\(|\.voicings?\(|\bnote\(\s*["'`][^"'`]*\[[^\]"'`]*,/.test(text) ? 'chords' : 'lead';
}

function swapOf(root: Node, role: PartRole, code: string): Swap | null {
  const all = calls(root);
  const sounds = all.filter((x) => called(x) === 's' || called(x) === 'sound');
  const args = sounds.map((x) => x.arguments[0] as Node | undefined);
  if (!sounds.length || sounds.some((x, i) => x.arguments.length !== 1 || args[i]!.type !== 'Literal' || typeof args[i]!.value !== 'string')) return null;
  const words = args.map((a) => soundWords(a!.value));
  const quoted = (n: Node, s: string): Edit => ({ from: n.start, to: n.end, insert: `${code[n.start]}${s}${code[n.start]}` });
  const banks = all.filter((x) => called(x) === 'bank');

  if (role === 'drums') {
    const flat = words.flat();
    const kit = flat.every((w) => KIT_DRUMS.has(w));
    if (!flat.length || (!kit && !flat.every((w) => w in FROM_HAND))) return null;
    if (banks.some((b) => !isMethod(b) || b.arguments.length !== 1 || b.arguments[0].type !== 'Literal' || !(b.arguments[0].value in BANK_KIT))) return null;
    // the bank over each hit: written on it, or on a group around it
    const over = sounds.map((x) => banks.filter((b) => b.callee.object.start <= x.start && b.callee.object.end >= x.end));
    if (over.some((b) => b.length > 1) || (!kit && banks.length)) return null;
    if (banks.some((b) => !over.some((o) => o[0] === b))) return null;
    const kits = new Set(over.map((b) => BANK_KIT[b.length ? b[0].arguments[0].value : '']));
    const tuned = all.some((x) => PITCH.has(called(x)!));   // notes on the hits: the hand drums would play them as pitches
    const rename = (map: Record<string, string>) => args.map((a) => quoted(a!, String(a!.value).replace(/[A-Za-z_]\w*/g, (w) => map[w] ?? w)));
    const drop = (b: Node): Edit => ({ from: b.callee.object.end, to: b.end, insert: '' });
    return {
      current: !kit ? 'hand' : kits.size === 1 ? [...kits][0] : null,
      options: TRACK_KITS.filter((k) => k !== 'hand' || !kit || !tuned),
      edits: (to) => {
        if (to === 'hand') return [...rename(HAND), ...banks.map(drop)];
        const bank = KIT_BANK[to];
        const names = kit ? [] : rename(FROM_HAND);
        if (!bank) return [...names, ...banks.map(drop)];
        return [...names, ...banks.map((b) => quoted(b.arguments[0], bank)), ...sounds.flatMap((x, i) => (over[i].length ? [] : [{ from: x.end, to: x.end, insert: `.bank("${bank}")` }]))];
      },
    };
  }

  if (banks.length) return null;
  const named = new Set(args.map((a) => String(a!.value)));
  const current = [...named][0];
  if (named.size !== 1 || !PLAIN_SOUND.test(current) || !pitchedSound(current)) return null;
  // a recording that plays by itself (no notes) is itself, not an instrument
  if (!all.some((x) => PITCH.has(called(x)!) && called(x) !== 'freq')) return null;
  if (all.some((x) => called(x) === 'n') && !all.some((x) => ['scale', 'voicing', 'note'].includes(called(x)!))) return null;
  const list = ROLE_SOUNDS[role];
  const gains = all.filter((x) => called(x) === 'gain' && isMethod(x) && x.arguments.length === 1 && x.arguments[0].type === 'Literal' && typeof x.arguments[0].value === 'number').map((x) => x.arguments[0] as Node);
  return {
    current, options: list.includes(current) ? [...list] : [current, ...list],
    edits: (to) => {
      const by = USUAL_GAIN[to] && USUAL_GAIN[current] ? USUAL_GAIN[to] / USUAL_GAIN[current] : 1;
      return [
        ...args.map((a) => quoted(a!, to)),
        ...(by === 1 ? [] : gains.map((g) => ({ from: g.start, to: g.end, insert: num(Number(Math.min(Math.max(GAIN_MAX, g.value), g.value * by).toFixed(2))) }))),
      ];
    },
  };
}

interface ReadPart { view: TrackPart; at: Marked | null; swap: Swap | null }

function readParts(t: Track): ReadPart[] {
  const marked = t.parts.map(({ root }) => (root && isPattern(root, t) ? readMarks(root, t.code) : null));
  const ownLevel = marked.filter((m) => m && m.marks.postgain !== 1).length;
  // a level written anywhere else would be overruled, or overrule: then none is offered
  const otherLevel = calls(t.ast).filter((x) => called(x) === 'postgain').length > ownLevel;
  const ids = t.parts.map(({ part }) => (part.id.startsWith('const:') ? part.id.slice(6) : null));
  const uses = t.parts.map(({ root }) => { const s = new Set<string>(); if (root) walk.full(root, (x: Node) => { if (x.type === 'Identifier') s.add(x.name); }); return s; });
  return t.parts.map(({ part, root }, i) => {
    const words = root ? calls(root).filter((x) => called(x) === 's' || called(x) === 'sound').flatMap((x) => soundWords(literal(x.arguments[0], t.code) ?? '')) : [];
    const role = roleOf(part, root, t.code, words);
    const at = marked[i];
    const linked = ids.some((id, k) => k !== i && id !== null && (uses[i].has(id) || (ids[i] !== null && uses[k].has(ids[i]!))));
    const swap = at ? swapOf(at.base, role, t.code) : null;
    const level = Math.round((at?.marks.postgain ?? 1) * 100);
    return {
      at, swap,
      view: {
        id: part.id, name: part.name, ...(part.sound ? { sound: part.sound } : {}), role,
        canMute: at !== null, muted: at?.marks.hush ?? false,
        level: at && !otherLevel && !linked ? { at: level, min: Math.min(LEVEL_MIN, level), max: Math.max(LEVEL_MAX, level) } : null,
        swap: swap && { current: swap.current, options: swap.options },
      },
    };
  });
}

/** Patterns registered by name (.p) play apart from the code's last line: nothing here reaches them. */
const registers = (t: Track) => calls(t.ast).some((x) => isMethod(x) && /^(?:p|d\d|p\d|q|q\d)$/.test(called(x)!));
/** Nothing to tap: no code, or none that plays. */
const silentCode = (t: Track) => !t.roots.length || !calls(t.ast).some((x) => MAKERS.has(called(x)!));

function readTempo(code: string): TrackControls['tempo'] {
  // a board's scenes carry their own tempo, and .cpm() is one no line at the top changes
  if (tempoLocked(code) || /\.cpm\s*\(/.test(code) || findScenes(code).some((s) => s.cpm !== undefined)) return null;
  const bpm = Number((writtenTempo(code)?.bpm ?? DEFAULT_BPM).toFixed(1));
  return { bpm, min: Math.min(TRACK_BPM_MIN, bpm), max: Math.max(TRACK_BPM_MAX, bpm) };
}

/** What a person may tap on this track. */
export function trackControls(code: string): TrackControls {
  const t = readTrack(code);
  if (!t || registers(t) || silentCode(t)) return { tempo: null, key: null, parts: [] };
  const key = readKey(t);
  return { tempo: readTempo(code), key: key && { at: key.at, min: Math.min(KEY_MIN, key.at), max: Math.max(KEY_MAX, key.at) }, parts: readParts(t).map((p) => p.view) };
}

function applyEdits(code: string, edits: Edit[]): string | null {
  let out = code;
  let floor = Infinity;
  for (const e of [...edits].sort((a, b) => b.from - a.from || b.to - a.to)) {
    if (e.to > floor) return null;
    out = out.slice(0, e.from) + e.insert + out.slice(e.to);
    floor = e.from;
  }
  return out;
}

function tempoEdits(code: string, bpm: number): Edit[] {
  const now = writtenTempo(code);
  if (!now) return [{ from: 0, to: 0, insert: `setcpm(${num(bpm)}/4)\n` }];
  const edits: Edit[] = [{ from: now.from, to: now.to, insert: now.fn === 'cpm' ? `${num(bpm)}/4` : num(bpm / 240) }];
  // the comment beside it that says the old tempo says the new one
  const line = code.slice(now.to, (code.indexOf('\n', now.to) + 1 || code.length + 1) - 1);
  const said = /(\/\/.*?)(\d+(?:\.\d+)?)(?=\s*bpm\b)/i.exec(line);
  if (said && Math.abs(Number(said[2]) - now.bpm) < 1) { const from = now.to + said.index + said[1].length; edits.push({ from, to: from + said[2].length, insert: num(bpm) }); }
  return edits;
}

/** The code after one tap; null when the track does not offer it (the code is then left alone). */
export function applyTap(code: string, tap: TrackTap): string | null {
  const t = readTrack(code);
  if (!t || registers(t) || silentCode(t)) return null;
  let edits: Edit[] | null = null;
  if (tap.kind === 'tempo') {
    const tempo = readTempo(code);
    if (tempo && tap.bpm >= tempo.min && tap.bpm <= tempo.max) edits = tempoEdits(code, tap.bpm);
  } else if (tap.kind === 'key') {
    const key = readKey(t);
    if (key && Number.isInteger(tap.at) && tap.at >= Math.min(KEY_MIN, key.at) && tap.at <= Math.max(KEY_MAX, key.at)) edits = key.targets.map((x) => remark(x, { key: x.marks.key + tap.at - key.at }));
  } else {
    const parts = readParts(t);
    const p = parts.find((x) => x.view.id === tap.part);
    if (!p?.at) return null;
    if (tap.kind === 'mute') {
      // the last part that plays stays on: a track with every part off is a silent track
      if (!tap.on || parts.some((x) => x !== p && !x.view.muted)) edits = [remark(p.at, { hush: tap.on })];
    } else if (tap.kind === 'level') {
      const l = p.view.level;
      if (l && tap.at >= l.min && tap.at <= l.max) edits = [remark(p.at, { postgain: tap.at / 100 })];
    } else if (p.swap?.options.includes(tap.to)) edits = tap.to === p.swap.current ? [] : p.swap.edits(tap.to);
  }
  const out = edits && applyEdits(code, edits);
  return out !== null && parseProgram(out) ? out : null;
}

/** The code that plays one part alone, a muted one too (a copy, for playing only). */
export function soloPartCode(code: string, id: string): string {
  const open = applyTap(code, { kind: 'mute', part: id, on: false }) ?? code;
  return muteParts(open, new Set(songParts(open).map((p) => p.id).filter((x) => x !== id)));
}
