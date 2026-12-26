// The parts of a song, for the player view (Show code off): the patterns a person would mute one at a
// time. Found in this order: top-level `const name = <pattern>` used later in the song, `name: <pattern>`
// or `$: <pattern>` blocks, else the arguments of a top-level stack(...). Muting rewrites a copy of the
// code that is only played, never saved: a const's pattern becomes `silence`, a block gets Strudel's `_`
// prefix, a stack argument becomes `silence`.
import * as walk from 'acorn-walk';
import type * as acorn from 'acorn';
import { arrangeLayout, parseProgram } from './ast';
import type { Range } from './types';

type Node = acorn.Node & { [k: string]: any };

export interface SongPart {
  /** Stable while the code keeps the same shape: `const:drums`, `label:2`, `stack:1`. */
  id: string;
  name: string;
  /** What muting it replaces, and with what. */
  mute: Range & { insert: string };
  /** The part's own code (a const's pattern, a whole block, a stack argument): compared to mark a change. */
  span: Range;
  /** What it plays ("drums" for drum sounds, else its first sound or synth), when the code says: for a readable name. */
  sound?: string;
}

const DRUMS = /^(bd|sd|hh|oh|cp|rim|lt|mt|ht|cr|rd|cb|sh|perc|tom|darbuka|riq|doum|tek|ka)\b/;

/** "drums" for drum sounds, else the sound or synth the pattern plays ("sawtooth", "piano"), else null. */
function soundName(n: Node, code: string): string | null {
  let sample: string | null = null;
  let synth: string | null = null;
  walk.full(n, (x: Node) => {
    if (x.type !== 'CallExpression') return;
    const name = x.callee.type === 'Identifier' ? x.callee.name : x.callee.type === 'MemberExpression' ? x.callee.property?.name : null;
    const arg = x.arguments[0] as Node | undefined;
    const text = arg && (arg.type === 'Literal' && typeof arg.value === 'string' ? arg.value : arg.type === 'TemplateLiteral' ? code.slice(arg.start + 1, arg.end - 1) : null);
    if (!text) return;
    const first = /[a-z][a-z0-9_]*/i.exec(text)?.[0];
    if (!first) return;
    if ((name === 's' || name === 'sound') && x.callee.type === 'Identifier') sample ??= first;
    else if (name === 's' || name === 'sound') synth ??= first;
    else if (name === 'bank') synth ??= `${first} drums`;
  });
  const pick = sample ?? synth;
  if (!pick) return null;
  return DRUMS.test(pick) ? 'drums' : pick;
}

const callName = (n: Node): string | null => (n.type === 'CallExpression' && n.callee.type === 'Identifier' ? n.callee.name : null);

/** The stack(...) call at the root of `e` (stack(a, b).room(.3) counts too). */
function rootStack(e: Node): Node | null {
  let n: Node | null = e;
  while (n) {
    if (callName(n) === 'stack') return n;
    n = n.type === 'CallExpression' && n.callee.type === 'MemberExpression' ? n.callee.object : null;
  }
  return null;
}

const uniqueNames = (parts: SongPart[]): SongPart[] => {
  const seen = new Map<string, number>();
  for (const p of parts) seen.set(p.name, (seen.get(p.name) ?? 0) + 1);
  const n = new Map<string, number>();
  return parts.map((p) => {
    if ((seen.get(p.name) ?? 0) < 2) return p;
    const k = (n.get(p.name) ?? 0) + 1;
    n.set(p.name, k);
    return { ...p, name: `${p.name} ${k}` };
  });
};

