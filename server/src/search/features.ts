// Static features of a piece of Strudel code: the sounds it plays, its tempo, the functions it calls and
// its arrange() section labels. Uses the shared AST tools (acorn) so it works on fragments that do not
// run on their own (a single layer or section); unparseable code falls back to regular expressions.
import { arrangeInfo, parseProgram } from '@shawarma/shared';
import type { ChunkFeatures } from './types';

type Node = { type: string; start: number; end: number; [k: string]: any };

const SOUND_FNS = new Set(['s', 'sound']);
// plain JavaScript calls that say nothing about the music
const JS_NOISE = new Set([
  'map', 'forEach', 'filter', 'reduce', 'push', 'join', 'split', 'slice', 'concat', 'includes', 'indexOf', 'fill',
  'floor', 'ceil', 'round', 'random', 'abs', 'min', 'max', 'pow', 'sqrt', 'sin', 'cos', 'log', 'warn', 'error',
  'keys', 'values', 'entries', 'from', 'of', 'toString', 'toFixed', 'parseInt', 'parseFloat', 'Number', 'String',
  'Array', 'Object', 'Math', 'console', 'require', 'then', 'catch', 'replace', 'trim', 'repeat', 'flat', 'flatMap',
]);

/** Sound names in a mini-notation string: "bd*2 [hh:3 sd]" -> bd, hh, sd. */
export function miniSoundNames(mini: string): string[] {
  const out: string[] = [];
  for (const m of mini.matchAll(/(?<![\w.#])([A-Za-z][\w-]*)(?::[\w.]+)*/g)) out.push(m[1]);
  return out;
}

function children(n: Node): Node[] {
  const out: Node[] = [];
  for (const k of Object.keys(n)) {
    if (k === 'type' || k === 'start' || k === 'end') continue;
    const v = n[k];
    if (Array.isArray(v)) { for (const c of v) if (c && typeof c.type === 'string') out.push(c); }
    else if (v && typeof v === 'object' && typeof v.type === 'string') out.push(v);
  }
  return out;
}

/** Visits every node, parents first; a visitor that returns false skips that node's children. */
export function walk(n: Node, visit: (n: Node) => void | boolean): void {
  if (visit(n) === false) return;
  for (const c of children(n)) walk(c, visit);
}

function stringValue(n: Node | undefined): string | null {
  if (!n) return null;
  if (n.type === 'Literal' && typeof n.value === 'string') return n.value;
  if (n.type === 'TemplateLiteral') return n.quasis.map((q: any) => q.value.cooked ?? '').join(' ');
  return null;
}

/** Numeric value of a literal or a + - * / expression of literals (setcpm(120/4)). */
function numberValue(n: Node | undefined): number | null {
  if (!n) return null;
  if (n.type === 'Literal' && typeof n.value === 'number') return n.value;
  if (n.type === 'ParenthesizedExpression') return numberValue(n.expression);
  if (n.type === 'UnaryExpression' && n.operator === '-') { const v = numberValue(n.argument); return v === null ? null : -v; }
  if (n.type === 'BinaryExpression') {
    const a = numberValue(n.left), b = numberValue(n.right);
    if (a === null || b === null) return null;
    switch (n.operator) { case '+': return a + b; case '-': return a - b; case '*': return a * b; case '/': return b ? a / b : null; }
  }
  return null;
}

const calleeName = (n: Node): string | null =>
  n.callee.type === 'Identifier' ? n.callee.name
    : n.callee.type === 'MemberExpression' && !n.callee.computed && n.callee.property.type === 'Identifier' ? n.callee.property.name
      : null;

const sortedUnique = (xs: Iterable<string>) => [...new Set(xs)].sort();
const round = (x: number) => Math.round(x * 10000) / 10000;

export function codeFeatures(code: string): ChunkFeatures {
  const ast = parseProgram(code) as unknown as Node | null;
  const sounds: string[] = [];
  const banks: string[] = [];
  const functions: string[] = [];
  let cps: number | undefined;
  if (ast) {
    walk(ast, (n) => {
      if (n.type !== 'CallExpression') return;
      const name = calleeName(n);
      if (!name) return;
      if (!JS_NOISE.has(name)) functions.push(name);
      const arg = n.arguments[0] as Node | undefined;
      if (SOUND_FNS.has(name)) { const s = stringValue(arg); if (s) sounds.push(...miniSoundNames(s)); }
      if (name === 'piano' && n.arguments.length === 0) sounds.push('piano');   // .piano() sets s("piano")
      if (name === 'bank') { const s = stringValue(arg); if (s) banks.push(...miniSoundNames(s)); }
      if (name === 'setcps' || name === 'setCps') { const v = numberValue(arg); if (v !== null) cps = v; }
      if (name === 'setcpm' || name === 'setCpm' || name === 'cpm') { const v = numberValue(arg); if (v !== null) cps = v / 60; }
    });
  } else {
    for (const m of code.matchAll(/\b(?:s|sound)\(\s*["'`]([^"'`]*)["'`]/g)) sounds.push(...miniSoundNames(m[1]));
    for (const m of code.matchAll(/\.bank\(\s*["'`]([^"'`]*)["'`]/g)) banks.push(...miniSoundNames(m[1]));
    for (const m of code.matchAll(/(?:^|[^\w$])([A-Za-z_$][\w$]*)\s*\(/g)) if (!JS_NOISE.has(m[1])) functions.push(m[1]);
    const t = code.match(/\bset(cps|cpm)\(\s*([\d.]+)(?:\s*\/\s*([\d.]+))?\s*\)/i);
    if (t) { const v = Number(t[2]) / (t[3] ? Number(t[3]) : 1); cps = t[1].toLowerCase() === 'cpm' ? v / 60 : v; }
  }
  const out: ChunkFeatures = {};
  if (sounds.length) out.sounds = sortedUnique(sounds);
  if (banks.length) out.banks = sortedUnique(banks);
  if (cps !== undefined && Number.isFinite(cps) && cps > 0) out.cps = round(cps);
  if (functions.length) out.functions = sortedUnique(functions).filter((f) => !['if', 'for', 'while', 'switch', 'function', 'return'].includes(f));
  const labels = ast ? arrangeInfo(code).labels : null;
  if (labels?.length) out.sections = labels;
  return out;
}

/** Merge features of several pieces (e.g. examples of one function). */
export function mergeFeatures(parts: ChunkFeatures[]): ChunkFeatures {
  const out: ChunkFeatures = {};
  const cat = (k: 'sounds' | 'banks' | 'functions' | 'sections') => {
    const all = parts.flatMap((p) => p[k] ?? []);
    if (all.length) out[k] = k === 'sections' ? all : sortedUnique(all);
  };
  cat('sounds'); cat('banks'); cat('functions'); cat('sections');
  const cps = parts.find((p) => p.cps !== undefined)?.cps;
  if (cps !== undefined) out.cps = cps;
  return out;
}
