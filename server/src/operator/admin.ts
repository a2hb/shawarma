// The admin view's data and actions (routes in operator/routes.ts). Who is an admin: Settings, Team (appSettings/store.ts adminSet).
// Every action writes admin_audit (the admin's email, the action, the target user id, the details).
import { tx, type Db, type Queryable } from '../db';
import { alwaysBestAvailable } from '../ai/routing';
import { allowancePeriod, checkAllowance, effectivePlan, onTrial, subscriptionPlan, type SubscriptionRow } from '../billing/allowance';
import { FREE_TASTE, freeWeekOf, PLANS, TRIAL, type PlanId } from '../billing/plans';
import { trackReceipts, type TrackReceipt } from '../billing/trackPurchase';
import { hashUserId } from '../log';
import { listShares, type AdminShare } from '../shares/shares';
import { fingerprintSql, personAddress } from './emailHistory';
import { adminSet, setting } from '../appSettings/store';
import { parseEmailList } from '../appSettings/registry';

/**
 * A comma-separated list of addresses, compared without case. With no argument: who is an admin now (the root admin and
 * Settings' Admins, else SHAWARMA_ADMIN_EMAILS). Empty: nobody is an admin.
 */
export function parseAdminEmails(raw?: string): Set<string> {
  return raw === undefined ? adminSet() : new Set(parseEmailList(raw));
}

export const isAdmin = (admins: ReadonlySet<string>, email: string | undefined | null) => Boolean(email && admins.has(email.trim().toLowerCase()));

/**
 * Whether `email` reaches an admin's inbox (any case, a +tag, Gmail's dots: personAddress). Such an address signs in
 * with Google only (auth/emailCode.ts, auth/laptopLink.ts): an emailed code or link would make the admin account
 * only as strong as one email.
 */
export const isAdminInbox = (admins: ReadonlySet<string>, email: string | undefined | null) => {
  if (!email) return false;
  const inbox = personAddress(email);
  for (const a of admins) if (personAddress(a) === inbox) return true;
  return false;
};

export class AdminError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409 = 400) { super(message); }
}

export interface UserRow {
  id: string;
  email: string;
  name: string | null;
  createdAt: string;
  lastActiveAt: string | null;
  plan: PlanId;
  status: string;
  trialEnd: string | null;
  periodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  compUntil: string | null;
  suspendedAt: string | null;
  suspendedReason: string | null;
  spentPeriodUsd: number;
  allowanceUsd: number;
  spentAllTimeUsd: number;
  storageBytes: number;
  /** The tag this user's lines carry in the logs (userHash). */
  logHash: string;
  /** The /go/<source> link they signed up through (e.g. tiktok), if any. */
  signupSource: string | null;
  /** The plan chip they fall under (Pro split by trial, comp, past due, cancelling). */
  planKind: PlanKind;
  /** Share of the period's allowance used, 0..100, as their app shows it (Free: of the free replies). */
  usedPercent: number;
}

/** One plan chip per person: the paid plans are split by why they have it and what happens next. */
export const PLAN_KINDS = ['free', 'trial', 'pro', 'studio', 'comp', 'past_due', 'cancelling'] as const;
export type PlanKind = typeof PLAN_KINDS[number];
export const ACTIVITY_KINDS = ['active7', 'near', 'suspended'] as const;
export type ActivityKind = typeof ACTIVITY_KINDS[number];
export const SIGNED_DAYS = [7, 30, 90] as const;
export const USER_SORTS = ['created', 'last_active', 'ai_period', 'ai_all', 'storage'] as const;
export type UserSort = typeof USER_SORTS[number];
/** "Near allowance": this share of the period's allowance used (Free: of its free replies). */
export const NEAR_ALLOWANCE_PERCENT = 80;
export const USERS_PAGE_SIZE = 100;

/** The plan chip a subscriptions row puts someone under at `now`. */
export function planKind(row: SubscriptionRow | null, now: Date): PlanKind {
  if (effectivePlan(row, now) === 'free') return 'free';
  if (subscriptionPlan(row, now) === 'free') return 'comp';
  if (row!.status === 'past_due') return 'past_due';
  if (row!.cancel_at_period_end) return 'cancelling';
  if (row!.status === 'trialing') return 'trial';
  return subscriptionPlan(row, now) === 'studio' ? 'studio' : 'pro';
}

