// Types of update-sa-ranges.mjs, for its test (server/src/billing/saRangesScript.test.ts).
export const SOURCE_URL: string;
export const COUNTRY: string;
export const FLOORS: { v4Rows: number; v6Rows: number; v4Addresses: number };
export interface ParsedDelegated {
  serial: string; endDate: string; records: number; v4Rows: number; v6Rows: number;
  v4: [number, number][]; v6: [bigint, bigint][]; v4Addresses: number;
}
export function v4ToInt(s: string): number | null;
export function intToV4(n: number): string;
export function v6ToBig(s: string): bigint | null;
export function merge<T extends number | bigint>(ranges: readonly (readonly [T, T])[], one: T): [T, T][];
export function parseDelegated(text: string, country?: string): ParsedDelegated;
export function checkFloors(p: ParsedDelegated, floors?: { v4Rows: number; v6Rows: number; v4Addresses: number }): ParsedDelegated;
export function render(p: ParsedDelegated, source?: string): string;
