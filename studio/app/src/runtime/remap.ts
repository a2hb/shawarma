/**
 * Maps positions in an evaluated program back to the editor document.
 *
 * Derived programs (run selection, play from / loop a section) are the document followed by
 * "\n;(" + a copy of part of the document + ")…". Positions in the document prefix map to
 * themselves; positions inside the copy map to the copied source; anything else (glue code) is null.
 *
 * The player can also play another version of the document: Shawarma's proposed change, or the song with a
 * part muted (muteParts). Those are matched to the document line by line, so every unchanged line (and the
 * unchanged start and end of a changed one) maps; only the changed characters don't.
 */
export type PosMap = (pos: number) => number | null;

export interface CopyOrigin { from: number; to: number }

export function buildPosMap(evaluated: string, doc: string, origin?: CopyOrigin): PosMap {
  if (evaluated.startsWith(doc)) return prefixMap(evaluated, doc, origin);
  // another version of the document, perhaps with a derived program's copy appended after its glue
  const glue = evaluated.lastIndexOf('\n;(');
  const base = glue >= 0 ? evaluated.slice(0, glue) : evaluated;
  const inBase = prefixMap(evaluated, base);
  const toDoc = versionMap(base, doc);
  return (p) => { const q = inBase(p); return q === null ? null : toDoc(q); };
}

function prefixMap(evaluated: string, doc: string, origin?: CopyOrigin): PosMap {
  const base = doc.length;
  if (evaluated.length === base) return (p) => (p >= 0 && p <= base ? p : null);
  const copyAt = base + 3; // "\n;("
  let src = origin && doc.slice(origin.from, origin.to) === evaluated.slice(copyAt, copyAt + origin.to - origin.from) ? origin : findCopy(evaluated, doc, copyAt);
  return (p) => {
    if (p >= 0 && p <= base) return p;
    if (src && p >= copyAt && p <= copyAt + (src.to - src.from)) return src.from + (p - copyAt);
    return null;
  };
}

/** Longest prefix of evaluated[copyAt…] that occurs in the document (first occurrence). */
function findCopy(evaluated: string, doc: string, copyAt: number): CopyOrigin | undefined {
  if (evaluated.slice(doc.length, copyAt) !== '\n;(') return undefined;
  let lo = 0, hi = Math.min(doc.length, evaluated.length - copyAt);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (doc.includes(evaluated.slice(copyAt, copyAt + mid))) lo = mid; else hi = mid - 1;
  }
  if (lo === 0) return undefined;
  const from = doc.indexOf(evaluated.slice(copyAt, copyAt + lo));
  return { from, to: from + lo };
}

/** Maps a [from, to] range; null unless both ends land in the same mapped region. */
export function mapRange(map: PosMap, from: number, to: number): [number, number] | null {
  const a = map(from), b = map(to);
  if (a === null || b === null || b < a || b - a !== to - from) return null;
  return [a, b];
}

/** Lines of `text` with where each starts (its end is the newline after it, or the end of the text). */
function lines(text: string): { text: string; start: number }[] {
  const out: { text: string; start: number }[] = [];
  let start = 0;
  for (const line of text.split('\n')) { out.push({ text: line, start }); start += line.length + 1; }
  return out;
}

/** Positions in `a` (a version of `b`) mapped to `b`: equal lines by a longest common subsequence, then
 * changed lines paired one to one inside each gap of equal size, keeping their common start and end. */
export function versionMap(a: string, b: string): PosMap {
  const la = lines(a), lb = lines(b);
  const n = la.length, m = lb.length;
  // too big to compare cheaply (never a real song): nothing maps
  if (n * m > 4_000_000) return () => null;
  const dp = new Int32Array((n + 1) * (m + 1));
  const at = (i: number, j: number) => i * (m + 1) + j;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[at(i, j)] = la[i].text === lb[j].text ? dp[at(i + 1, j + 1)] + 1 : Math.max(dp[at(i + 1, j)], dp[at(i, j + 1)]);
    }
  }
  // runs of characters that map: [aFrom, aTo] (ends included) -> bFrom
  const runs: { aFrom: number; aTo: number; bFrom: number }[] = [];
  const same = (i: number, j: number) => runs.push({ aFrom: la[i].start, aTo: la[i].start + la[i].text.length, bFrom: lb[j].start });
  /** The common start and end of two lines (characters), not overlapping. */
  const ends = (x: string, y: string) => {
    let k = 0;
    while (k < x.length && k < y.length && x[k] === y[k]) k++;
    let e = 0;
    while (e < x.length - k && e < y.length - k && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
    return { k, e };
  };
  const changed = (i: number, j: number) => {
    const x = la[i].text, y = lb[j].text;
    const { k, e } = ends(x, y);
    if (k > 0) runs.push({ aFrom: la[i].start, aTo: la[i].start + k, bFrom: lb[j].start });
    if (e > 0) runs.push({ aFrom: la[i].start + x.length - e, aTo: la[i].start + x.length, bFrom: lb[j].start + y.length - e });
  };
  /** Lines changed between two matches: each document line takes the most alike line still free after the last
   * one taken (half its characters shared at the start and end), in order; added or dropped lines map nowhere. */
  const gap = (i0: number, i1: number, j0: number, j1: number) => {
    let from = i0;
    for (let j = j0; j < j1; j++) {
      let best = -1, score = 0;
      for (let i = from; i < i1; i++) {
        const { k, e } = ends(la[i].text, lb[j].text);
        if (k + e > score) { score = k + e; best = i; }
      }
      if (best < 0 || score * 2 < Math.min(la[best].text.length, lb[j].text.length)) continue;
      changed(best, j);
      from = best + 1;
    }
  };
  let i = 0, j = 0, gi = 0, gj = 0;
  while (i < n && j < m) {
    if (la[i].text === lb[j].text && dp[at(i, j)] === dp[at(i + 1, j + 1)] + 1) {
      gap(gi, i, gj, j);
      same(i, j);
      i++; j++; gi = i; gj = j;
    } else if (dp[at(i + 1, j)] >= dp[at(i, j + 1)]) i++;
    else j++;
  }
  gap(gi, n, gj, m);
  return (p) => {
    let lo = 0, hi = runs.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1, r = runs[mid];
      if (p < r.aFrom) hi = mid - 1;
      else if (p > r.aTo) lo = mid + 1;
      else return r.bFrom + (p - r.aFrom);
    }
    return null;
  };
}
