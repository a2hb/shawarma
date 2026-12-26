// What the fit says in words, and where things sit on its timeline (pure; unit-tested).
import type { FitPlan } from '@shawarma/shared';
import { clock } from './clipFile';

/** Where each piece starts and how long it is, as fractions of the whole (the Sections row), with its label; the last one is the end, named `end`. */
export function sectionSpans(plan: FitPlan, labels: readonly string[], end = ''): { label: string; at: number; width: number; cycle: number }[] {
  let c = 0;
  const spans = plan.pieces.map((p) => {
    const span = { label: labels[p.from] ?? '', at: c / plan.cycles, width: p.cycles / plan.cycles, cycle: c };
    c += p.cycles;
    return span;
  });
  return [...spans, { label: end, at: c / plan.cycles, width: plan.ring.cycles / plan.cycles, cycle: c }];
}

/**
 * The cut the description names: the first one the change lands on, else the first one near a change. `section` is
 * the section that starts there.
 */
export function namedCut(plan: FitPlan, labels: readonly string[]): { section: string; time: string; cut: string; hit: boolean } | null {
  const m = plan.marks.find((x) => x.hit) ?? plan.marks[0];
  if (!m) return null;
  const span = sectionSpans(plan, labels).find((s) => Math.abs(s.cycle - m.cycle) < 1e-9);
  if (!span) return null;
  return { section: span.label, time: clock(m.landsAt), cut: clock(m.at), hit: m.hit };
}

/** A cut at a tap on the clip's line: `x` from the line's start, of `width`; null outside the clip. */
export function cutAt(x: number, width: number, seconds: number): number | null {
  if (!(width > 0)) return null;
  const at = (x / width) * seconds;
  if (!(at > 0) || at >= seconds) return null;
  return Math.round(at * 100) / 100;
}

/** BPM at 4 beats a cycle, one decimal at most ("93.9"). */
export const bpmOf = (cps: number) => String(Number((cps * 240).toFixed(1)));
