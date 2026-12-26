// The settings the admin saved (table app_settings, migration 081), read through a small cache, and the one function
// the code reads a setting with: setting(key). Precedence: the saved value, else the environment variable (read as
// before, appSettings/registry.ts fromEnv), else the default.
//
// Reads are cheap and never wait: setting() is synchronous and answers from memory. The memory is filled at start
// (index.ts awaits refresh() before serving) and read again in the background when it is older than TTL_MS, so a
// change saved on the other server process (the other colour during a deploy) is seen there within seconds. A save on
// this process updates its memory at once. If the table cannot be read, the last values hold (and a warning is logged).
//
// Not attached to a database (tests, local tools): nothing is saved, and every setting is its environment variable or
// default, exactly as before.
import { tx, type Db } from '../db';
import { log } from '../log';
import {
  defaultOf, fromEnv, fromStored, isSettingKey, SETTING_KEYS, SETTINGS, SettingsError, toValue, validate,
  type SettingKey, type SettingValue, type StoredValue,
} from './registry';

/** How old the memory may be before it is read again (in the background). */
export const TTL_MS = 5_000;

export type SettingSource = 'settings' | 'env' | 'default';
export interface SettingChange { key: SettingKey; old: StoredValue; new: StoredValue; oldFrom: SettingSource }

export class SettingsStore {
  private db: Db | null = null;
  private saved = new Map<SettingKey, StoredValue>();
  private loadedAt = -Infinity;
  private loading: Promise<void> | null = null;
  constructor(private readonly ttlMs = TTL_MS, private readonly clock: () => number = Date.now) {}

  /** Uses `db` from now on; what was in memory is forgotten (read again on the next refresh). */
  attach(db: Db): void {
    this.db = db;
    this.saved.clear();
    this.loadedAt = -Infinity;
    this.loading = null;
  }
  /** Back to no database (tests): every setting is its environment variable or default again. */
  detach(): void {
    this.db = null;
    this.saved.clear();
    this.loadedAt = -Infinity;
    this.loading = null;
  }
  get attached(): boolean { return this.db !== null; }

  /** Reads the table now (one small query). Unknown keys and values that fail the checks are left out. */
  async refresh(): Promise<void> {
    const db = this.db;
    if (!db) return;
    const r = await db.query<{ key: string; value: unknown }>('select key, value from app_settings');
    if (db !== this.db) return;   // attached elsewhere meanwhile
    const next = new Map<SettingKey, StoredValue>();
    for (const row of r.rows) {
      if (!isSettingKey(row.key)) continue;
      const v = fromStored(row.key, row.value);
      if (v !== undefined) next.set(row.key, v);
    }
    this.saved = next;
    this.loadedAt = this.clock();
  }

  private freshen(): void {
    if (!this.db || this.loading || this.clock() - this.loadedAt <= this.ttlMs) return;
    const db = this.db;
    this.loading = this.refresh()
      .catch((err) => { if (db === this.db) log.warn('settings could not be read; the last values hold', { err }); })
      .finally(() => { if (db === this.db) this.loading = null; });
  }

  /** The value in stored form, and where it comes from. */
  read(key: SettingKey, env: NodeJS.ProcessEnv = process.env): { value: StoredValue; from: SettingSource } {
    this.freshen();
    const saved = this.saved.get(key);
    if (saved !== undefined) return { value: saved, from: 'settings' };
    const e = fromEnv(key, env);
    if (e !== undefined) return { value: e, from: 'env' };
    return { value: defaultOf(key), from: 'default' };
  }

  get<K extends SettingKey>(key: K, env: NodeJS.ProcessEnv = process.env): SettingValue<K> {
    return toValue(key, this.read(key, env).value);
  }