interface BulkRow {
  id: string; email: string; name: string | null; created_at: Date; suspended_at: Date | null; suspended_reason: string | null;
  signup_source: string | null; allowance_reset_at: Date | null; has_sub: boolean; plan: string; status: string;
  current_period_start: Date | null; current_period_end: Date | null; cancel_at_period_end: boolean; trial_end: Date | null;
  billing_interval: 'month' | 'year' | null; comp_until: Date | null; comp_plan: string | null; taste_used: number; last_active: Date | null; spent_all: number; storage: number;
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/**
 * Every account (or the ones in `ids`) as the admin view shows it, in three queries whatever the number of
 * people: the plan, period and allowance come from the same functions checkAllowance uses (billing/allowance.ts),
 * so a row here always agrees with what that person's app says.
 */
async function loadUsers(db: Queryable, now: Date, ids: string[] | null = null): Promise<UserRow[]> {
  const r = await db.query<BulkRow>(
    `select u.id, u.email::text as email, u.name, u.created_at, u.suspended_at, u.suspended_reason, u.signup_source, u.allowance_reset_at,
       s.user_id is not null as has_sub, coalesce(s.plan, 'free') as plan, coalesce(s.status, 'none') as status, s.current_period_start,
       s.current_period_end, coalesce(s.cancel_at_period_end, false) as cancel_at_period_end, s.trial_end, s.billing_interval, o.until as comp_until, o.plan as comp_plan,
       greatest(case when u.free_taste_week = $2::date then u.free_taste_replies else 0 end,
                case when h.taste_week = $2::date then coalesce(h.taste_replies, 0) else 0 end) as taste_used,
       greatest((select max(last_seen_at) from sessions where user_id = u.id), (select max(created_at) from usage_events where user_id = u.id)) as last_active,
       (select coalesce(sum(cost_usd), 0)::float8 from usage_events where user_id = u.id) as spent_all,
       (coalesce((select sum(x.bytes) from samples x join projects p on p.id = x.project_id where p.owner_id = u.id), 0)
         + coalesce((select sum(x.bytes) from exports x join projects p on p.id = x.project_id where p.owner_id = u.id), 0))::float8 as storage
     from users u left join subscriptions s on s.user_id = u.id left join plan_overrides o on o.user_id = u.id
       left join email_history h on h.email_hash = ${fingerprintSql('u.email')}
     where u.deleted_at is null and ($1::uuid[] is null or u.id = any($1::uuid[]))`,
    [ids, freeWeekOf(now).key],   // the free changes are this week's (migration 060)
  );
  const rows = r.rows.map((b) => {
    // readSubscription's row: none without a subscription, a comp or a reset
    const sub: SubscriptionRow | null = !b.has_sub && !b.comp_until && !b.allowance_reset_at ? null : {
      plan: b.plan, status: b.status, current_period_start: b.current_period_start, current_period_end: b.current_period_end,
      cancel_at_period_end: b.cancel_at_period_end, trial_end: b.trial_end, billing_interval: b.billing_interval, comp_until: b.comp_until, comp_plan: b.comp_plan,
      allowance_reset_at: b.allowance_reset_at,
    };
    const plan = effectivePlan(sub, now);
    const trial = onTrial(sub, now);
    const { start, end } = allowancePeriod(plan, sub, now);
    const from = sub?.allowance_reset_at && sub.allowance_reset_at > start ? sub.allowance_reset_at : start;
    return { b, sub, plan, trial, from, end };
  });
  const spent = await db.query<{ id: string; spent: number }>(
    `select x.id, coalesce(sum(e.cost_usd), 0)::float8 as spent from unnest($1::uuid[], $2::timestamptz[], $3::timestamptz[]) as x(id, f, t)
     left join usage_events e on e.user_id = x.id and e.created_at >= x.f and e.created_at < x.t group by x.id`,
    [rows.map((x) => x.b.id), rows.map((x) => x.from), rows.map((x) => x.end)],
  );
  const spentBy = new Map(spent.rows.map((x) => [x.id, x.spent]));
  return rows.map(({ b, sub, plan, trial }) => {
    const spentPeriodUsd = spentBy.get(b.id) ?? 0;
    const allowanceUsd = trial ? TRIAL.allowanceUsd : PLANS[plan].monthlyAllowanceUsd;
    // the share checkAllowance reports: Free's free replies, else the period's allowance
    const usedPercent = plan === 'free'
      ? Math.floor((Math.min(FREE_TASTE.replies, b.taste_used) / FREE_TASTE.replies) * 100)
      : allowanceUsd <= 0 ? 100 : Math.min(100, Math.floor((spentPeriodUsd / allowanceUsd) * 100));
    return {
      id: b.id,
      email: b.email,
      name: b.name,
      createdAt: b.created_at.toISOString(),
      lastActiveAt: iso(b.last_active),
      plan,
      planKind: planKind(sub, now),
      status: sub?.status ?? 'none',
      trialEnd: iso(sub?.trial_end),
      periodEnd: iso(sub?.current_period_end),
      cancelAtPeriodEnd: Boolean(sub?.cancel_at_period_end),
      compUntil: iso(sub?.comp_until),
      suspendedAt: iso(b.suspended_at),
      suspendedReason: b.suspended_reason,
      spentPeriodUsd,
      allowanceUsd,
      usedPercent,
      spentAllTimeUsd: b.spent_all,
      storageBytes: b.storage,
      logHash: hashUserId(b.id),
      signupSource: b.signup_source,
    };
  });
}

async function describeOne(db: Queryable, id: string, now: Date): Promise<UserRow> {
  const [u] = await loadUsers(db, now, [id]);
  if (!u) throw new AdminError('No such user', 404);
  return u;
}

export interface UserQuery {
  /** Part of the email or name, any case. */
  q?: string;
  plan?: PlanKind | null;
  /** Signed up in the last 7, 30 or 90 days. */
  signedDays?: number | null;
  /** A signup_source, or "direct" for none. */
  source?: string | null;
  activity?: ActivityKind | null;
  sort?: UserSort;
  dir?: 'asc' | 'desc';
  /** 1-based. */
  page?: number;
}

export interface UserList {
  users: UserRow[];
  /** What each chip would give with the other groups' choices (and the search) as they are. */
  counts: {
    plan: Record<'all' | PlanKind, number>;
    signed: Record<'all' | '7' | '30' | '90', number>;
    source: Record<string, number>;
    activity: Record<'all' | ActivityKind, number>;
  };
  /** People matching every filter (all pages). */
  total: number;
  page: number;
  pageSize: number;
}

type Group = 'plan' | 'signed' | 'source' | 'activity';
const DIRECT = 'direct';

/**
 * The Users tab: search, the four chip groups (AND across groups, one choice per group), their counts,
 * sorting and a page of USERS_PAGE_SIZE. Filtered on the server over every account (loadUsers is three
 * queries, fine for the thousands of accounts this has to serve).
 */
export async function listUsers(db: Queryable, query: UserQuery = {}, now = new Date()): Promise<UserList> {
  const all = await loadUsers(db, now);
  const q = (query.q ?? '').trim().toLowerCase();
  const day = 864e5;
  const test: Record<Group, (u: UserRow, v: string) => boolean> = {
    plan: (u, v) => u.planKind === v,
    signed: (u, v) => now.getTime() - Date.parse(u.createdAt) <= Number(v) * day,
    source: (u, v) => (v === DIRECT ? !u.signupSource : u.signupSource === v),
    activity: (u, v) => (v === 'suspended' ? !!u.suspendedAt
      : v === 'near' ? u.usedPercent >= NEAR_ALLOWANCE_PERCENT
        : !!u.lastActiveAt && now.getTime() - Date.parse(u.lastActiveAt) <= 7 * day),
  };
  const chosen: Record<Group, string | null> = {
    plan: query.plan ?? null,
    signed: query.signedDays ? String(query.signedDays) : null,
    source: query.source ?? null,
    activity: query.activity ?? null,
  };
  const searched = q ? all.filter((u) => u.email.toLowerCase().includes(q) || (u.name ?? '').toLowerCase().includes(q)) : all;
  const passes = (u: UserRow, except: Group | null) =>
    (Object.keys(chosen) as Group[]).every((g) => g === except || chosen[g] === null || test[g](u, chosen[g]!));
  const countFor = (g: Group, options: string[]) => {
    const base = searched.filter((u) => passes(u, g));
    return Object.fromEntries([['all', base.length], ...options.map((o) => [o, base.filter((u) => test[g](u, o)).length])]);
  };
  const sources = [...new Set(all.map((u) => u.signupSource).filter((s): s is string => !!s))].sort();
  const matching = searched.filter((u) => passes(u, null));

  const key: Record<UserSort, (u: UserRow) => number | null> = {
    created: (u) => Date.parse(u.createdAt),
    last_active: (u) => (u.lastActiveAt ? Date.parse(u.lastActiveAt) : null),
    ai_period: (u) => u.spentPeriodUsd,
    ai_all: (u) => u.spentAllTimeUsd,
    storage: (u) => u.storageBytes,
  };
  const k = key[query.sort ?? 'created'];
  const sign = (query.dir ?? 'desc') === 'asc' ? 1 : -1;
  // no value (never active) last either way; ties newest first
  matching.sort((a, b) => {
    const x = k(a), y = k(b);
    if (x !== y) return x === null ? 1 : y === null ? -1 : (x - y) * sign;
    return Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.id.localeCompare(b.id);
  });
  const pages = Math.max(1, Math.ceil(matching.length / USERS_PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Math.floor(query.page ?? 1)));
  return {
    users: matching.slice((page - 1) * USERS_PAGE_SIZE, page * USERS_PAGE_SIZE),
    counts: {
      plan: countFor('plan', [...PLAN_KINDS]) as UserList['counts']['plan'],
      signed: countFor('signed', SIGNED_DAYS.map(String)) as UserList['counts']['signed'],
      source: countFor('source', [...sources, DIRECT]),
      activity: countFor('activity', [...ACTIVITY_KINDS]) as UserList['counts']['activity'],
    },
    total: matching.length,
    page,
    pageSize: USERS_PAGE_SIZE,
  };
}

export interface AuditRow { id: number; adminEmail: string; action: string; detail: unknown; createdAt: string }

/** One line of a person's history: a funnel step, a top-up, an admin action, or a suspension. */
export interface HistoryEvent {
  at: string;
  type: 'funnel' | 'topup' | 'admin' | 'suspended';
  /** The funnel step, the top-up pack ("5"), or the admin action (comp_pro, suspend...). */
  what: string;
  detail: Record<string, unknown>;
}

export interface UserDetail extends UserRow {
  audit: AuditRow[];
  /** The allowance period now: its days with their AI cost (the whole period, before any reset too), by model. */
  period: {
    start: string; end: string; trial: boolean;
    daily: { day: string; costUsd: number }[];
    byModel: { model: string; replies: number; costUsd: number }[];
  };
  /** This person's refusals at a limit, last 90 days, by kind. */
  capHits: { kind: string; count: number; lastAt: string }[];
  /** "Always use the best model": the setting, and whether it applies (paid Pro). */
  alwaysBest: { on: boolean; applies: boolean };
  /** Newest first. */
  history: HistoryEvent[];
  /** Their projects (not the trash), newest edit first; never the song's code. */
  projects: { id: string; name: string; updatedAt: string; bytes: number; share: 'live' | 'stopped' | 'taken_down' | null }[];
  payments: {
    subscription: { plan: string; status: string; interval: string | null; periodStart: string | null; periodEnd: string | null; trialEnd: string | null; cancelAtPeriodEnd: boolean; polarCustomer: boolean } | null;
    topUps: { id: number; pack: string; priceUsd: number; creditUsd: number; usedUsd: number; refunded: boolean; createdAt: string }[];
    /** Tracks paid for once ("Take this track with you", billing/trackPurchase.ts), newest first. */
    tracks: TrackReceipt[];
  };
  shares: AdminShare[];
}

/** /admin/users/<id>: everything about one person in one answer. */
export async function userDetail(db: Queryable, id: string, now = new Date()): Promise<UserDetail> {
  const row = await describeOne(db, id, now);
  const allowance = await checkAllowance(db, id, now);
  const start = allowance.periodStart, end = allowance.resetsAt;
  const [audit, daily, models, caps, best, funnel, topups, projects, sub, shares] = await Promise.all([
    db.query<{ id: number; admin_email: string; action: string; detail: Record<string, unknown>; created_at: Date }>(
      'select id, admin_email::text as admin_email, action, detail, created_at from admin_audit where target_user_id = $1 order by id desc limit 50', [id]),
    db.query<{ day: string; cost: number }>(
      `select to_char(d, 'YYYY-MM-DD') as day, coalesce((select sum(cost_usd) from usage_events e where e.user_id = $1
         and e.created_at >= greatest(d, $2::timestamptz) and e.created_at < d + interval '1 day'), 0)::float8 as cost
       from generate_series(date_trunc('day', $2::timestamptz at time zone 'utc') at time zone 'utc', least($3::timestamptz, $4::timestamptz) - interval '1 microsecond', interval '1 day') as d`,
      [id, start, end, now]),
    db.query<{ model: string; replies: number; cost: number }>(
      `select model, count(*)::int as replies, sum(cost_usd)::float8 as cost from usage_events
       where user_id = $1 and created_at >= $2 and created_at < $3 group by model order by cost desc`, [id, start, end]),
    db.query<{ kind: string; n: number; last: Date }>(
      `select kind, count(*)::int as n, max(created_at) as last from cap_hits where user_id = $1 and created_at >= $2 group by kind order by kind`,
      [id, new Date(now.getTime() - 90 * 864e5)]),
    db.query<{ on: boolean }>('select always_best_model as on from users where id = $1', [id]),
    db.query<{ kind: string; meta: Record<string, unknown>; created_at: Date }>('select kind, meta, created_at from funnel_events where user_id = $1', [id]),
    db.query<{ id: number; pack: string; price: number; credit: number; used: number; refunded: boolean; created_at: Date }>(
      `select id, pack, price_usd::float8 as price, credit_usd::float8 as credit, used_usd::float8 as used, refunded, created_at
       from topups where user_id = $1 order by created_at desc`, [id]),
    db.query<{ id: string; name: string; updated_at: Date; bytes: number; stopped_at: Date | null; taken_down_at: Date | null; shared: boolean }>(
      `select p.id, p.name, p.updated_at,
         (coalesce((select sum(bytes) from samples where project_id = p.id), 0) + coalesce((select sum(bytes) from exports where project_id = p.id), 0))::float8 as bytes,
         s.id is not null as shared, s.stopped_at, s.taken_down_at
       from projects p left join shares s on s.project_id = p.id
       where p.owner_id = $1 and p.trashed_at is null order by p.updated_at desc`, [id]),
    db.query<{ plan: string; status: string; billing_interval: string | null; current_period_start: Date | null; current_period_end: Date | null; trial_end: Date | null; cancel_at_period_end: boolean; polar_customer_id: string | null }>(
      'select plan, status, billing_interval, current_period_start, current_period_end, trial_end, cancel_at_period_end, polar_customer_id from subscriptions where user_id = $1', [id]),
    listShares(db, 100, id),
  ]);
  const auditRows = audit.rows.map((a) => ({ id: a.id, adminEmail: a.admin_email, action: a.action, detail: a.detail, createdAt: a.created_at.toISOString() }));
  const history: HistoryEvent[] = [
    ...funnel.rows.map((f) => ({ at: f.created_at.toISOString(), type: 'funnel' as const, what: f.kind, detail: f.meta })),
    ...topups.rows.map((t) => ({ at: t.created_at.toISOString(), type: 'topup' as const, what: t.pack, detail: { priceUsd: t.price, ...(t.refunded ? { refunded: true } : {}) } })),
    ...auditRows.map((a) => ({ at: a.createdAt, type: 'admin' as const, what: a.action, detail: { ...(a.detail as Record<string, unknown>), by: a.adminEmail } })),
  ];
  // a suspension made before the audit log (or by hand in the database) still shows
  if (row.suspendedAt && !auditRows.some((a) => a.action === 'suspend')) {
    history.push({ at: row.suspendedAt, type: 'suspended', what: 'suspended', detail: row.suspendedReason ? { reason: row.suspendedReason } : {} });
  }
  history.sort((a, b) => b.at.localeCompare(a.at));
  const s = sub.rows[0];
  return {
    ...row,
    audit: auditRows,
    period: {
      start: start.toISOString(), end: end.toISOString(), trial: allowance.trial,
      daily: daily.rows.map((d) => ({ day: d.day, costUsd: d.cost })),
      byModel: models.rows.map((m) => ({ model: m.model, replies: m.replies, costUsd: m.cost })),
    },
    capHits: caps.rows.map((c) => ({ kind: c.kind, count: c.n, lastAt: c.last.toISOString() })),
    alwaysBest: { on: Boolean(best.rows[0]?.on), applies: await alwaysBestAvailable(db, id, now) },
    history,
    projects: projects.rows.map((p) => ({
      id: p.id, name: p.name, updatedAt: p.updated_at.toISOString(), bytes: p.bytes,
      share: !p.shared ? null : p.taken_down_at ? 'taken_down' : p.stopped_at ? 'stopped' : 'live',
    })),
    payments: {
      subscription: s ? {
        plan: s.plan, status: s.status, interval: s.billing_interval, periodStart: iso(s.current_period_start), periodEnd: iso(s.current_period_end),
        trialEnd: iso(s.trial_end), cancelAtPeriodEnd: s.cancel_at_period_end, polarCustomer: Boolean(s.polar_customer_id),
      } : null,
      topUps: topups.rows.map((t) => ({ id: t.id, pack: t.pack, priceUsd: t.price, creditUsd: t.credit, usedUsd: t.used, refunded: t.refunded, createdAt: t.created_at.toISOString() })),
      tracks: await trackReceipts(db, id),
    },
    shares,
  };
}

async function audit(db: Queryable, admin: string, action: string, target: string, detail: Record<string, unknown> = {}) {
  await db.query('insert into admin_audit (admin_email, action, target_user_id, detail) values ($1, $2, $3, $4)', [admin, action, target, JSON.stringify(detail)]);
}

async function mustExist(db: Queryable, id: string): Promise<{ email: string }> {
  const r = await db.query<{ email: string }>('select email::text as email from users where id = $1 and deleted_at is null', [id]);
  if (!r.rows[0]) throw new AdminError('No such user', 404);
  return r.rows[0];
}

/** Pro until `until` regardless of Polar (null removes the comp). */
export async function compPro(db: Db, admin: string, id: string, until: Date | null, now = new Date()): Promise<void> {
  if (until && until <= now) throw new AdminError('The comp must end in the future');
  await tx(db, async (c) => {
    await mustExist(c, id);
    if (until) {
      await c.query(
        `insert into plan_overrides (user_id, until, created_by) values ($1, $2, $3)
         on conflict (user_id) do update set until = excluded.until, created_by = excluded.created_by, created_at = now(), test_id = null, plan = 'pro'`,
        [id, until, admin],
      );
    } else {
      await c.query('delete from plan_overrides where user_id = $1', [id]);
    }
    // a grant given or taken by hand is not a named test's grant (operator/namedTests.ts): the account leaves its
    // test, so the test's banner and ask (and its end date) no longer speak for this grant
    await c.query('update test_members set removed_at = $2 where user_id = $1 and removed_at is null', [id, now]);
    await audit(c, admin, until ? 'comp_pro' : 'uncomp_pro', id, until ? { until: until.toISOString() } : {});
  });
}

/** Suspends an account: every session ends now, and sign-in is refused until unsuspended. */
export async function suspendUser(db: Db, admin: string, id: string, reason: string | null): Promise<void> {
  await tx(db, async (c) => {
    const u = await mustExist(c, id);
    if (u.email.toLowerCase() === admin.toLowerCase()) throw new AdminError('You cannot suspend your own account', 409);
    await c.query('update users set suspended_at = coalesce(suspended_at, now()), suspended_reason = $2 where id = $1', [id, reason]);
    const ended = await c.query('delete from sessions where user_id = $1', [id]);
    await audit(c, admin, 'suspend', id, { ...(reason ? { reason } : {}), sessionsEnded: ended.rowCount ?? 0 });
  });
}

export async function unsuspendUser(db: Db, admin: string, id: string): Promise<void> {
  await tx(db, async (c) => {
    await mustExist(c, id);
    await c.query('update users set suspended_at = null, suspended_reason = null where id = $1', [id]);
    await audit(c, admin, 'unsuspend', id);
  });
}

/** From now on only new AI spend counts against this period's allowance. */
export async function resetAllowance(db: Db, admin: string, id: string, now = new Date()): Promise<void> {
  await tx(db, async (c) => {
    await mustExist(c, id);
    const before = await checkAllowance(c, id, now);
    await c.query('update users set allowance_reset_at = $2 where id = $1', [id, now]);
    await audit(c, admin, 'reset_allowance', id, { spentBeforeUsd: Number(before.spentUsd.toFixed(4)) });
  });
}

export interface SpendReport {
  totals: { todayUsd: number; last7dUsd: number; last30dUsd: number };
  top: { id: string; email: string; spentUsd: number }[];
  capHits: { kind: string; today: number; last7d: number; last30d: number }[];
  /** Last 30 days by model that answered (ai/router.ts): replies, AI cost. */
  models: { model: string; replies: number; costUsd: number }[];
  /** Last 30 days of chat requests by why they went where they went (tier, move up, Think deeper...). */
  routes: { reason: string; requests: number }[];
  /** People with "Always use the best model" on; `applies` = paid Pro now (else it is kept but ignored). */
  alwaysBest: { count: number; applying: number; people: { id: string; email: string; applies: boolean; spentUsd: number }[] };
  /** Top-ups bought in the last 30 days (refunds excluded), and the bought allowance not used yet, all time. */
  topUps: { packs: { pack: string; bought: number; revenueUsd: number }[]; refunded: number; leftUsd: number };
  /** "Take this track with you", last 30 days: paid orders that stand and what they paid with tax, per currency; refunded ones counted apart. */
  tracks: { byCurrency: { currency: string; bought: number; paid: number }[]; refunded: number };
  /**
   * This calendar month (UTC) against the Anthropic workspace's monthly limit, and where the month's pace
   * ends: spent / days so far (today counted whole) x days in the month, as deploy/watch.sh reckons it.
   */
  month: { start: string; spentUsd: number; forecastUsd: number; limitUsd: number; day: number; daysInMonth: number };
  /** The last 30 UTC days (today last), each day's AI cost by model; `models` most costly first. */
  daily: { models: string[]; days: { day: string; costUsd: Record<string, number> }[] };
  /**
   * This month's AI cost by who it was for: Free's free replies, people on a trial (spend before their
   * trial ended), and Pro (paid and comped, top-ups included).
   */
  byPlan: { plan: 'free_taste' | 'trial' | 'pro' | 'studio'; costUsd: number; replies: number; people: number }[];
  /**
   * Income is not measured: the server keeps no payment amounts (Polar has them; webhook_events stores only
   * the event's id and type, subscriptions only the current state, and a yearly plan pays once). What it does
   * know: paid Pro subscriptions now, and top-ups paid this month (their price is stored).
   */
  income: { measured: false; paidPro: number; paidStudio: number; topUpsUsd: number; /** Tracks paid for this month, per currency (with tax). */ tracks: { currency: string; bought: number; paid: number }[] };
}

/** The Anthropic workspace's monthly spend limit in dollars: Admin, Settings, else SHAWARMA_ANTHROPIC_LIMIT_USD, default 200. `raw`: a value to read instead (tests). */
export function anthropicLimitUsd(raw?: string): number {
  if (raw === undefined) return setting('anthropicLimitUsd');
  const n = Number(raw.trim());
  return raw.trim() && Number.isFinite(n) && n > 0 ? n : 200;
}

/**
 * AI cost today (UTC), over 7 and 30 days, the top 10 spenders of the last 30 days, cap hits, and the AI
 * routing: replies and cost per model, why requests went where, and who has "Always use the best model" on.
 */
export async function spendReport(db: Queryable, now = new Date(), limitUsd = anthropicLimitUsd()): Promise<SpendReport> {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const d7 = new Date(now.getTime() - 7 * 864e5);
  const d30 = new Date(now.getTime() - 30 * 864e5);
  const [t, top, caps, models, routes, best, tops] = await Promise.all([
    db.query<{ today: number; d7: number; d30: number }>(
      `select coalesce(sum(cost_usd) filter (where created_at >= $1), 0)::float8 as today,
              coalesce(sum(cost_usd) filter (where created_at >= $2), 0)::float8 as d7,
              coalesce(sum(cost_usd), 0)::float8 as d30
       from usage_events where created_at >= $3 and created_at <= $4`, [day, d7, d30, now]),
    db.query<{ id: string; email: string; spent: number }>(
      `select u.id, u.email::text as email, sum(e.cost_usd)::float8 as spent from usage_events e join users u on u.id = e.user_id
       where e.created_at >= $1 and e.created_at <= $2 group by u.id, u.email order by spent desc limit 10`, [d30, now]),
    db.query<{ kind: string; today: number; d7: number; d30: number }>(
      `select kind, count(*) filter (where created_at >= $1)::int as today, count(*) filter (where created_at >= $2)::int as d7, count(*)::int as d30
       from cap_hits where created_at >= $3 and created_at <= $4 group by kind order by kind`, [day, d7, d30, now]),
    db.query<{ model: string; replies: number; cost: number }>(
      `select model, count(*)::int as replies, sum(cost_usd)::float8 as cost from usage_events
       where created_at >= $1 and created_at <= $2 group by model order by cost desc`, [d30, now]),
    db.query<{ reason: string; requests: number }>(
      `select reason, count(*)::int as requests from route_events where created_at >= $1 and created_at <= $2
       group by reason order by requests desc`, [d30, now]),
    db.query<{ id: string; email: string; spent: number }>(
      `select u.id, u.email::text as email,
              coalesce((select sum(cost_usd) from usage_events e where e.user_id = u.id and e.created_at >= $1), 0)::float8 as spent
       from users u where u.always_best_model order by u.email`, [d30]),
    db.query<{ pack: string | null; bought: number; revenue: number; refunded: number; left: number }>(
      `select pack, count(*) filter (where not refunded and created_at >= $1)::int as bought,
              coalesce(sum(price_usd) filter (where not refunded and created_at >= $1), 0)::float8 as revenue,
              count(*) filter (where refunded and created_at >= $1)::int as refunded,
              coalesce(sum(credit_usd - used_usd) filter (where not refunded), 0)::float8 as left
       from topups group by rollup (pack) order by pack`, [d30]),
  ]);
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const dayOne = new Date(day.getTime() - 29 * 864e5);
  const [month, daily, plans, paid, topMonth] = await Promise.all([
    db.query<{ spent: number }>('select coalesce(sum(cost_usd), 0)::float8 as spent from usage_events where created_at >= $1 and created_at <= $2', [monthStart, now]),
    db.query<{ day: string; model: string; cost: number }>(
      `select to_char(created_at at time zone 'utc', 'YYYY-MM-DD') as day, model, sum(cost_usd)::float8 as cost from usage_events
       where created_at >= $1 and created_at <= $2 group by 1, 2`, [dayOne, now]),
    // trial: spent after that person's trial started and before it ended (subscriptions.trial_end stays after it converts)
    db.query<{ plan: 'free_taste' | 'trial' | 'pro' | 'studio'; cost: number; replies: number; people: number }>(
      `select case when e.free_taste then 'free_taste'
                when s.trial_end is not null and e.created_at < s.trial_end
                  and exists (select 1 from funnel_events f where f.user_id = e.user_id and f.kind = 'trial_started' and f.created_at <= e.created_at) then 'trial'
                when s.plan = 'studio' then 'studio'
                else 'pro' end as plan,
         sum(e.cost_usd)::float8 as cost, count(*)::int as replies, count(distinct e.user_id)::int as people
       from usage_events e left join subscriptions s on s.user_id = e.user_id
       where e.created_at >= $1 and e.created_at <= $2 group by 1`, [monthStart, now]),
    db.query<{ plan: string; n: number }>(
      `select plan, count(*)::int as n from subscriptions where plan in ('pro', 'studio') and status = 'active'
         and not (cancel_at_period_end and current_period_end is not null and current_period_end <= $1) group by plan`, [now]),
    db.query<{ usd: number }>('select coalesce(sum(price_usd), 0)::float8 as usd from topups where not refunded and created_at >= $1 and created_at <= $2', [monthStart, now]),
  ]);
  // "Take this track with you": paid orders that stand, per currency, at the price before tax (as top-ups are; an
  // order that named no price before tax counts its total). Never an `extra` order (a duplicate waiting to be refunded).
  const tracksPaid = async (since: Date) => (await db.query<{ currency: string; bought: number; paid: number }>(
    `select upper(currency) as currency, count(*)::int as bought, (coalesce(sum(coalesce(subtotal, amount)), 0) / 100.0)::float8 as paid from track_purchases
      where refunded_at is null and not extra and created_at >= $1 and created_at <= $2 group by 1 order by 1`, [since, now])).rows;
  const trackRefunds = await db.query<{ n: number }>('select count(*)::int as n from track_purchases where refunded_at is not null and not extra and refunded_at >= $1 and refunded_at <= $2', [d30, now]);
  const dayOfMonth = now.getUTCDate();
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const spentMonth = month.rows[0].spent;
  const totalsByModel = new Map<string, number>();
  for (const r of daily.rows) totalsByModel.set(r.model, (totalsByModel.get(r.model) ?? 0) + r.cost);
  const dayRows = Array.from({ length: 30 }, (_, i) => new Date(dayOne.getTime() + i * 864e5).toISOString().slice(0, 10))
    .map((d) => ({ day: d, costUsd: Object.fromEntries(daily.rows.filter((r) => r.day === d).map((r) => [r.model, r.cost])) }));
  const people = await Promise.all(best.rows.map(async (r) => ({
    id: r.id, email: r.email, spentUsd: r.spent, applies: await alwaysBestAvailable(db, r.id, now),
  })));
  return {
    totals: { todayUsd: t.rows[0].today, last7dUsd: t.rows[0].d7, last30dUsd: t.rows[0].d30 },
    top: top.rows.map((r) => ({ id: r.id, email: r.email, spentUsd: r.spent })),
    capHits: caps.rows.map((r) => ({ kind: r.kind, today: r.today, last7d: r.d7, last30d: r.d30 })),
    models: models.rows.map((r) => ({ model: r.model, replies: r.replies, costUsd: r.cost })),
    routes: routes.rows.map((r) => ({ reason: r.reason, requests: r.requests })),
    alwaysBest: { count: people.length, applying: people.filter((p) => p.applies).length, people },
    topUps: {
      packs: tops.rows.filter((r) => r.pack !== null).map((r) => ({ pack: r.pack!, bought: r.bought, revenueUsd: r.revenue })),
      refunded: tops.rows.find((r) => r.pack === null)?.refunded ?? 0,
      leftUsd: tops.rows.find((r) => r.pack === null)?.left ?? 0,
    },
    month: { start: monthStart.toISOString(), spentUsd: spentMonth, forecastUsd: (spentMonth / dayOfMonth) * daysInMonth, limitUsd, day: dayOfMonth, daysInMonth },
    daily: { models: [...totalsByModel].sort((a, b) => b[1] - a[1]).map(([m]) => m), days: dayRows },
    byPlan: (['free_taste', 'trial', 'pro', 'studio'] as const).map((p) => {
      const r = plans.rows.find((x) => x.plan === p);
      return { plan: p, costUsd: r?.cost ?? 0, replies: r?.replies ?? 0, people: r?.people ?? 0 };
    }),
    tracks: { byCurrency: await tracksPaid(d30), refunded: trackRefunds.rows[0].n },
    income: { measured: false, paidPro: paid.rows.find((r) => r.plan === 'pro')?.n ?? 0, paidStudio: paid.rows.find((r) => r.plan === 'studio')?.n ?? 0, topUpsUsd: topMonth.rows[0].usd, tracks: await tracksPaid(monthStart) },
  };
}
