// The Settings page's API (server/src/appSettings/routes.ts): every feature switch and limit, where each value comes
// from, and saving them. The server decides who is an admin and checks every value; this page only shows and sends.
import { failure, OfflineError } from '../api';

export type SettingTab = 'features' | 'budgets' | 'messages' | 'team';
export type SettingValue = boolean | number | string | null | string[];
export type SettingSource = 'settings' | 'env' | 'default';

export interface SettingRow {
  key: string;
  type: 'bool' | 'number' | 'date' | 'emails';
  label: string;
  description: string;
  tab: SettingTab;
  group: string;
  /** The environment variable it replaces (null: a new switch). */
  env: string | null;
  value: SettingValue;
  from: SettingSource;
  default: SettingValue;
  min?: number;
  max?: number;
  integer?: boolean;
  unit?: 'usd' | 'per_day' | 'count';
  pairedWith?: string;
  nullable?: boolean;
}

export interface SettingsReport {
  tabs: SettingTab[];
  /** The root admin (SHAWARMA_OWNER_EMAIL): always an admin, never removed here. */
  owner: string | null;
  /** False: this server cannot save (no database). */
  saving: boolean;
  settings: SettingRow[];
  /** After a save: the keys that changed. */
  changed?: string[];
}

export const TAB_LABELS: Record<SettingTab, string> = { features: 'Features', budgets: 'Budgets', messages: 'Messages', team: 'Team' };

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try { res = await fetch(url, init); } catch { throw new OfflineError(); }
  if (!res.ok) throw await failure(res);
  return res.json() as Promise<T>;
}

export const getSettings = () => call<SettingsReport>('/api/admin/settings');
export const saveSettings = (values: Record<string, SettingValue>) =>
  call<SettingsReport>('/api/admin/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ values }) });

/** The cards of one tab, in the server's order: each group with its rows (a number paired with a switch rides on the switch's row). */
export function groupsOf(rows: readonly SettingRow[], tab: SettingTab): { group: string; rows: SettingRow[] }[] {
  const out: { group: string; rows: SettingRow[] }[] = [];
  for (const r of rows) {
    if (r.tab !== tab || r.pairedWith) continue;
    let g = out.find((x) => x.group === r.group);
    if (!g) out.push(g = { group: r.group, rows: [] });
    g.rows.push(r);
  }
  return out;
}

/** A date setting's value as the date field shows it (YYYY-MM-DD, UTC), or ''. */
export const dayOf = (v: SettingValue): string => (typeof v === 'string' && v.length >= 10 ? v.slice(0, 10) : '');

/**
 * The values in `draft` to save: those that differ from what the server has, and those still "from env" that the admin
 * chose to keep here (the same value, saved, so its line can leave the server's file).
 */
export function changesOf(rows: readonly SettingRow[], draft: Record<string, SettingValue>): Record<string, SettingValue> {
  const out: Record<string, SettingValue> = {};
  for (const [k, v] of Object.entries(draft)) {
    const row = rows.find((r) => r.key === k);
    if (!row) continue;
    if (row.from === 'env') { out[k] = v; continue; }
    const now = row.type === 'date' ? dayOf(row.value) : row.value;
    const next = row.type === 'date' ? (typeof v === 'string' ? v.slice(0, 10) : '') : v;
    if (JSON.stringify(now) !== JSON.stringify(next)) out[k] = v;
  }
  return out;
}
