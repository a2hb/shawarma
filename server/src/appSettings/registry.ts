// Every feature switch and limit the admin can change on the Settings page (Admin, Settings), in one place: its key,
// type, default, the words on the page, its tab and group, and the environment variable it replaces.
//
// Where a value comes from (appSettings/store.ts): the admin's saved value (table app_settings, migration 081) if
// there is one, else the environment variable (so a server keeps working unchanged until the owner saves), else the
// default here. The environment is read exactly as before this page existed (only the word "on" turns a switch on,
// a number that cannot be read is the default), so with nothing saved every switch and limit behaves as it did.
//
// Secrets never come here (keys, passwords, tokens, webhook secrets, the push private key): they stay in the
// environment and are never shown. Neither do the server's own workings (ports, folders, models, the
// render worker, timeouts, the mode, the fake flags).
//
// No imports from the features: they import their defaults from here (one source, and no import cycle).

export type SettingTab = 'features' | 'budgets' | 'messages' | 'team';
export const SETTING_TABS: readonly SettingTab[] = ['features', 'budgets', 'messages', 'team'];

interface Base {
  label: string;
  /** One line under the label. */
  description: string;
  tab: SettingTab;
  /** The card it sits in on its tab. */
  group: string;
  /** The environment variable it replaces (null: a new switch that had no variable of its own). */
  env: string | null;
}
export interface BoolDef extends Base { type: 'bool'; default: boolean }
export interface NumberDef extends Base {
  type: 'number';
  default: number;
  min: number;
  max: number;
  /** Whole numbers only (an environment value is rounded down, as before). */
  integer?: boolean;
  /** An environment value above `max` is cut to `max` (as the old code did); else it is taken as it is. */
  clampEnv?: boolean;
  /** Shown next to the number: '$' before, or words after ("a day"). */
  unit: 'usd' | 'per_day' | 'count';
  /** Drawn on the same row as this switch (Daily track: its switch and its number a day). */
  pairedWith?: string;
}
export interface DateDef extends Base { type: 'date'; default: string | null; nullable: boolean }
export interface EmailsDef extends Base { type: 'emails'; default: readonly string[] }
export type SettingDef = BoolDef | NumberDef | DateDef | EmailsDef;

const MONEY = 'Money and pages';
const AUTO = 'Automations';
const AI_DAY = 'AI money a day';
const LIMITS = 'Limits';
const EMAIL = 'Email';
const PUSH = 'Push';
const TEAM = 'Team';
const AI_REPLIES = 'AI replies';

