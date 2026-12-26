// The picture of a track on its public page (/s/<id>): its parts as rows of blocks, one column per section, the way
// the player draws its lanes (player/PlayerView.tsx), read from the code alone. The page draws it before the track
// was ever played, so nothing here runs the track: the sections and their lengths are the last arrange(...) as it is
// written. A length that is not a plain number makes every section one cycle long (the picture stays right about
// which part plays where, and only the widths are even).
import { arrangeInfo, arrangeLayout, partChanges, partLanes, tapsChange, type Taps } from '@shawarma/shared';
import { partNames } from '../player/partName';

export interface PictureSection { label: string; start: number; cycles: number }
export interface PictureLane {
  /** The part's readable name, sound first, in the page's language. */
  name: string;
  /** Whether it plays in each section (one entry when the track has no sections). */
  plays: boolean[];
  /** Against the track this is a version of: a new part, one whose code changed, or (a version made by taps) one turned off. */
  mark: 'new' | 'changed' | 'off' | null;
}
export interface TrackPicture {
  lanes: PictureLane[];
  /** The sections in time; empty for a track with no arrange (each part is one whole block). */
  sections: PictureSection[];
  /** The length of one pass of the track, in cycles (the line crosses the picture once per pass). */
  total: number;
}

/** A track with no sections loops: the line crosses the picture every this many cycles. */
export const LOOP_CYCLES = 4;

/**
 * The picture of `code`; `before`: the track it is a version of (its new and changed parts are marked). `taps`: the
 * version was made from `before` by these taps: it is drawn on `before`'s own parts, so a part that was turned off
 * keeps its row (marked off) and a swapped one is marked changed.
 */
export function trackPicture(code: string, before?: string, taps?: Taps | null): TrackPicture {
  if (taps && before !== undefined) {
    const c = tapsChange(before, taps);
    const base = trackPicture(before);
    const parts = partLanes(before).parts;
    const off = new Set(c.muted);
    const swapped = new Set(c.swapped.map((x) => x.id));
    return { ...base, lanes: base.lanes.map((l, i) => ({ ...l, mark: off.has(parts[i]?.id) ? 'off' as const : swapped.has(parts[i]?.id) ? 'changed' as const : null })) };
  }
  const lanes = partLanes(code);
  const names = partNames(lanes.parts);
  const marks = before !== undefined && before !== code ? partChanges(before, code) : null;
  const rows = lanes.parts.map((p, i) => ({
    name: names[i].sound, plays: lanes.plays[i] ?? [],
    mark: marks?.added.has(p.name) ? 'new' as const : marks?.changed.has(p.name) ? 'changed' as const : null,
  }));
  const layout = arrangeLayout(code);
  const found = layout ? arrangeInfo(code).labels : null;
  const labels = found && shortLabels(found);
  if (!layout || !labels || labels.length !== layout.entries.length) return { lanes: rows.map((r) => ({ ...r, plays: [true] })), sections: [], total: LOOP_CYCLES };
  const written = layout.entries.map((e) => Number(/^\[\s*(\d+(?:\.\d+)?)\s*,/.exec(code.slice(e.from, e.to))?.[1] ?? NaN));
  const lengths = written.every((n) => Number.isFinite(n) && n > 0) ? written : written.map(() => 1);
  let start = 0;
  const sections = lengths.map((cycles, i) => { const s = { label: labels[i], start, cycles }; start += cycles; return s; });
  return { lanes: rows, sections, total: start };
}

/**
 * Section names to show: a word every name starts with ("scene: Tavern", "scene: Boss": a board's comments) says
 * nothing and only cut the names to "scene: T…", so it is left out. Else as written.
 */
export function shortLabels(labels: readonly string[]): string[] {
  const split = labels.map((l) => /^\s*([\p{L}][\p{L}\p{N} ]{0,15}?)\s*:\s*(\S.*)$/u.exec(l));
  if (labels.length < 2 || split.some((m) => !m)) return [...labels];
  const prefix = split[0]![1].toLocaleLowerCase();
  return split.every((m) => m![1].toLocaleLowerCase() === prefix) ? split.map((m) => m![2]) : [...labels];
}

/** Where the line stands (0 to 1) after `cycles` of playing. */
export const lineAt = (cycles: number, total: number): number => (total > 0 ? (((cycles % total) + total) % total) / total : 0);
