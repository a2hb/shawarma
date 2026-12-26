// A copy of everything one person has, and deleting their account with everything in it: the operator
// commands (cli.ts) and the in-app Account page (http/account.ts) share these.
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Db, Queryable } from './db';
import type { LocalFileStore } from './files';
import { stopAddress } from './trackMail/trackMail';
import { readSubscription, subscriptionPlan } from './billing/allowance';
import { PLANS } from './billing/plans';
import type { PolarApi, PolarSubscription } from './billing/polar';
import { passReceipts } from './billing/passes';
import { certificatesOf } from './certificates/store';
import { trackReceipts } from './billing/trackPurchase';
import { emailFingerprint } from './operator/emailHistory';

export class AccountError extends Error {}

async function userByEmail(db: Db, email: string): Promise<{ id: string; email: string; name: string | null; created_at: Date }> {
  const r = await db.query<{ id: string; email: string; name: string | null; created_at: Date }>(
    'select id, email, name, created_at from users where email = $1', [email.trim()],
  );
  if (!r.rows[0]) throw new AccountError(`No account with the email ${email}`);
  return r.rows[0];
}

export interface ExportSummary { userId: string; projects: number; files: number }

/** Everything one person has in the database, as one JSON-ready object (no file bytes; `files` lists them). */
export async function accountData(db: Db, userId: string): Promise<{
  exportedAt: string;
  account: unknown;
  subscription: unknown;
  aiUsageByMonth: unknown[];
  sessions: unknown[];
  accountEvents: unknown[];
  emailsSent: unknown[];
  projects: { id: string; slug: string; name: string; code: string; created_at: Date; updated_at: Date; trashed_at: Date | null; versions: unknown[]; chat: unknown[] }[];
  /**
   * The come-back mails about this person's track (email/comeback.ts): which mail, whether it carried a new version,
   * when it was sent, when its button was used, when and how the person unsubscribed from it, and whether the mail
   * provider reported a bounce or a spam complaint for it.
   */
  comebackMails: unknown[];
  /**
   * The named tests this person was in (operator/namedTests.ts): the test's name and end, when they joined, and what
   * they did at its end (saw the ask, tapped Keep Pro, chose to go back to Free), or when they were taken out.
   */
  tests: unknown[];
  /** Public track pages (/s/<id>) this person shared: the shared code, plays and remixes. */
  shares: unknown[];
  /** Tracks paid for once ("Take this track with you"): the track, what was paid, when, the order, whether it was refunded. */
  trackPurchases: unknown[];
  /** The rights certificates of this person's tracks: number, track, version, plan, date, and whether their public name shows. */
  certificates: unknown[];
  /** Game nights of the game table (table/routes.ts): the scenes in order, the private notes and the themes. */
  gameNights: unknown[];
  /** Boards given to other game masters by a link (table/boards.ts): what each link holds, and how many copies were made. */
  sharedBoards: unknown[];
  /**
   * Push messages (push/service.ts): the two Settings switches, each device that said yes (its browser family, push
   * service, time zone and dates; never its keys or its address at the push service), and the messages sent (kind,
   * when, how many devices took it, when it was tapped).
   */
  push: { settings: unknown; devices: unknown[]; messages: unknown[] };
  files: { project: string; kind: string; name: string; bytes: number; created_at: Date }[];
}> {
  const account = (await db.query(
    'select id, email, name, nickname, avatar_url, created_at, terms_version, privacy_version, mail_consent, mail_consent_at, mail_consent_version, suspended_at, suspended_reason from users where id = $1', [userId],
  )).rows[0];
  if (!account) throw new AccountError('No such account');
  const sub = await readSubscription(db, userId);
  const usage = await db.query(
    `select to_char(date_trunc('month', created_at), 'YYYY-MM') as month, count(*)::int as replies, sum(cost_usd)::float8 as cost_usd
     from usage_events where user_id = $1 group by 1 order by 1`, [userId],
  );
  // what the Privacy page lists: sessions (no token hashes), the getting-started steps and limit hits, the emails sent
  const [sessions, funnel, caps, emails] = await Promise.all([
    db.query('select created_at, last_seen_at, expires_at, user_agent, host(ip) as ip from sessions where user_id = $1 order by created_at', [userId]),
    db.query('select kind, created_at from funnel_events where user_id = $1 order by created_at', [userId]),
    db.query(`select 'limit reached: ' || kind as kind, created_at from cap_hits where user_id = $1 order by created_at`, [userId]),
    db.query('select kind, status, sent_at, created_at from email_log where user_id = $1 order by created_at', [userId]),
  ]);
  const comeback = await db.query(
    `select kind, variant, status, created_at, sent_at, opened_at as link_used_at, unsubscribed_at, unsubscribed_via,
            bounced_at is not null as bounced, complained_at is not null as spam_complaint
       from comeback_mail where user_id = $1 order by id`, [userId]);
  const tests = await db.query(
    `select t.name, t.ends_at, m.joined_at, m.removed_at, m.ask_seen_at, m.keep_pro_at, m.back_to_free_at
       from test_members m join tests t on t.id = m.test_id where m.user_id = $1 order by m.joined_at`, [userId]);
  const accountEvents = [...funnel.rows, ...caps.rows].sort((a, b) => +new Date(a.created_at) - +new Date(b.created_at));
  const projects = await db.query<{ id: string; slug: string; name: string; code: string; created_at: Date; updated_at: Date; trashed_at: Date | null }>(
    'select id, slug, name, code, created_at, updated_at, trashed_at from projects where owner_id = $1 order by created_at', [userId],
  );
  const out = [];
  for (const p of projects.rows) {
    const [versions, chat] = await Promise.all([
      db.query('select seq, name, code, source, message, created_at from versions where project_id = $1 order by seq', [p.id]),
      db.query('select role, body, created_at from chat_entries where project_id = $1 order by id', [p.id]),
    ]);
    out.push({ ...p, versions: versions.rows, chat: chat.rows });
  }
  const shares = await db.query(
    `select id, name, code, remix, plays, remixes, created_at, updated_at, stopped_at, taken_down_at
     from shares where owner_id = $1 order by created_at`, [userId],
  );
  const [pushSettings, pushDevices, pushMessages] = await Promise.all([
    db.query('select push_friend as friend_changed_my_track, push_free as free_changes_are_back from users where id = $1', [userId]),
    db.query(`select ua_family as browser, split_part(split_part(endpoint, '://', 2), '/', 1) as push_service, time_zone, created_at, seen_at, last_ok_at
                from push_subscriptions where user_id = $1 order by created_at`, [userId]),
    db.query(`select kind, created_at as sent_at, devices, opened_at from push_events where user_id = $1 and event = 'sent' order by id`, [userId]),
  ]);
  const files = await db.query<{ project: string; kind: string; name: string; bytes: number; created_at: Date }>(
    `select p.slug as project, 'sample' as kind, s.sound_name || '/' || s.file_name as name, s.bytes::float8 as bytes, s.created_at
       from samples s join projects p on p.id = s.project_id where p.owner_id = $1
     union all
     select p.slug, 'export ' || e.kind, e.stem, e.bytes::float8, e.created_at
       from exports e join projects p on p.id = e.project_id where p.owner_id = $1
     order by 1, 5`, [userId],
  );
  const passes = await passReceipts(db, userId);
  const boards = await db.query('select id, night_id, doc, copies, created_at, updated_at from table_boards where owner_id = $1 order by created_at', [userId]);
  const nights = await db.query('select id, doc, updated_at from table_nights where user_id = $1 order by updated_at', [userId]);
  return {
    exportedAt: new Date().toISOString(), account, subscription: sub, aiUsageByMonth: usage.rows,
    sessions: sessions.rows, accountEvents, emailsSent: emails.rows, comebackMails: comeback.rows, tests: tests.rows, projects: out, shares: shares.rows, trackPurchases: await trackReceipts(db, userId), certificates: await certificatesOf(db, userId), gameNights: nights.rows, sharedBoards: boards.rows, ...(passes.length ? { passes } : {}),
    push: { settings: pushSettings.rows[0] ?? null, devices: pushDevices.rows, messages: pushMessages.rows }, files: files.rows,
  };
}