export function songParts(code: string): SongPart[] {
  const ast = parseProgram(code);
  if (!ast) return [];
  const body = ast.body as Node[];
  const parts: SongPart[] = [];

  // const name = <pattern>, used further down
  for (const st of body) {
    if (st.type !== 'VariableDeclaration') continue;
    for (const d of st.declarations as Node[]) {
      if (d.id.type !== 'Identifier' || !d.init || !/CallExpression|MemberExpression/.test(d.init.type)) continue;
      const name = d.id.name as string;
      let used = false;
      walk.full(ast, (x: Node) => { if (!used && x.type === 'Identifier' && x.name === name && x.start > d.end) used = true; });
      const sound = used ? soundName(d.init, code) : null;
      if (!sound) continue;
      parts.push({ id: `const:${name}`, name, mute: { from: d.init.start, to: d.init.end, insert: 'silence' }, span: { from: d.init.start, to: d.init.end }, sound });
    }
  }
  if (parts.length) return parts;

  // name: <pattern> and $: <pattern> blocks (a leading _ is Strudel's mute)
  body.forEach((st, i) => {
    if (st.type !== 'LabeledStatement' || st.label.name.startsWith('_')) return;
    const label = st.label.name as string;
    const sound = soundName(st.body, code);
    const name = label === '$' ? sound ?? `Part ${parts.length + 1}` : label;
    parts.push({ id: `label:${i}`, name, mute: { from: st.label.start, to: st.label.start, insert: '_' }, span: { from: st.start, to: st.end }, ...(sound ? { sound } : {}) });
  });
  if (parts.length) return uniqueNames(parts);

  // stack(a, b, c) as the song itself
  const last = [...body].reverse().find((st) => st.type === 'ExpressionStatement');
  const stack = last ? rootStack(last.expression) : null;
  if (!stack || stack.arguments.length < 2) return [];
  (stack.arguments as Node[]).forEach((a, i) => {
    if (a.type === 'SpreadElement') return;
    const sound = a.type === 'Identifier' ? null : soundName(a, code);
    const name = a.type === 'Identifier' ? a.name : sound ?? `Part ${i + 1}`;
    parts.push({ id: `stack:${i}`, name, mute: { from: a.start, to: a.end, insert: 'silence' }, span: { from: a.start, to: a.end }, ...(sound ? { sound } : {}) });
  });
  return uniqueNames(parts);
}

/** The code with the given parts muted (for playing only). */
export function muteParts(code: string, muted: ReadonlySet<string>): string {
  const edits = songParts(code).filter((p) => muted.has(p.id)).map((p) => p.mute).sort((a, b) => b.from - a.from);
  let out = code;
  for (const e of edits) out = out.slice(0, e.from) + e.insert + out.slice(e.to);
  return out;
}

/**
 * Where each part plays, for the player's track lanes: `plays[part][section]`, one column per section of
 * the last arrange() (one column for a song without one). A part plays in a section when the section's
 * pattern names it, directly or through a const the section names (`const groove = stack(drums, bass)`).
 * Labelled blocks and stack arguments are the whole song, so they play everywhere.
 */
export function partLanes(code: string): { parts: SongPart[]; sections: number; plays: boolean[][] } {
  const parts = songParts(code);
  const layout = arrangeLayout(code);
  if (!layout) return { parts, sections: 1, plays: parts.map(() => [true]) };
  const ast = parseProgram(code);
  const inits = new Map<string, string>();
  for (const st of (ast?.body ?? []) as Node[]) {
    if (st.type !== 'VariableDeclaration') continue;
    for (const d of st.declarations as Node[]) if (d.id?.type === 'Identifier' && d.init) inits.set(d.id.name, code.slice(d.init.start, d.init.end));
  }
  const names = (text: string) => new Set(text.match(/[A-Za-z_$][\w$]*/g) ?? []);
  const sectionNames = layout.entries.map((r) => {
    const own = names(code.slice(r.from, r.to));
    // one level through a named pattern: arrange([8, groove]) with const groove = stack(drums, bass)
    for (const n of [...own]) { const init = inits.get(n); if (init) for (const m of names(init)) own.add(m); }
    return own;
  });
  const plays = parts.map((p) => {
    if (!p.id.startsWith('const:')) return sectionNames.map(() => true);
    const name = p.id.slice('const:'.length);
    return sectionNames.map((s) => s.has(name));
  });
  return { parts, sections: layout.entries.length, plays };
}

/**
 * What a proposed change does to the parts, for the player: parts of `after` that are new or whose own code changed
 * (by name), and the parts of `before` it removes.
 */
export function partChanges(before: string, after: string): { added: Set<string>; changed: Set<string>; removed: SongPart[] } {
  const was = new Map(songParts(before).map((p) => [p.name, before.slice(p.span.from, p.span.to)]));
  const now = songParts(after);
  const names = new Set(now.map((p) => p.name));
  const added = new Set<string>();
  const changed = new Set<string>();
  for (const p of now) {
    const old = was.get(p.name);
    if (old === undefined) added.add(p.name);
    else if (old.replace(/\s+/g, ' ').trim() !== after.slice(p.span.from, p.span.to).replace(/\s+/g, ' ').trim()) changed.add(p.name);
  }
  return { added, changed, removed: songParts(before).filter((p) => !names.has(p.name)) };
}