/** The registry. The order here is the order on the page. */
export const SETTINGS = {
  // ---- Features ----
  priceSar: { type: 'bool', default: false, env: 'SHAWARMA_PRICE_SAR', tab: 'features', group: MONEY,
    label: 'Prices in riyals', description: 'Riyals in Saudi Arabia, where every price on the page has one.' },
  buyTrack: { type: 'bool', default: true, env: null, tab: 'features', group: MONEY,
    label: 'Buy one track', description: '“Take this track”: SAR 19 or $5 for one track. Needs its Polar product.' },
  passes: { type: 'bool', default: false, env: null, tab: 'features', group: MONEY,
    label: 'Passes', description: 'Game pass $19, Season pass $24. Each needs its Polar product.' },
  madeForYou: { type: 'bool', default: false, env: 'SHAWARMA_MADE_FOR_YOU', tab: 'features', group: MONEY,
    label: 'Made for you', description: 'The page for tracks made by hand, /made-for-you.' },
  dailyTrack: { type: 'bool', default: false, env: 'SHAWARMA_DAILY_TRACK', tab: 'features', group: AUTO,
    label: 'Daily track', description: 'Makes and publishes a track a day.' },
  dailyTrackPerDay: { type: 'number', default: 2, min: 1, max: 5, integer: true, clampEnv: true, unit: 'per_day', pairedWith: 'dailyTrack',
    env: 'SHAWARMA_DAILY_TRACK_PER_DAY', tab: 'features', group: AUTO, label: 'Daily tracks a day', description: 'Candidates a UTC day, 1 to 5.' },
  library: { type: 'bool', default: false, env: 'SHAWARMA_LIBRARY', tab: 'features', group: AUTO,
    label: 'Library pages', description: 'Pages of tracks for one use.' },
  libraryPerDay: { type: 'number', default: 2, min: 1, max: 6, integer: true, clampEnv: true, unit: 'per_day', pairedWith: 'library',
    env: 'SHAWARMA_LIBRARY_PER_DAY', tab: 'features', group: AUTO, label: 'Library tracks a day', description: 'Candidates a UTC day, 1 to 6.' },
  loopPack: { type: 'bool', default: false, env: 'SHAWARMA_LOOP_PACK', tab: 'features', group: AUTO,
    label: 'Loop pack', description: '8 free loops a month. Needs the render worker.' },
  loopPackPerDay: { type: 'number', default: 3, min: 1, max: 8, integer: true, clampEnv: true, unit: 'per_day', pairedWith: 'loopPack',
    env: 'SHAWARMA_LOOP_PACK_PER_DAY', tab: 'features', group: AUTO, label: 'Loops a day', description: 'Candidates a UTC day, 1 to 8.' },
  machinesMonthUsd: { type: 'number', default: 50, min: 0, max: 500, clampEnv: true, unit: 'usd',
    env: 'SHAWARMA_MACHINES_MONTH_USD', tab: 'features', group: AUTO, label: 'Monthly cap, all automations', description: 'Every automation stops at this.' },
  routePin: { type: 'bool', default: true, env: null, tab: 'features', group: AI_REPLIES,
    label: 'Keep the model per chat', description: 'A chat never drops to a smaller model within the hour. Keeps replies cheaper.' },
  editBudgetPct: { type: 'number', default: 20, min: 0, max: 100, integer: true, unit: 'count', env: null, tab: 'features', group: AI_REPLIES,
    label: 'Edit budget, %', description: 'A one-part ask may change that part plus this share of the track. 100: off.' },

  // ---- Budgets ----
  dailyTrackUsd: { type: 'number', default: 0.15, min: 0, max: 2, clampEnv: true, unit: 'usd',
    env: 'SHAWARMA_DAILY_TRACK_USD', tab: 'budgets', group: AI_DAY, label: 'Daily track', description: 'What the daily track may spend a UTC day, at most $2.' },
  libraryUsd: { type: 'number', default: 0.15, min: 0, max: 2, clampEnv: true, unit: 'usd',
    env: 'SHAWARMA_LIBRARY_USD', tab: 'budgets', group: AI_DAY, label: 'Library pages', description: 'What the library pages may spend a UTC day, at most $2.' },
  loopPackUsd: { type: 'number', default: 0.15, min: 0, max: 2, clampEnv: true, unit: 'usd',
    env: 'SHAWARMA_LOOP_PACK_USD', tab: 'budgets', group: AI_DAY, label: 'Loop pack', description: 'What the loop pack may spend a UTC day, at most $2.' },
  comebackVersionDailyUsd: { type: 'number', default: 0.25, min: 0, max: 20, unit: 'usd',
    env: 'SHAWARMA_COMEBACK_VERSION_DAILY_USD', tab: 'budgets', group: AI_DAY, label: 'Come-back mail versions', description: 'The new versions in day-3 mails, all together.' },
  compDailyCapUsd: { type: 'number', default: 2, min: 0, max: 500, unit: 'usd',
    env: 'COMP_DAILY_CAP_USD', tab: 'budgets', group: AI_DAY, label: 'Free Pro', description: 'Everyone on free Pro from a plain grant, together.' },
  testDailyCapUsd: { type: 'number', default: 10, min: 0, max: 500, unit: 'usd',
    env: 'TEST_DAILY_CAP_USD', tab: 'budgets', group: AI_DAY, label: 'Each named test', description: 'The members of one named test, together.' },
  anthropicLimitUsd: { type: 'number', default: 200, min: 0.01, max: 100000, unit: 'usd',
    env: 'SHAWARMA_ANTHROPIC_LIMIT_USD', tab: 'budgets', group: LIMITS, label: 'Anthropic monthly limit', description: 'The workspace limit the AI spending page measures against.' },
  partsPackPerDay: { type: 'number', default: 10, min: 1, max: 100, integer: true, unit: 'per_day',
    env: 'SHAWARMA_PACK_DAILY', tab: 'budgets', group: LIMITS, label: 'Parts packs a person', description: 'Parts packs one person can make a UTC day.' },
  dailyCapUsd: { type: 'number', default: 5, min: 0, max: 1000, unit: 'usd',
    env: 'SHAWARMA_DAILY_CAP_USD', tab: 'budgets', group: LIMITS, label: 'Laptop daily cap', description: 'Local mode only: a day’s AI spend on your own key. Read at start.' },

  // ---- Messages ----
  comebackMail: { type: 'bool', default: false, env: 'SHAWARMA_COMEBACK_MAIL', tab: 'messages', group: EMAIL,
    label: 'Come-back mail', description: 'Day 1, 3 and 7 mails to people who said yes. Needs the mail webhook secret.' },
  comebackMailSince: { type: 'date', default: '2026-11-11T00:00:00.000Z', nullable: false, env: 'SHAWARMA_COMEBACK_MAIL_SINCE', tab: 'messages', group: EMAIL,
    label: 'Come-back mail from', description: 'Only accounts made on or after this day (UTC).' },
  comebackMailResumeAfter: { type: 'date', default: null, nullable: true, env: 'SHAWARMA_COMEBACK_MAIL_RESUME_AFTER', tab: 'messages', group: EMAIL,
    label: 'Stop rule counts from', description: 'After a pause: count unsubscribes only from this day. Empty: all.' },
  weeklyMail: { type: 'bool', default: false, env: 'SHAWARMA_WEEKLY_MAIL', tab: 'messages', group: EMAIL,
    label: 'Weekly mail', description: 'Monday’s idea of the week. Needs the come-back mail on too.' },
  trackMail: { type: 'bool', default: true, env: null, tab: 'messages', group: EMAIL,
    label: 'Weekly track mail', description: 'One track a week to people who asked on the daily and library pages. Needs the mail webhook secret.' },
  trackMailConfirmsPerDay: { type: 'number', default: 50, min: 0, max: 1000, integer: true, unit: 'per_day', env: null, tab: 'messages', group: EMAIL,
    label: 'Weekly track mail: new sign-ups', description: 'Confirmation mails in 24 hours, everyone together.' },
  trackMailPerDay: { type: 'number', default: 90, min: 0, max: 10000, integer: true, unit: 'per_day', env: null, tab: 'messages', group: EMAIL,
    label: 'Weekly track mail: a day', description: 'Weekly track mails in 24 hours. Who is over it gets none that week.' },
  pushMessages: { type: 'bool', default: true, env: null, tab: 'messages', group: PUSH,
    label: 'Push messages', description: 'Only to people who said yes. Needs the push keys on the server.' },

  // ---- Team ----
  adminEmails: { type: 'emails', default: [], env: 'SHAWARMA_ADMIN_EMAILS', tab: 'team', group: TEAM,
    label: 'Admins', description: 'They open Admin and change these settings. They sign in with Google only.' },
  houseEmails: { type: 'emails', default: [], env: 'SHAWARMA_HOUSE_EMAILS', tab: 'team', group: TEAM,
    label: 'Our own accounts', description: 'Test accounts left out of every number. Admins are left out too.' },
} as const satisfies Record<string, SettingDef>;

