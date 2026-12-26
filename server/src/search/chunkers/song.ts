// Songs -> chunks: one chunk for the whole song and, when the song is longer than one chunk, one per
// arrange() section, stack() layer or `$:` block. Used for people's own songs (kind 'song').
import { arrangeInfo, parseProgram } from '@shawarma/shared';
import { codeFeatures, walk } from '../features';
import { MAX_CHUNK_CHARS, type Chunk, type ChunkFeatures, type ChunkKind } from '../types';

type Node = { type: string; start: number; end: number; [k: string]: any };

export interface SongChunkOptions {
  kind: Extract<ChunkKind, 'song'>;
  /** sourceRef of the whole-song chunk; parts get `${refBase}#section-2`, `#layer-1`, `#block-3`. */
  refBase: string;
  title: string;
  /** Added to every chunk's features (the project id and name). */
  extra?: ChunkFeatures;
  /** Sounds known from running the song (inspection); merged into the whole-song chunk. */
  sounds?: string[];
}

interface Part { label: string; ref: string; code: string }

/**
 * Indexing work stays small whatever is saved: longer code gets only the whole-song chunk (its features
 * from the first part of the code), and a song never has more chunks than this.
 */
export const MAX_INDEX_CODE_CHARS = 64_000;
export const MAX_SONG_CHUNKS = 50;
const MAX_PARTS = MAX_SONG_CHUNKS - 1;

const cut = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 40).replace(/\n[^\n]*$/, '')}\n// ... (cut, see the other parts)`);

function isCall(n: Node | null | undefined, name: string): boolean {
  return !!n && n.type === 'CallExpression' && n.callee.type === 'Identifier' && n.callee.name === name;
}

/** Outermost calls of `name` (not inside another call of the same name), in source order. One pass: a match is not searched further. */
function outermostCalls(ast: Node, name: string): Node[] {
  const calls: Node[] = [];
  walk(ast, (n) => {
    if (!isCall(n, name)) return true;
    calls.push(n);
    return false;
  });
  return calls.sort((a, b) => a.start - b.start);
}

/** Top-level `const x = ...` declarations, by name. */
function declarations(ast: Node, code: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const st of ast.body as Node[]) {
    if (st.type !== 'VariableDeclaration') continue;
    for (const d of st.declarations as Node[]) if (d.id?.type === 'Identifier') out.set(d.id.name, code.slice(st.start, st.end));
  }
  return out;
}

/** The part's code preceded by the definitions it uses (when they fit), so it reads on its own. */
function withDefinitions(code: string, node: Node, defs: Map<string, string>, max: number): string {
  const own = code.slice(node.start, node.end);
  const names = new Set<string>();
  walk(node, (n) => { if (n.type === 'Identifier' && defs.has(n.name)) names.add(n.name); });
  let pre = '';
  for (const name of names) {
    const d = defs.get(name)!;
    if (own.includes(d)) continue;
    if (pre.length + d.length + own.length + 1 > max) continue;
    pre += `${d}\n`;
  }
  return pre + own;
}

function tempoLine(code: string): string {
  return code.match(/^\s*(?:setcpm|setcps|setCps|setCpm)\([^)\n]*\)\s*;?\s*$/m)?.[0].trim() ?? '';
}

function shortLabel(s: string): string {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > 40 ? `${one.slice(0, 37)}...` : one;
}

/** The layers/sections a long song splits into. */
export function songParts(code: string, refBase: string): Part[] {
  const ast = parseProgram(code) as unknown as Node | null;
  const budget = MAX_CHUNK_CHARS - 80;
  if (ast) {
    const defs = declarations(ast, code);
    const tempo = tempoLine(code);
    const head = (s: string) => (tempo && !s.includes(tempo) ? `${tempo}\n${s}` : s);
    // 1. arrange() sections
    const arranges = outermostCalls(ast, 'arrange');
    const labels = arrangeInfo(code).labels;
    if (arranges.length && labels) {
      const args = (arranges[arranges.length - 1].arguments as Node[]).slice(0, MAX_PARTS);
      return args.map((a, i) => ({
        label: `section "${labels[i]}"`,
        ref: `${refBase}#section-${i + 1}`,
        code: cut(head(withDefinitions(code, a, defs, budget)), MAX_CHUNK_CHARS),
      }));
    }
    // 2. `$:` (or any label) blocks
    const labelled = (ast.body as Node[]).filter((s) => s.type === 'LabeledStatement');
    if (labelled.length >= 2) {
      return labelled.slice(0, MAX_PARTS).map((s, i) => ({
        label: s.label.name === '$' ? `block ${i + 1}` : `block "${s.label.name}"`,
        ref: `${refBase}#block-${i + 1}`,
        code: cut(head(withDefinitions(code, s, defs, budget)), MAX_CHUNK_CHARS),
      }));
    }
    // 3. stack() layers (the stack with the most layers)
    const stacks = outermostCalls(ast, 'stack').filter((c) => c.arguments.length >= 2);
    if (stacks.length) {
      const main = stacks.reduce((a, b) => (b.arguments.length > a.arguments.length ? b : a));
      return (main.arguments as Node[]).slice(0, MAX_PARTS).map((a, i) => {
        const part = cut(head(withDefinitions(code, a, defs, budget)), MAX_CHUNK_CHARS);
        const sounds = codeFeatures(part).sounds;
        return { label: `layer ${i + 1}${sounds?.length ? ` (${sounds.slice(0, 4).join(', ')})` : ''}`, ref: `${refBase}#layer-${i + 1}`, code: part };
      });
    }
  }
  // 4. no structure: windows of whole lines
  const parts: Part[] = [];
  let cur = '';
  for (const line of code.split('\n')) {
    if (parts.length >= MAX_PARTS) return parts;
    if (cur && cur.length + line.length + 1 > MAX_CHUNK_CHARS) {
      parts.push({ label: `part ${parts.length + 1}`, ref: `${refBase}#part-${parts.length + 1}`, code: cur.trimEnd() });
      cur = '';
    }
    cur += `${line.length > MAX_CHUNK_CHARS ? line.slice(0, MAX_CHUNK_CHARS) : line}\n`;
  }
  if (cur.trim()) parts.push({ label: `part ${parts.length + 1}`, ref: `${refBase}#part-${parts.length + 1}`, code: cur.trimEnd() });
  return parts;
}

export function songChunks(code: string, opts: SongChunkOptions): Chunk[] {
  const tooLong = code.length > MAX_INDEX_CODE_CHARS;
  const whole = codeFeatures(tooLong ? code.slice(0, MAX_INDEX_CODE_CHARS) : code);
  if (opts.sounds?.length) whole.sounds = [...new Set([...(whole.sounds ?? []), ...opts.sounds])].sort();
  const wholeChunk: Chunk = {
    kind: opts.kind,
    sourceRef: opts.refBase,
    title: opts.title,
    content: cut(code, MAX_CHUNK_CHARS),
    features: { ...whole, ...opts.extra },
  };
  if (code.length <= MAX_CHUNK_CHARS || tooLong) return [wholeChunk];
  const parts = songParts(code, opts.refBase);
  if (parts.length < 2) return [wholeChunk];
  return [
    wholeChunk,
    ...parts.map((p): Chunk => {
      const f = codeFeatures(p.code);
      delete f.sections;
      if (whole.cps !== undefined) f.cps = whole.cps;
      return { kind: opts.kind, sourceRef: p.ref, title: `${opts.title}, ${shortLabel(p.label)}`, content: p.code, features: { ...f, ...opts.extra } };
    }),
  ];
}
