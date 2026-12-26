/** A note row: [begin, end, midi (null for a hit), sound], in cycles. Extra columns (velocity) are ignored. */
export type NoteRow = readonly [number, number, number | null, string, ...unknown[]];
export interface HarmonySection { start: number; cycles: number; label?: string }
export interface SyncResult extends HarmonySection {
  /** The shared chord cycle in bars (0: fewer than two parts carry the harmony). */
  shared: number;
  /** Each harmony-carrying part's own cycle, in bars. */
  parts: Record<string, number>;
  /** Parts whose cycle does not divide the shared one. */
  drifting: string[];
  bars: number;
  alignedBars: number;
}
export interface ClashResult { slots: number; roughSlots: number; share: number; quarterShare: number; pairs: { low: string; high: string; slots: number }[] }
export const UNPITCHED: RegExp;
export function isPitchedSound(sound: string): boolean;
export function partPeriod(rows: readonly NoteRow[], sound: string, a: number, b: number): number;
export function harmonySync(rows: readonly NoteRow[], sections: readonly HarmonySection[]): SyncResult[];
export const ROUGH: readonly number[];
export function verticalClashes(rows: readonly NoteRow[], from: number, to: number, step?: number): ClashResult;
export const CLASH_NOTE_SHARE: number;
export const QUARTER_NOTE_SHARE: number;
export const FLAM_MIN_SEC: number;
export const FLAM_MAX_SEC: number;
export const FLAM_SHARE: number;
export function flams(rows: readonly NoteRow[], cps: number): { sound: string; onsets: number; flams: number; with: string | null }[];
export function harmonyIssues(rows: readonly NoteRow[], sections: readonly HarmonySection[], cps?: number): { kind: 'clash' | 'flam'; message: string }[];
export function harmonyDrift(beforeRows: readonly NoteRow[], afterRows: readonly NoteRow[], sections: readonly HarmonySection[]): { kind: 'harmony_drift'; message: string; section: number; before: number; after: number }[];
