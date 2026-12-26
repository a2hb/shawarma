// The settings store (appSettings/store.ts) and its registry: where a value comes from (saved, else the environment as
// it was read before, else the default), the cache (cheap reads, a save seen at once here and within the TTL on another
// process), the checks on what the admin sends, and the audit row of every change.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { useKit } from '../testkit';
import { defaultOf, fromEnv, SETTING_KEYS, SETTINGS, validate, type SettingKey } from './registry';
import { adminSet, live, liveSet, rootAdmin, SettingsStore } from './store';

const kit = useKit();
beforeEach(async () => { await kit().db.query('truncate app_settings, admin_audit'); });

describe('the registry', () => {
  test('every setting has its words, a tab, a group and a default its own checks accept', () => {
    for (const k of SETTING_KEYS) {
      const d = SETTINGS[k];
      expect(d.label.length, k).toBeGreaterThan(2);
      expect(d.description.length, k).toBeGreaterThan(5);
      expect(['features', 'budgets', 'messages', 'team']).toContain(d.tab);
      expect(validate(k, defaultOf(k)), k).toEqual(defaultOf(k));
    }
  });

  test('no secret is a setting: no key, password, token or secret variable, and the old variables are all different', () => {
    const envs = SETTING_KEYS.map((k) => SETTINGS[k].env).filter(Boolean) as string[];
    for (const e of envs) expect(e).not.toMatch(/KEY|SECRET|TOKEN|PASSWORD|PRIVATE/);
    expect(new Set(envs).size).toBe(envs.length);
  });

  test('the moved variables, read exactly as the old code read them', () => {
    const env = (k: SettingKey, v: string) => fromEnv(k, { [SETTINGS[k].env!]: v });
    // a switch: only the word "on", any case, spaces around; any other word is off; unset or blank: the default
    expect(env('dailyTrack', ' ON ')).toBe(true);
    for (const v of ['off', 'yes', 'true', '1']) expect(env('dailyTrack', v)).toBe(false);
    expect(env('dailyTrack', '  ')).toBeUndefined();
    expect(fromEnv('dailyTrack', {})).toBeUndefined();
    // a number a day: rounded down, at least 1, cut at the most
    expect(env('dailyTrackPerDay', '3.9')).toBe(3);
    expect(env('dailyTrackPerDay', '99')).toBe(5);
    expect(env('dailyTrackPerDay', '0')).toBeUndefined();
    expect(env('dailyTrackPerDay', 'x')).toBeUndefined();
    // dollars: >= 0; the machines' per-day money is cut at $2, the monthly cap at $500; others are taken as they are
    expect(env('libraryUsd', '5')).toBe(2);
    expect(env('libraryUsd', '-1')).toBeUndefined();
    expect(env('machinesMonthUsd', '900')).toBe(500);
    expect(env('comebackVersionDailyUsd', '30')).toBe(30);
    expect(env('compDailyCapUsd', '0')).toBe(0);
    expect(env('anthropicLimitUsd', '0')).toBeUndefined();
    // a time, and the admin list (lower case, without the ones that are no address)
    expect(env('comebackMailSince', '2026-11-12T08:00:00Z')).toBe('2026-11-12T08:00:00.000Z');
    expect(env('comebackMailSince', 'soon')).toBeUndefined();
    expect(env('adminEmails', ' Boss@Example.com , nope, b@x.io')).toEqual(['boss@example.com', 'b@x.io']);
  });

  test('what the admin sends is checked: type, range, whole numbers, days, addresses', () => {
    expect(validate('dailyTrack', true)).toBe(true);
    expect(() => validate('dailyTrack', 'on')).toThrow(/on or off/);
    expect(validate('libraryUsd', '1.234')).toBe(1.23);
    expect(() => validate('libraryUsd', 3)).toThrow(/between \$0 and \$2/);
    expect(() => validate('dailyTrackPerDay', 2.5)).toThrow(/whole number/);
    expect(() => validate('dailyTrackPerDay', 0)).toThrow(/between 1 and 5/);
    expect(validate('comebackMailSince', '2026-12-01')).toBe('2026-12-01T00:00:00.000Z');
    expect(() => validate('comebackMailSince', null)).toThrow(/choose a day/);
    expect(validate('comebackMailResumeAfter', null)).toBeNull();
    expect(() => validate('comebackMailSince', 'later')).toThrow(/not a day/);
    expect(validate('houseEmails', ['A@B.co', 'a@b.co', ' c@d.io '])).toEqual(['a@b.co', 'c@d.io']);
    expect(() => validate('houseEmails', ['not-an-address'])).toThrow(/not an email address/);
    expect(() => validate('houseEmails', 'x@y.co')).not.toThrow();
    expect(() => validate('houseEmails', Array.from({ length: 51 }, (_, i) => `p${i}@x.io`))).toThrow(/at most 50/);
  });
});

