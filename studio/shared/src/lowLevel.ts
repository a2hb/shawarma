// The kick and bass of a NEW track, set to the level our own tracks use. The models write them two to three times
// too loud, which leaves a dull, boomy sound. Only a plain number in the code is changed (`.gain(.9)` on a kick, or
// on notes that lie under C3), so the player, exports and the person all see the same thing, and no track made
// before changes. Never for a change to a track: there the levels are the person's. Pure, no model, no render.
import type * as acorn from 'acorn';
import * as walk from 'acorn-walk';
import { parseProgram } from './ast';

type Node = acorn.Node & { [k: string]: any };
/** The most a kick or a bass part may have (our own tracks: kick 0.22 to 0.6, middle 0.33): a clean, round wave carries more low end at the same number than a sampled bass. */
export const LOW_GAIN = { round: 0.35, other: 0.42, kick: 0.4 };
const ROUND = new Set(['sine', 'triangle', 'square', 'sawtooth']);
const SEMI: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

const textOf = (n: Node | undefined, code: string): string | null =>
  !n ? null : n.type === 'Literal' && typeof n.value === 'string' ? n.value : n.type === 'TemplateLiteral' && !n.expressions.length ? code.slice(n.start + 1, n.end - 1) : null;
const pitches = (text: string): number[] =>
  [...text.matchAll(/(?<![a-z0-9])([a-g])([#sbf]*)(\d)(?!\d)/gi)].map((m) => 12 * (Number(m[3]) + 1) + SEMI[m[1].toLowerCase()] + [...m[2]].reduce((a, c) => a + (c === '#' || c === 's' ? 1 : -1), 0));

const LOW = '(?:bass|sub|808|kick|low end)', STRONG = '(?:loud(?:er)?|heav(?:y|ier)|boom(?:y|ing)|strong(?:er)?|huge|massive|big(?:ger)?|more|punchy|hard)';
const ASKS = new RegExp(`\\b${STRONG}\\b[^.,;]{0,16}\\b${LOW}|\\b${LOW}\\b[ -]?(?:is )?${STRONG}|\\b(?:gain|volume)\\b|(?:باص|بيس|كيك)[^.،]{0,10}(?:قوي|عالي|ثقيل|اقوى|أقوى)`, 'i');
/** The person asked for a strong low end or for a level: then the level is theirs. */
export const asksForLow = (request: string): boolean => ASKS.test(request);

/** The code with its kick and bass at a level that leaves room for the rest. Unchanged when there is nothing to set. */
export function setLowLevel(code: string): string {
  const ast = parseProgram(code);
  if (!ast) return code;
  const edits: { from: number; to: number; text: string }[] = [];
  const seen = new Set<number>();
  walk.fullAncestor(ast, (x, _s, up) => {
    const n = x as Node;
    if (n.type !== 'CallExpression' || n.callee.type !== 'Identifier' || !['note', 's', 'sound'].includes(n.callee.name) || seen.has(n.start)) return;
    seen.add(n.start);
    const at = pitches(textOf(n.arguments[0], code) ?? '').sort((a, b) => a - b);
    const kick = n.callee.name !== 'note' && /(?<![a-z0-9_])bd(?![a-z0-9_])/.test(textOf(n.arguments[0], code) ?? '');
    if (!kick && (n.callee.name !== 'note' || !at.length || at[at.length >> 1] >= 48)) return;
    // the rest of this chain: note(...).s(...).gain(...)
    let sound: string | null = null, gain: Node | null = null, many = false, inner: Node = n;
    const line = (up as Node[]).slice(0, -1).reverse();
    for (let i = 0; i + 1 < line.length; i += 2) {
      const m = line[i], c = line[i + 1];
      if (m.type !== 'MemberExpression' || m.object !== inner || c.type !== 'CallExpression' || c.callee !== m) break;
      const name = m.property?.name;
      if (name === 's' || name === 'sound') sound = textOf(c.arguments[0], code);
      if (name === 'gain') { if (gain) many = true; gain = c.arguments[0]; }
      if (name === 'postgain' || name === 'velocity') many = true;
      inner = c;
    }
    if (many || !gain || gain.type !== 'Literal' || typeof gain.value !== 'number') return;
    const most = kick ? LOW_GAIN.kick : sound && ROUND.has(sound) ? LOW_GAIN.round : LOW_GAIN.other;
    if (gain.value > most) edits.push({ from: gain.start, to: gain.end, text: String(most).replace(/^0/, '') });
  });
  return edits.sort((a, b) => b.from - a.from).reduce((c, e) => c.slice(0, e.from) + e.text + c.slice(e.to), code);
}
