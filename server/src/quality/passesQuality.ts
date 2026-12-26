// The one decision about a track Shawarma makes on its own (the daily track, a library page's track, a loop of the
// monthly pack): may it be public? No person listens first: it passes and is published, or it is dropped with the
// reasons, which the admin's Activity page shows.
//
// The callers (daily/machine.ts, library/machine.ts) measure the track and hand over its code and what was measured;
// passesQuality() only judges. To put a better judge inside (a rating model), change this function and nothing else:
//   - it is async, and never runs inside a database transaction, so it may call a service;
//   - it answers { ok, reasons, score }. `ok: false` needs at least one reason, in plain words, for the log;
//   - it never throws for a bad track. When it throws (its service is down), the track is dropped, never published.
import { MAQAM_CLASH_SHARE, type ArabicCard } from '@shawarma/shared';
import { accept, type Rating } from '../rate/score';

export type QualityKind = 'daily' | 'library' | 'loop';

/** What was measured. A check that did not run is `ok: null` (or absent: it does not apply to this kind). */
export interface QualityChecks {
  /** It plays: the check service ran it with no error and no unknown sound. */
  code: { ok: boolean; why?: string };
  /** It has sections and a length within bounds. */
  length: { ok: boolean; seconds: number | null };
  /** No section is silent. */
  silence: { ok: boolean };
  /** No notes of two parts that clash, no hits that flam (the check service, shared/harmony.mjs). Absent: an old row. */
  clash?: { ok: boolean; why?: string };
  /** The render worker played it (null: it did not run). */
  render: { ok: boolean | null; why?: string };
  /** Loud enough to hear (null: not rendered). */
  loudness: { ok: boolean | null; peakDb?: number };
  /** The rating from measurements alone (rate/score.ts): harmony, rhythm, arrangement, mix, variety and faults in the sound,
   *  from the same render. Absent: a loop (one part alone, a bass loop is all bass) or an old row; null: not rated. */
  rating?: Rating | null;
  /** Not nearly the same as a recent one. */
  similar: { ok: boolean; score: number; to?: string };
  /** Only sounds the kind may use (library: no voice; loops: no credited sound). Absent: the daily track. */
  licence?: { ok: boolean; refused?: string[] };
  /** A loop's seam: the jump between its last and first samples against the steps beside it. Absent: not a loop. */
  join?: { ok: boolean; jump: number; step: number };
  /** Arabic mode: the picks the request was made with and the note check against the maqam. Absent: not Arabic. */
  arabic?: ArabicCard;
}

export interface QualityInput { kind: QualityKind; code: string; checks: QualityChecks }
export interface QualityVerdict {
  ok: boolean;
  /** Why not, most important first (empty when ok). */
  reasons: string[];
  /** 0 to 10 when the track was rated; null: its checks only pass or fail (a loop, or it never got that far). */
  score: number | null;
}
export type QualityGate = (track: QualityInput) => Promise<QualityVerdict>;

/** The failed checks in plain words. */
function failed(c: QualityChecks): string[] {
  const out: string[] = [];
  const no = (bad: boolean, words: string, why?: string) => { if (bad) out.push(why ? `${words}: ${why}` : words); };
  no(!c.code.ok, 'It does not play', c.code.why);
  if (!c.code.ok) return out;   // nothing else was measured
  no(!c.length.ok, c.length.seconds === null ? 'It has no length' : `Its length is out of bounds (${c.length.seconds} s)`);
  no(!c.silence.ok, 'A part is silent');
  no(c.licence?.ok === false, 'It uses a sound it may not', c.licence?.refused?.join(', '));
  no(c.clash?.ok === false, 'Notes or hits clash', c.clash?.why);
  if (c.render.ok !== true) no(true, c.render.ok === null ? 'It was not rendered, so nothing heard it' : 'The render failed', c.render.why);
  else {
    no(c.loudness.ok !== true, 'It is too quiet');
    no(c.rating === null, 'It was not rated');
    if (c.rating) {
      const v = accept(c.rating);
      if (!v.ok) no(true, c.rating.blocking.length ? 'It has a fault' : `It is rated ${c.rating.total} of 10`, v.why.join(', '));
    }
    no(c.join?.ok === false, 'The loop clicks where it repeats');
  }
  no(!c.similar.ok, 'It is nearly the same as another track', c.similar.to);
  const a = c.arabic;
  if (a?.picks.maqam) {
    no(!a.check, 'The maqam check did not run');
    no(Boolean(a.check?.outside.length), 'It has notes outside its maqam');
    no((a.check?.clash ?? 0) >= MAQAM_CLASH_SHARE, 'Its maqam notes clash when they play together');
  }
  return out;
}

export const passesQuality: QualityGate = async ({ checks }) => {
  const reasons = failed(checks);
  return { ok: reasons.length === 0, reasons, score: checks.rating?.total ?? null };
};

/** The judge's answer, and a dropped track when it could not answer. */
export async function judge(gate: QualityGate | undefined, track: QualityInput): Promise<QualityVerdict> {
  try { return await (gate ?? passesQuality)(track); } catch (e) {
    return { ok: false, reasons: [`The quality check did not run: ${(e as Error).message || 'unknown error'}`], score: null };
  }
}

/** Who decided, on a row the machines passed or dropped (the admin's own address on one the owner took down). */
export const BY_CHECKS = 'checks';
/** The reasons as the row's one line (the column holds 200 characters). */
export const reasonLine = (v: QualityVerdict) => v.reasons.join('; ').replace(/\s+/g, ' ').slice(0, 200);