/**
 * Writes one person's data into `outDir` (which must not exist yet): account.json (account, plan,
 * AI usage by month, list of files), projects/<slug>.json (code, versions, chat, also trashed projects)
 * and files/ (their samples and exports, as stored).
 */
export async function exportAccount(db: Db, files: LocalFileStore, email: string, outDir: string): Promise<ExportSummary> {
  const user = await userByEmail(db, email);
  await fs.mkdir(outDir, { recursive: false });
  const data = await accountData(db, user.id);
  const { projects, ...account } = data;
  await fs.writeFile(path.join(outDir, 'account.json'), JSON.stringify(account, null, 2));
  await fs.mkdir(path.join(outDir, 'projects'));
  for (const p of projects) {
    const name = `${p.slug}${p.trashed_at ? `-trashed-${p.id.slice(0, 8)}` : ''}.json`;
    await fs.writeFile(path.join(outDir, 'projects', name), JSON.stringify(p, null, 2));
  }
  let copied = 0;
  const src = files.path(`users/${user.id}`);
  if (await fs.stat(src).catch(() => null)) {
    await fs.cp(src, path.join(outDir, 'files'), { recursive: true });
    copied = (await fs.readdir(path.join(outDir, 'files'), { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).length;
  }
  return { userId: user.id, projects: projects.length, files: copied };
}

/**
 * Why `userId` cannot delete their account now, or null: a Pro subscription (or trial) in Polar that will
 * still charge them. One cancelled at the period's end charges nothing more, so it does not block; nor
 * does Pro the operator comped (it charges nothing, and goes with the account).
 */
export async function deletionBlocker(db: Db, userId: string, now = new Date()): Promise<string | null> {
  const sub = await readSubscription(db, userId);
  const plan = subscriptionPlan(sub, now);
  if (plan === 'free' || sub!.cancel_at_period_end) return null;
  return sub!.status === 'trialing'
    ? 'You have a Pro trial that turns into a paid subscription. Cancel it first (Manage billing), then delete your account.'
    : `You have a ${PLANS[plan].label} subscription that renews. Cancel it first (Manage billing), then delete your account.`;
}

/** Why Polar says this person can't delete their account now (a subscription there that will still charge), or null. */
export function polarDeletionBlocker(subs: readonly PolarSubscription[]): string | null {
  const charging = subs.find((s) => ['active', 'trialing', 'past_due'].includes(s.status) && !s.cancelAtPeriodEnd);
  if (!charging) return null;
  return charging.status === 'trialing'
    ? 'You have a Pro trial that turns into a paid subscription. Cancel it first (Manage billing), then delete your account.'
    : 'You have a Pro subscription that renews. Cancel it first (Manage billing), then delete your account.';
}

/**
 * Ends every way into the account except the sessions (sessions.ts deleteUserSessions does those): API keys and app
 * (OAuth) connections are revoked, and unused laptop links and sign-in codes for its address stop working. "Sign out
 * everywhere" and account deletion use it. Returns what was ended.
 */
export async function revokeSignIns(db: Queryable, userId: string): Promise<{ apiKeys: number; connections: number; links: number; codes: number }> {
  const u = (await db.query<{ email: string }>('select email from users where id = $1', [userId])).rows[0];
  const apiKeys = (await db.query('update api_keys set revoked_at = now() where user_id = $1 and revoked_at is null', [userId])).rowCount ?? 0;
  const conns = await db.query<{ id: string }>('update oauth_connections set revoked_at = now() where user_id = $1 and revoked_at is null returning id', [userId]);
  await db.query('delete from oauth_tokens where connection_id in (select id from oauth_connections where user_id = $1)', [userId]);
  await db.query('update oauth_codes set used_at = now() where user_id = $1 and used_at is null', [userId]);
  if (!u) return { apiKeys, connections: conns.rowCount ?? 0, links: 0, codes: 0 };
  // links by inbox (a link to another spelling of the address signs into this account too); codes by exact address
  const links = (await db.query('update laptop_links set used_at = now() where used_at is null and person_address(email) = person_address($1)', [u.email])).rowCount ?? 0;
  const codes = (await db.query('update sign_in_codes set expires_at = now() where email_hash = $1 and used_at is null and expires_at > now()', [emailFingerprint(u.email)])).rowCount ?? 0;
  return { apiKeys, connections: conns.rowCount ?? 0, links, codes };
}

/**
 * Deletes one account for good by id: rows (all cascade from users) and files, and the laptop links and sign-in
 * codes for its address (they hold no user id), so an old link can't make the account again.
 */
export async function deleteAccountById(db: Db, files: LocalFileStore, userId: string): Promise<void> {
  const u = (await db.query<{ email: string }>('select email from users where id = $1', [userId])).rows[0];
  if (u) {
    await db.query('delete from laptop_links where person_address(email) = person_address($1)', [u.email]);
    await stopAddress(db, u.email);
    await db.query('delete from sign_in_codes where email_hash = $1', [emailFingerprint(u.email)]);
  }
  await db.query('delete from users where id = $1', [userId]);
  await files.removePrefix(`users/${userId}`);
}

/**
 * Deletes one person's account for good: their projects, versions, chats, usage, sessions, search
 * entries and plan row (all cascade from users) and their files. Refused while they are on Pro, so a
 * paying subscription is not left running in Polar: cancel it there first, or pass `force`.
 */
export async function deleteAccount(db: Db, files: LocalFileStore, email: string, opts: { force?: boolean; now?: Date; polar?: PolarApi } = {}): Promise<{ userId: string }> {
  const user = await userByEmail(db, email);
  const plan = subscriptionPlan(await readSubscription(db, user.id), opts.now ?? new Date());
  if (!opts.force && plan !== 'free') {
    throw new AccountError(`${email} is on ${PLANS[plan].label}. Cancel or revoke the subscription in Polar first (or pass --force).`);
  }
  // the Polar customer goes first (it would keep our id and block the same person checking out again)
  await opts.polar?.deleteCustomerByExternalId(user.id);
  await deleteAccountById(db, files, user.id);
  return { userId: user.id };
}
