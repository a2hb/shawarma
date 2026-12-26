// The Account page's routes (hosted mode): a copy of my data, delete my account, sign out everywhere,
// recording that someone has seen the updated Terms / Privacy page, and the Settings switch for emails about
// the person's track (the sign-up sheet's yes-tick: users.mail_consent). Every route acts for the
// signed-in person only (c.get('user')).
import type { Hono, MiddlewareHandler } from 'hono';
import { z } from 'zod';
import { LEGAL_VERSIONS, legalChanges, mailConsentShown } from '@shawarma/shared';
import { accountData, deleteAccountById, deletionBlocker, polarDeletionBlocker, revokeSignIns } from '../accounts';
import type { AppEnv } from '../auth/context';
import { clearSessionCookie, deleteUserSessions } from '../auth/sessions';
import type { PolarApi } from '../billing/polar';
import type { Db, Queryable } from '../db';
import type { LocalFileStore } from '../files';
import { log } from '../log';

export interface AccountDeps {
  db: Db;
  files: LocalFileStore;
  secureCookies: boolean;
  /** Account deletion also deletes the Polar customer (so the email can check out again later). */
  polar: PolarApi;
  /** Rate limit for the export download. */
  exportRate: MiddlewareHandler<AppEnv>;
  now(): Date;
}

const deleteBody = z.object({ confirm: z.string().max(400) }).strict();
// `version`: the version of the words the Settings page showed (shared: mailConsentShown); a page from before sends none
const mailBody = z.object({ trackMail: z.boolean(), version: z.string().max(20).optional() }).strict();

/** Pages (terms, privacy) that changed since this person last accepted them. */
export async function legalUpdates(db: Queryable, userId: string) {
  const r = await db.query<{ terms_version: string | null; privacy_version: string | null }>(
    'select terms_version, privacy_version from users where id = $1', [userId],
  );
  const row = r.rows[0];
  return row ? legalChanges({ terms: row.terms_version, privacy: row.privacy_version }) : [];
}

export function registerAccountRoutes(app: Hono<AppEnv>, deps: AccountDeps) {
  // Export my data: one JSON file with the account, plan, AI usage, every project (also those in the
  // trash) with its versions and chat, and the list of sample and export files
  app.get('/api/account/export', deps.exportRate, async (c) => {
    const data = await accountData(deps.db, c.get('user').id);
    c.header('Content-Disposition', `attachment; filename="shawarma-data-${data.exportedAt.slice(0, 10)}.json"`);
    c.header('Cache-Control', 'no-store');
    return c.json(data);
  });

  // Delete my account: the person types their email to confirm. Refused while a subscription will still
  // charge them (cancel it in Manage billing first).
  app.post('/api/account/delete', async (c) => {
    const user = c.get('user');
    let raw: unknown;
    try { raw = await c.req.json(); } catch { return c.json({ error: 'Type your email address to confirm.' }, 400); }
    const parsed = deleteBody.safeParse(raw);
    if (!parsed.success || parsed.data.confirm.trim().toLowerCase() !== user.email.toLowerCase()) {
      return c.json({ error: 'Type your email address exactly as shown to confirm.', code: 'confirm_mismatch' }, 400);
    }
    const blocked = await deletionBlocker(deps.db, user.id, deps.now());
    if (blocked) return c.json({ error: blocked, code: 'subscription_active' }, 409);
    // Polar itself is asked, not only our subscriptions row: the checkout's webhook may not have arrived yet, and a
    // subscription left in Polar would keep charging an account that is gone. Then the Polar customer goes (it would
    // keep our old id, and the same person signing up again could not check out). Any failure there refuses the
    // deletion: nothing is deleted.
    const unreachable = () => c.json({ error: "Couldn't reach the payment service to close your billing account. Nothing was deleted; try again in a minute." }, 502);
    try {
      const state = await deps.polar.getCustomerStateByExternalId(user.id);
      const charging = state ? polarDeletionBlocker(state.subscriptions) : null;
      if (charging) return c.json({ error: charging, code: 'subscription_active' }, 409);
      await deps.polar.deleteCustomerByExternalId(user.id);
    } catch (e) {
      log.warn('polar customer check or delete failed; account kept', { err: e });
      return unreachable();
    }
    await deleteAccountById(deps.db, deps.files, user.id);
    clearSessionCookie(c, { secure: deps.secureCookies });
    return c.json({ ok: true });
  });

  // Sign out everywhere: every session of this person, this one included, and every other way in: API keys, app
  // connections, unused laptop links and sign-in codes
  app.post('/api/account/sign-out-everywhere', async (c) => {
    const id = c.get('user').id;
    const ended = await revokeSignIns(deps.db, id);
    const n = await deleteUserSessions(deps.db, id);
    clearSessionCookie(c, { secure: deps.secureCookies });
    return c.json({ ok: true, sessions: n, apiKeys: ended.apiKeys, connections: ended.connections, links: ended.links });
  });

  // Emails about my track (Settings): the answer the person gave on the sign-up sheet, and the switch to change it.
  // Each change records when; a yes records the wording in use now (the switch shows the same words).
  app.get('/api/account/mail', async (c) => {
    const r = await deps.db.query<{ mail_consent: boolean }>('select mail_consent from users where id = $1', [c.get('user').id]);
    return c.json({ trackMail: r.rows[0]?.mail_consent === true });
  });
  app.put('/api/account/mail', async (c) => {
    let raw: unknown;
    try { raw = await c.req.json(); } catch { raw = undefined; }
    const parsed = mailBody.safeParse(raw);
    if (!parsed.success) return c.json({ error: 'Say yes or no.', code: 'invalid' }, 400);
    const on = parsed.data.trackMail;
    await deps.db.query(
      `update users set mail_consent = $2, mail_consent_at = $3, mail_consent_version = case when $2 then $4::text else mail_consent_version end
        where id = $1 and mail_consent is distinct from $2`,
      [c.get('user').id, on, deps.now(), mailConsentShown(parsed.data.version)]);
    return c.json({ trackMail: on });
  });

  // The "Terms/Privacy updated" notice was dismissed: record the current versions
  app.post('/api/account/legal', async (c) => {
    await deps.db.query('update users set terms_version = $2, privacy_version = $3 where id = $1',
      [c.get('user').id, LEGAL_VERSIONS.terms, LEGAL_VERSIONS.privacy]);
    return c.json({ ok: true });
  });
}
