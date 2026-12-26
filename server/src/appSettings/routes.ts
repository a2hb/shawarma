// The Settings page's API (Admin, Settings), behind the admin check of operator/routes.ts (registerAdmin):
//   GET /api/admin/settings  every setting: its value, where the value comes from (settings, env or default), its
//                            words, tab and limits; the root admin (SHAWARMA_OWNER_EMAIL). Never a secret: the registry
//                            holds none.
//   PUT /api/admin/settings  { values: { key: value, ... } }: checks every value, then saves them together with one
//                            admin_audit row each (who, key, old -> new). An admin cannot take themself out of Admins.
import type { Context, Hono } from 'hono';
import type { AppEnv } from '../auth/context';
import { SETTINGS, SETTING_TABS, SettingsError, type SettingKey } from './registry';
import { appSettings, rootAdmin, type SettingsStore } from './store';

export interface SettingsRouteDeps {
  /** Default: the server's one store (appSettings). */
  store?: SettingsStore;
  env?: NodeJS.ProcessEnv;
}

export function settingsReport(store: SettingsStore, env: NodeJS.ProcessEnv = process.env) {
  return {
    tabs: SETTING_TABS,
    owner: rootAdmin(env),
    saving: store.attached,
    settings: store.list(env).map(({ key, value, from }) => ({ key, ...SETTINGS[key], value, from })),
  };
}

export function registerSettingsAdmin(app: Hono<AppEnv>, deps: SettingsRouteDeps = {}): void {
  const store = deps.store ?? appSettings;
  const env = deps.env ?? process.env;
  app.get('/api/admin/settings', (c) => c.json(settingsReport(store, env)));
  app.put('/api/admin/settings', async (c: Context<AppEnv>) => {
    let body: unknown;
    try { body = await c.req.json(); } catch { return c.json({ error: 'Send JSON' }, 400); }
    const values = (body as { values?: unknown } | null)?.values;
    if (!values || typeof values !== 'object' || Array.isArray(values)) return c.json({ error: 'Send { values: { … } }' }, 400);
    const me = c.get('user').email.trim().toLowerCase();
    try {
      const changed = await store.set(values as Record<string, unknown>, me, (next) => {
        // never lock yourself out: a new Admins list keeps the one saving it (the root admin always is one)
        if ('adminEmails' in values && me !== rootAdmin(env) && !(next('adminEmails' satisfies SettingKey) as string[]).includes(me)) {
          throw new SettingsError('You can’t take yourself out of Admins. Ask another admin, or the owner.');
        }
      });
      return c.json({ ...settingsReport(store, env), changed: changed.map((x) => x.key) });
    } catch (e) {
      if (e instanceof SettingsError) return c.json({ error: e.message }, e.status);
      throw e;
    }
  });
}
