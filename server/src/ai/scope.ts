// How much of the track a request may change: after angry turns about one instrument the strong model rewrote 48% of
// the code, and the person lost what they liked. The router says what a request changes (its scope and the parts it
// names); a request about one part then gets an edit budget: that part's own lines, rewritten in full if need be,
// plus a slack share of the rest of the track (admin Settings, editBudgetPct). An edit past the budget is refused
// with words the model can act on. Measured on lines (trimmed, blank lines left out): a part is a top-level const,
// from its line to the next top-level statement.

export type Scope = 'one_part' | 'several_parts' | 'whole_track' | 'none';
export const SCOPES: readonly Scope[] = ['one_part', 'several_parts', 'whole_track', 'none'];

export interface EditBudget {
  /** The largest share (0-1) of the track's lines the turn's edits may change, add or remove. */
  share: number;
  /** The parts the request is about (empty: the router named none). */
  parts: string[];
}

const lines = (code: string) => code.split('\n').map((l) => l.trim()).filter(Boolean);
const TOP_CONST = /^(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/;

/** The track's parts: the names of its top-level consts, in order (at most 40). */
export function partsOf(code: string): string[] {
  const out: string[] = [];
  for (const l of code.split('\n')) {
    const m = TOP_CONST.exec(l);
    if (m && !out.includes(m[1])) out.push(m[1]);
  }
  return out.slice(0, 40);
}

/** A line that starts a new top-level statement (not a continuation such as `.gain()`, `>\`)` or `)`). */
const startsStatement = (raw: string) => /^\S/.test(raw) && !/^[).\]}>`,]/.test(raw);

/** How many non-blank lines a part spans (0 when there is no such part). */
export function partLines(code: string, name: string): number {
  const all = code.split('\n');
  const at = all.findIndex((l) => TOP_CONST.exec(l)?.[1] === name);
  if (at < 0) return 0;
  let end = at + 1;
  while (end < all.length && !startsStatement(all[end])) end++;
  return all.slice(at, end).filter((l) => l.trim()).length;
}

/** The share (0-1) of `before`'s lines that `after` changed: the larger of the lines removed and added, by LCS. */
export function changedShare(before: string, after: string): number {
  const a = lines(before), b = lines(after);
  if (!a.length) return b.length ? 1 : 0;
  // LCS on lines, one row at a time (tracks are a few hundred lines at most)
  let prev = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const row = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) row[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], row[j - 1]);
    prev = row;
  }
  const common = prev[b.length];
  return Math.min(1, Math.max(a.length - common, b.length - common) / a.length);
}

/**
 * A track of this many lines or fewer gets no budget, unless the request is about a part it already has. The simple
 * beat a new track starts as is two lines: any real first request adds more than that, so with a budget every edit
 * was refused until the turn ran out of rounds, and the person got nothing (7 of the benchmark's 60 requests).
 */
export const SMALL_TRACK_LINES = 6;

/**
 * The edit budget for a request the router scoped, or null for none: the whole track, no edit, an unknown scope, or a
 * slack of 100% (the switch off). One part the router could not name gets twice the slack.
 */
export function budgetFor(route: { scope: Scope | null; parts: string[] } | null, code: string, slackPct: number): EditBudget | null {
  if (!route || slackPct >= 100) return null;
  if (route.scope !== 'one_part' && route.scope !== 'several_parts') return null;
  const total = lines(code).length;
  if (!total) return null;
  const slack = Math.max(0, slackPct) / 100;
  const known = route.parts.filter((p) => partLines(code, p) > 0);
  if (!known.length && total <= SMALL_TRACK_LINES) return null;
  const own = known.reduce((n, p) => n + partLines(code, p), 0);
  const share = known.length ? own / total + slack : slack * 2;
  return share >= 1 ? null : { share, parts: known };
}

/** Why an edit is past the budget (words for the model), or null when it fits. */
export function overBudget(before: string, after: string, budget: EditBudget): string | null {
  const share = changedShare(before, after);
  if (share <= budget.share + 1e-9) return null;
  const pct = (x: number) => Math.round(x * 100);
  const about = budget.parts.length ? `the request was about ${budget.parts.join(', ')}` : 'the request was about one part';
  return `Not applied: this change rewrites ${pct(share)}% of the track, but ${about}. Change only ${budget.parts.length > 1 ? 'those parts' : 'that part'} (you may rewrite it in full; at most ${pct(budget.share)}% of the track) and keep every other part as it is. If the part's phrase gets longer or shorter, keep its chord changes on the track's shared chord cycle (slow the rhythm of the notes, not the chords).`;
}