export type SettingKey = keyof typeof SETTINGS;
export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];
export const isSettingKey = (k: unknown): k is SettingKey => typeof k === 'string' && Object.hasOwn(SETTINGS, k);

/** A setting's value as the code reads it. */
export type SettingValue<K extends SettingKey> =
  (typeof SETTINGS)[K] extends { type: 'bool' } ? boolean
    : (typeof SETTINGS)[K] extends { type: 'number' } ? number
      : (typeof SETTINGS)[K] extends { type: 'date' } ? Date | null
        : readonly string[];

/** A value as it is stored (jsonb) and sent to the admin page: dates as ISO text. */
export type StoredValue = boolean | number | string | null | string[];

export class SettingsError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 503 = 400) { super(message); }
}

const def = (k: SettingKey): SettingDef => SETTINGS[k];

/** The admin addresses' form: comma-separated, compared without case, anything without @ dropped (as before). */
export const parseEmailList = (raw: string): string[] =>
  [...new Set(raw.split(',').map((e) => e.trim().toLowerCase()).filter((e) => e.includes('@')))];

const isoOf = (raw: string): string | null => {
  const d = new Date(raw.trim());
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
};

/**
 * The environment variable's value in stored form, read exactly as the code read it before this page; undefined when
 * it is unset (or blank, or cannot be read): then the default applies.
 */