describe('precedence and the cache', () => {
  let clock = 0;
  let store: SettingsStore;
  beforeEach(() => { clock = 1_000_000; store = new SettingsStore(5_000, () => clock); });

  test('not attached: the environment, else the default (as before the Settings page)', () => {
    expect(store.read('dailyTrackPerDay', {})).toEqual({ value: 2, from: 'default' });
    expect(store.read('dailyTrackPerDay', { SHAWARMA_DAILY_TRACK_PER_DAY: '4' })).toEqual({ value: 4, from: 'env' });
    expect(store.get('comebackMailSince', {})).toEqual(new Date('2026-11-11T00:00:00Z'));
  });

  test('a saved value wins over the environment, and is seen at once by the process that saved it', async () => {
    store.attach(kit().db);
    await store.refresh();
    const env = { SHAWARMA_DAILY_TRACK: 'on' };
    expect(store.read('dailyTrack', env)).toEqual({ value: true, from: 'env' });
    await store.set({ dailyTrack: false }, 'boss@example.com');
    expect(store.read('dailyTrack', env)).toEqual({ value: false, from: 'settings' });
    expect(store.get('dailyTrack', env)).toBe(false);
  });

  test('another process sees a save after the TTL, not before; reads in between never wait on the database', async () => {
    const other = new SettingsStore(5_000, () => clock);
    store.attach(kit().db);
    other.attach(kit().db);
    await other.refresh();
    await store.set({ libraryPerDay: 4 }, 'boss@example.com');
    expect(other.get('libraryPerDay', {})).toBe(2);   // still the old memory
    clock += 6_000;
    other.get('libraryPerDay', {});                    // starts a read in the background, answers from memory
    await expect.poll(() => other.get('libraryPerDay', {})).toBe(4);
  });

  test('rows the code does not know, or that fail the checks, are left out (the environment or default holds)', async () => {
    await kit().db.query(`insert into app_settings (key, value, updated_by) values ('gone', 'true', 'x'), ('dailyTrackPerDay', '99', 'x'), ('library', '"on"', 'x'), ('loopPack', 'true', 'x')`);
    store.attach(kit().db);
    await store.refresh();
    expect(store.read('dailyTrackPerDay', {}).from).toBe('default');
    expect(store.read('library', {}).from).toBe('default');
    expect(store.read('loopPack', {})).toEqual({ value: true, from: 'settings' });
  });

  test('a save checks every value first: one bad value saves nothing', async () => {
    store.attach(kit().db);
    await expect(store.set({ dailyTrack: true, dailyTrackPerDay: 9 }, 'boss@example.com')).rejects.toThrow(/between 1 and 5/);
    await expect(store.set({ nope: 1 }, 'boss@example.com')).rejects.toThrow(/Unknown setting/);
    await expect(store.set({}, 'boss@example.com')).rejects.toThrow(/Nothing to save/);
    expect((await kit().db.query('select 1 from app_settings')).rowCount).toBe(0);
    expect((await kit().db.query('select 1 from admin_audit')).rowCount).toBe(0);
  });

  test('not attached: saving is refused', async () => {
    await expect(store.set({ dailyTrack: true }, 'boss@example.com')).rejects.toMatchObject({ status: 503 });
  });

  test('every change writes the audit log: who, the key, old -> new and where the old value came from; the same value again writes nothing', async () => {
    const before = process.env.SHAWARMA_WEEKLY_MAIL;
    process.env.SHAWARMA_WEEKLY_MAIL = 'on';
    try {
      store.attach(kit().db);
      const changed = await store.set({ weeklyMail: false, houseEmails: ['t@x.io'] }, 'boss@example.com');
      expect(changed.map((c) => c.key)).toEqual(['weeklyMail', 'houseEmails']);
      await store.set({ weeklyMail: false }, 'boss@example.com');
      await store.set({ weeklyMail: true }, 'other@example.com');
    } finally {
      if (before === undefined) delete process.env.SHAWARMA_WEEKLY_MAIL; else process.env.SHAWARMA_WEEKLY_MAIL = before;
    }
    const rows = (await kit().db.query<{ admin_email: string; action: string; detail: unknown }>('select admin_email::text, action, detail from admin_audit order by id')).rows;
    expect(rows).toEqual([
      { admin_email: 'boss@example.com', action: 'set_setting', detail: { key: 'weeklyMail', old: true, new: false, oldFrom: 'env' } },
      { admin_email: 'boss@example.com', action: 'set_setting', detail: { key: 'houseEmails', old: [], new: ['t@x.io'], oldFrom: 'default' } },
      { admin_email: 'other@example.com', action: 'set_setting', detail: { key: 'weeklyMail', old: false, new: true, oldFrom: 'settings' } },
    ]);
    expect((await kit().db.query('select key, value, updated_by::text from app_settings order by key')).rows).toEqual([
      { key: 'houseEmails', value: ['t@x.io'], updated_by: 'boss@example.com' },
      { key: 'weeklyMail', value: true, updated_by: 'other@example.com' },
    ]);
  });

  test('the database cannot be read: the last values hold', async () => {
    store.attach(kit().db);
    await store.set({ loopPack: true }, 'boss@example.com');
    // (a refresh that fails keeps the memory: simulated by a store whose table read throws)
    const broken = { query: async () => { throw new Error('down'); } };
    const s2 = new SettingsStore(0, () => clock);
    s2.attach(kit().db);
    await s2.refresh();
    (s2 as unknown as { db: unknown }).db = broken;
    clock += 10;
    expect(s2.get('loopPack', {})).toBe(true);
    await new Promise((r) => setTimeout(r, 10));
    expect(s2.get('loopPack', {})).toBe(true);
  });
});

