// The bench graders' shared rules (cost-grade.ts, fair-grade.ts), kept apart so a unit test holds them:
// - a grade the model did not give is an error, never a fail and never a 0;
// - each candidate is graded 3 times and the majority wins (one grading drifted on about 10% of verdicts);
// - the grader is told every sound the hosted app plays (the check service's /sounds), so a bundled kit or
//   sample is never marked as a made-up sound.

export class GradeError extends Error {}

/** One grading of one candidate by cost-grade.ts. */
export interface Grade { task: number; music: number; keep: boolean; note?: string }
/** One fair-grade.ts judge score. */
export interface Score { did: number; musical: number; words: number; why: string }

export const GRADINGS = 3;

/** The line the grader reads about sounds: every name the hosted app plays. */
export function soundsNote(sounds: Iterable<string>): string {
  const names = [...new Set(sounds)].sort();
  if (!names.length) throw new GradeError('no sound list: start the check service with the hosted packs');
  return `The app bundles these sounds, and every one of them exists and plays (with .bank("808") and .bank("909") for the drum machines): ${names.join(', ')}.`;
}

const score = (x: unknown, what: string): number => {
  if (typeof x !== 'number' || !Number.isInteger(x) || x < 1 || x > 5) throw new GradeError(`${what} is missing or not 1-5`);
  return x;
};

/** The judge's one line of JSON, every score present and 1-5; anything else is an error. */
export function parseScore(text: string): Score {
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) throw new GradeError(`no score in the answer: ${text.slice(0, 80)}`);
  let j: Record<string, unknown>;
  try { j = JSON.parse(m[0]); } catch { throw new GradeError(`unreadable score: ${m[0].slice(0, 80)}`); }
  return { did: score(j.did, 'did'), musical: score(j.musical, 'musical'), words: score(j.words, 'words'), why: String(j.why ?? '') };
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)];

const three = <T,>(xs: (T | undefined)[], what: string): T[] => {
  if (xs.length !== GRADINGS || xs.some((x) => x === undefined)) {
    throw new GradeError(`${what}: ${xs.filter((x) => x !== undefined).length} of ${GRADINGS} gradings`);
  }
  return xs as T[];
};

/** Three cost-grade gradings of one candidate: median task and music, majority keep. */
export function majorityGrade(xs: (Grade | undefined)[]): Grade {
  const g = three(xs, 'grade');
  for (const x of g) { score(x.task, 'task'); score(x.music, 'music'); if (typeof x.keep !== 'boolean') throw new GradeError('keep is missing'); }
  return {
    task: median(g.map((x) => x.task)), music: median(g.map((x) => x.music)),
    keep: g.filter((x) => x.keep).length * 2 > g.length, note: g.map((x) => x.note ?? '').filter(Boolean).join(' | '),
  };
}

/** Three fair-grade judge scores of one reply: the median of each. */
export function majorityScore(xs: (Score | undefined)[]): Score {
  const s = three(xs, 'score');
  return { did: median(s.map((x) => x.did)), musical: median(s.map((x) => x.musical)), words: median(s.map((x) => x.words)), why: s.map((x) => x.why).join(' | ') };
}