export function fromEnv(key: SettingKey, env: NodeJS.ProcessEnv): StoredValue | undefined {
  const d = def(key);
  const raw = d.env ? env[d.env] : undefined;
  if (raw === undefined || raw.trim() === '') return undefined;
  switch (d.type) {
    // only the exact word "on" (any case, spaces around) turns a switch on; any other word is off
    case 'bool': return raw.trim().toLowerCase() === 'on';
    case 'number': {
      let n = Number(raw.trim());
      if (d.integer) n = Math.floor(n);
      if (!Number.isFinite(n) || n < d.min) return undefined;
      return d.clampEnv ? Math.min(n, d.max) : n;
    }
    case 'date': return isoOf(raw) ?? undefined;
    case 'emails': return parseEmailList(raw);
  }
}

const EMAIL_RE = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;
/** The most addresses one list may hold (a typo guard). */
export const MAX_EMAILS = 50;

/** Checks what the admin sent for `key` and returns it in stored form; throws SettingsError with words for the page. */
export function validate(key: SettingKey, input: unknown): StoredValue {
  const d = def(key);
  switch (d.type) {
    case 'bool':
      if (typeof input !== 'boolean') throw new SettingsError(`${d.label}: choose on or off`);
      return input;
    case 'number': {
      const n = typeof input === 'number' ? input : typeof input === 'string' && input.trim() !== '' ? Number(input) : NaN;
      const shown = (x: number) => (d.unit === 'usd' ? `$${x}` : String(x));
      if (!Number.isFinite(n) || n < d.min || n > d.max) throw new SettingsError(`${d.label} must be between ${shown(d.min)} and ${shown(d.max)}`);
      if (d.integer && !Number.isInteger(n)) throw new SettingsError(`${d.label} must be a whole number`);
      return d.unit === 'usd' ? Math.round(n * 100) / 100 : n;
    }
    case 'date': {
      if (input === null || input === '') {
        if (d.nullable) return null;
        throw new SettingsError(`${d.label}: choose a day`);
      }
      const iso = typeof input === 'string' && input.length <= 40 ? isoOf(input) : null;
      if (!iso) throw new SettingsError(`${d.label}: that is not a day`);
      return iso;
    }
    case 'emails': {
      const list = Array.isArray(input) ? input : typeof input === 'string' ? input.split(/[,\s]+/) : null;
      if (!list || !list.every((e) => typeof e === 'string')) throw new SettingsError(`${d.label}: send a list of email addresses`);
      const clean = [...new Set((list as string[]).map((e) => e.trim().toLowerCase()).filter(Boolean))];
      const bad = clean.find((e) => e.length > 254 || !EMAIL_RE.test(e));
      if (bad) throw new SettingsError(`${d.label}: “${bad.slice(0, 80)}” is not an email address`);
      if (clean.length > MAX_EMAILS) throw new SettingsError(`${d.label}: at most ${MAX_EMAILS} addresses`);
      return clean;
    }
  }
}

/** A stored value read back from the table: the same checks, so a row a bad hand wrote is ignored (undefined). */
export function fromStored(key: SettingKey, raw: unknown): StoredValue | undefined {
  try { return validate(key, raw); } catch { return undefined; }
}

/** The stored form as the code reads it (dates as Date). */
export function toValue<K extends SettingKey>(key: K, stored: StoredValue): SettingValue<K> {
  const d = def(key);
  if (d.type === 'date') return (stored === null ? null : new Date(stored as string)) as SettingValue<K>;
  return stored as SettingValue<K>;
}

/** The default in stored form. */
export const defaultOf = (key: SettingKey): StoredValue => {
  const d = def(key);
  return d.type === 'emails' ? [...d.default] : d.default;
};