describe('admins and live views', () => {
  afterEach(() => { delete process.env.SHAWARMA_OWNER_EMAIL; });

  test('the root admin (SHAWARMA_OWNER_EMAIL) is always an admin, on top of the Admins setting', () => {
    expect(rootAdmin({})).toBeNull();
    expect(rootAdmin({ SHAWARMA_OWNER_EMAIL: ' Sam@Example.com ' })).toBe('sam@example.com');
    expect([...adminSet({ SHAWARMA_OWNER_EMAIL: 'sam@example.com', SHAWARMA_ADMIN_EMAILS: 'b@x.io' })]).toEqual(['sam@example.com', 'b@x.io']);
    expect(adminSet({}).size).toBe(0);
  });

  test('live(): each read follows the source; a spread copies the moment', () => {
    let on = false;
    const cfg = live(() => ({ on, perDay: 2 }));
    expect(cfg.on).toBe(false);
    on = true;
    expect(cfg.on).toBe(true);
    expect({ ...cfg }).toEqual({ on: true, perDay: 2 });
    expect(JSON.parse(JSON.stringify(cfg))).toEqual({ on: true, perDay: 2 });
  });

  test('liveSet(): has, size and spread follow the source', () => {
    let s = new Set(['a@x.io']);
    const v = liveSet(() => s);
    expect(v.has('a@x.io')).toBe(true);
    s = new Set(['b@x.io', 'c@x.io']);
    expect(v.has('a@x.io')).toBe(false);
    expect(v.size).toBe(2);
    expect([...v]).toEqual(['b@x.io', 'c@x.io']);
  });
});
