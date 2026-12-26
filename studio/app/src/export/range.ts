import { MAX_FIT_SEC, MIN_FIT_SEC, type SongMap } from '@shawarma/shared';
import { t } from '../i18n';

/** What to export: the whole song, one section of the arrangement, or a span of cycles. */
export type ExportRange =
  | { kind: 'all' }
  | { kind: 'section'; index: number }
  | { kind: 'cycles'; from: number; to: number }
  /** The whole track made to this many seconds, with an end (exactLength.ts). */
  | { kind: 'exact'; seconds: number };

/** Cycles rendered for a song without arrange(): its length is unknown, so a fixed loop. */
export const FALLBACK_CYCLES = 8;
/** Longest cycle span accepted for a custom range (well past any real song). */
export const MAX_RANGE_CYCLES = 4096;

export class ExportRangeError extends Error {}

export interface ResolvedRange { from: number; to: number; label: string; suffix: string | null; /** The whole track (its label is not shown). */ whole?: boolean }

/** URL/file-safe slug: letters and digits of any script, "-" between words. */
const slug = (s: string) => s.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
const num = (n: number) => String(Number(n.toFixed(3))).replace('.', '_');

/**
 * Start and end cycle for an export. A section comes from the song map; a custom span is checked
 * (end after start, inside the song when its length is known). `suffix` names the file
 * (`<project>-<suffix>`), null for the whole song so it keeps its usual name.
 */
export function resolveRange(range: ExportRange, map: SongMap | null): ResolvedRange {
  const total = map?.totalCycles ?? FALLBACK_CYCLES;
  if (range.kind === 'all') return { from: 0, to: total, label: t('studio.export.wholeTrack'), suffix: null, whole: true };
  if (range.kind === 'section') {
    const s = map?.sections[range.index];
    if (!s) throw new ExportRangeError(map ? t('studio.export.sectionGone') : t('studio.export.noSections'));
    const label = s.label.trim() || t('studio.export.sectionN', { n: range.index + 1 });
    return { from: s.startCycle, to: s.startCycle + s.cycles, label, suffix: [`section-${range.index + 1}`, slug(label)].filter(Boolean).join('-') };
  }
  if (range.kind === 'exact') {
    const s = range.seconds;
    if (!(s >= MIN_FIT_SEC && s <= MAX_FIT_SEC)) throw new ExportRangeError(t('studio.export.exactRange', { min: MIN_FIT_SEC, max: MAX_FIT_SEC }));
    const cps = map?.cps ?? 0.5;
    return { from: 0, to: s * cps, label: t('studio.export.exact', { seconds: s }), suffix: `${num(s)}s` };
  }
  const { from, to } = range;
  if (!Number.isFinite(from) || !Number.isFinite(to)) throw new ExportRangeError(t('studio.export.rangeNumbers'));
  if (from < 0) throw new ExportRangeError(t('studio.export.rangeNegative'));
  if (to <= from) throw new ExportRangeError(t('studio.export.rangeOrder'));
  if (map && to > map.totalCycles) throw new ExportRangeError(t('studio.export.rangeTooLong', { cycles: map.totalCycles }));
  if (to - from > MAX_RANGE_CYCLES) throw new ExportRangeError(t('studio.export.rangeMax', { cycles: MAX_RANGE_CYCLES }));
  return { from, to, label: t('studio.export.cycles', { from, to }), suffix: `cycles-${num(from)}-${num(to)}` };
}

/** Seconds a cycle span lasts at `cps` cycles per second. */
export const rangeSeconds = (r: { from: number; to: number }, cps: number) => (r.to - r.from) / cps;

/** Export file stem for a range: undefined (server default) for the whole song. */
export function rangeExportName(projectId: string, r: ResolvedRange): string | undefined {
  if (!r.suffix) return undefined;
  const base = slug(projectId) || 'song';
  return `${base}-${r.suffix}`.slice(0, 100).replace(/[-.]+$/, '');
}