  /**
   * Saves one or more settings for the admin `by`: every value is checked first (nothing is saved when one fails),
   * then each is written with its audit row (who, key, old -> new) in one transaction. `guard` sees the settings as
   * they would be and may refuse (throw) before anything is written. Returns what changed (a value equal to the
   * saved one is not written again).
   */
  async set(input: Record<string, unknown>, by: string, guard?: (next: (k: SettingKey) => StoredValue) => void): Promise<SettingChange[]> {
    const db = this.db;
    if (!db) throw new SettingsError('Settings cannot be saved on this server', 503);
    const entries = Object.entries(input);
    if (!entries.length) throw new SettingsError('Nothing to save');
    const values = new Map<SettingKey, StoredValue>();
    for (const [k, v] of entries) {
      if (!isSettingKey(k)) throw new SettingsError(`Unknown setting: ${k.slice(0, 64)}`);
      values.set(k, validate(k, v));
    }
    guard?.((k) => (values.has(k) ? values.get(k)! : this.read(k).value));
    const changes: SettingChange[] = [];
    await tx(db, async (q) => {
      // one writer at a time, so two saves never both read the same "old"
      await q.query("select pg_advisory_xact_lock(hashtext('app_settings'))");
      const rows = await q.query<{ key: string; value: unknown }>('select key, value from app_settings where key = any($1::text[])', [[...values.keys()]]);
      for (const [key, value] of values) {
        const row = rows.rows.find((r) => r.key === key);
        const savedNow = row ? fromStored(key, row.value) : undefined;
        const before = savedNow !== undefined ? { value: savedNow, from: 'settings' as const } : (() => {
          const e = fromEnv(key, process.env);
          return e !== undefined ? { value: e, from: 'env' as const } : { value: defaultOf(key), from: 'default' as const };
        })();
        if (savedNow !== undefined && same(savedNow, value)) continue;
        await q.query(
          `insert into app_settings (key, value, updated_by, updated_at) values ($1, $2::jsonb, $3, now())
           on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`,
          [key, JSON.stringify(value), by]);
        await q.query('insert into admin_audit (admin_email, action, detail) values ($1, $2, $3)',
          [by, 'set_setting', JSON.stringify({ key, old: before.value, new: value, oldFrom: before.from })]);
        changes.push({ key, old: before.value, new: value, oldFrom: before.from });
      }
    });
    // this process sees the change at once; the others within TTL_MS
    if (db === this.db) for (const c of changes) this.saved.set(c.key, c.new);
    return changes;
  }

  /** Every setting with its value and where it comes from (never a secret: there are none here). */
  list(env: NodeJS.ProcessEnv = process.env): { key: SettingKey; value: StoredValue; from: SettingSource }[] {
    return SETTING_KEYS.map((key) => ({ key, ...this.read(key, env) }));
  }
}

const same = (a: StoredValue, b: StoredValue) => JSON.stringify(a) === JSON.stringify(b);

/** The server's one store (index.ts attaches it to the database at start). */
export const appSettings = new SettingsStore();

/** A setting's value now: saved, else the environment variable, else the default. `env`: tests pass their own. */
export function setting<K extends SettingKey>(key: K, env: NodeJS.ProcessEnv = process.env): SettingValue<K> {
  return appSettings.get(key, env);
}

/** The root admin: SHAWARMA_OWNER_EMAIL when it is set (it stays in the environment and can never be removed). */
export function rootAdmin(env: NodeJS.ProcessEnv = process.env): string | null {
  const e = env.SHAWARMA_OWNER_EMAIL?.trim().toLowerCase();
  return e && e.includes('@') ? e : null;
}

/** Who may use /admin now, lower case: the root admin and the Admins setting (Team tab; SHAWARMA_ADMIN_EMAILS before). */
export function adminSet(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const root = rootAdmin(env);
  return new Set([...(root ? [root] : []), ...setting('adminEmails', env)]);
}

/**
 * An object that reads its fields from `compute()` each time one is read: a config captured once at start (a
 * machine's switch, its number a day) still follows the Settings page. A spread copies the values of that moment.
 */
export function live<T extends object>(compute: () => T): T {
  return new Proxy({} as T, {
    get: (_t, p) => Reflect.get(compute(), p),
    has: (_t, p) => p in compute(),
    ownKeys: () => Reflect.ownKeys(compute()),
    getOwnPropertyDescriptor: (_t, p) => {
      const d = Reflect.getOwnPropertyDescriptor(compute(), p);
      return d ? { ...d, configurable: true } : undefined;
    },
  });
}

/** A set that is `compute()` each time it is asked (the admins: has, size, spread, forEach). */
export function liveSet<T>(compute: () => ReadonlySet<T>): ReadonlySet<T> {
  return new Proxy(new Set<T>(), {
    get: (_t, p) => {
      const s = compute();
      const v = Reflect.get(s, p, s);
      return typeof v === 'function' ? v.bind(s) : v;
    },
  });
}

export { SETTINGS };
