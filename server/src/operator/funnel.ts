// The sign-up funnel (table funnel_events): each step is recorded once per person (billing steps once per
// subscription), from the code paths where it happens: the sign-in callback, project creation, chat refusals, and
// the plan sync behind Polar's webhooks. Also the cap hits the admin view counts. The house's own accounts
// (houseEmails: the admins and SHAWARMA_HOUSE_EMAILS, for test accounts) are left out of the report: their sign-ups
// and trials are not the product's.
import type { Queryable } from '../db';
import { adminSet, setting } from '../appSettings/store';

/**
 * The house's own accounts, lower case: the admins and Settings' "Our own accounts" (else SHAWARMA_ADMIN_EMAILS and
 * SHAWARMA_HOUSE_EMAILS; test accounts and the like). Left out of the funnel and the money numbers.
 */
export function houseEmails(env: NodeJS.ProcessEnv = process.env): Set<string> {
  return new Set([...adminSet(env), ...setting('houseEmails', env)]);
}

/** funnel_events without the house's rows, as a subquery; `p` is the parameter holding the house's emails. */
const steps = (p: string) =>
  `(select f0.* from funnel_events f0 where not exists (select 1 from users hu where hu.id = f0.user_id and lower(hu.email) = any(${p}::text[])))`;

export const FUNNEL_STEPS = ['signup', 'first_project', 'first_chat_refused_free', 'trial_started', 'trial_converted', 'canceled', 'churned'] as const;
export type FunnelStep = typeof FUNNEL_STEPS[number];
export type CapHitKind = 'allowance' | 'global_cap' | 'trial_cap' | 'taste_cap';

/** Records a step; returns whether it is new (false when this person already has it with this `ref`). */
export async function recordFunnel(db: Queryable, userId: string, kind: FunnelStep, ref = '', meta: Record<string, unknown> = {}, at?: Date): Promise<boolean> {
  const r = await db.query(
    `insert into funnel_events (user_id, kind, ref, meta, created_at) values ($1, $2, $3, $4, coalesce($5, now()))
     on conflict (user_id, kind, ref) do nothing`,
    [userId, kind, ref, JSON.stringify(meta), at ?? null],
  );
  return (r.rowCount ?? 0) > 0;
}

export async function recordCapHit(db: Queryable, userId: string | null, kind: CapHitKind): Promise<void> {
  await db.query('insert into cap_hits (user_id, kind) values ($1, $2)', [userId, kind]);
}

export interface FunnelReport {
  days: number;
  since: string;
  /** People who reached each step in the window (distinct). */
  counts: Record<FunnelStep, number>;
  /**
   * Step-to-step conversion, each as a share (0..1) or null when the base is 0: of the people who reached
   * `from` in the window, how many reached `to` after it (by now). One cohort per rate, so it is never
   * over 100% (counting `to` on its own also counted people whose `from` was before the window).
   */
  rates: { label: string; from: FunnelStep; to: FunnelStep; rate: number | null }[];
  /**
   * The funnel bars: of the people who signed up in the window, how many have reached each step by now
   * (one cohort, so the bars compare like with like). A step can be reached without the one above it (a
   * trial without being refused on Free), so a step can hold more people than the one above.
   */
  steps: { step: FunnelStep; people: number }[];
  /** The same cohort by where they came from (users.signup_source; "direct" for none), most sign-ups first. */
  bySource: { source: string; signups: number; trials: number; paid: number; rate: number | null }[];
  /** Per UTC day of the window, people reaching each of the three main steps that day. */
  daily: { day: string; signup: number; trial_started: number; trial_converted: number }[];
}

/** The funnel bars' steps, in order. */
export const BAR_STEPS: FunnelStep[] = ['signup', 'first_project', 'first_chat_refused_free', 'trial_started', 'trial_converted'];

const RATES: [FunnelStep, FunnelStep, string][] = [
  ['signup', 'first_project', 'sign-up to first project'],
  ['signup', 'trial_started', 'sign-up to trial'],
  ['first_chat_refused_free', 'trial_started', 'refused on Free to trial'],
  ['trial_started', 'trial_converted', 'trial to paid'],
  ['trial_started', 'canceled', 'trial or paid to canceled'],
  ['trial_converted', 'churned', 'paid to churned'],
];

/**
 * Counts per step over the last `days` days up to `now`, and the step-to-step rates. Without `now` the window
 * ends at the database's now(), the clock recordFunnel stamps steps with: a JS Date from this process can be a
 * little behind it (another clock, and milliseconds against Postgres's microseconds), which would leave out a
 * step recorded a moment ago.
 */
export async function funnelReport(db: Queryable, days: number, now?: Date, house: ReadonlySet<string> = houseEmails()): Promise<FunnelReport> {
  const h = [...house];
  const r = await db.query<{ kind: FunnelStep | null; n: number; since: Date }>(
    `with w as (select coalesce($1::timestamptz, now()) as until)
     select f.kind, count(distinct f.user_id)::int as n, w.until - make_interval(hours => 24 * $2) as since
     from w left join ${steps('$3')} f on f.created_at >= w.until - make_interval(hours => 24 * $2) and f.created_at <= w.until
     group by f.kind, w.until`,
    [now ?? null, days, h],
  );
  const since = r.rows[0].since;
  const counts = Object.fromEntries(FUNNEL_STEPS.map((k) => [k, 0])) as Record<FunnelStep, number>;
  for (const row of r.rows) if (row.kind) counts[row.kind] = row.n;
  const reached = await db.query<{ i: number; n: number }>(
    `with w as (select coalesce($1::timestamptz, now()) as until), pairs as (select * from unnest($3::text[], $4::text[]) with ordinality as p(a, b, i))
     select p.i::int as i, count(distinct f.user_id)::int as n
     from pairs p cross join w
     join ${steps('$5')} f on f.kind = p.a and f.created_at >= w.until - make_interval(hours => 24 * $2) and f.created_at <= w.until
     where exists (select 1 from funnel_events t where t.user_id = f.user_id and t.kind = p.b and t.created_at >= f.created_at and t.created_at <= w.until)
     group by p.i`,
    [now ?? null, days, RATES.map(([a]) => a), RATES.map(([, b]) => b), h],
  );
  const onward = new Map(reached.rows.map((x) => [x.i, x.n]));
  const [cohort, sources, daily] = await Promise.all([
    db.query<{ kind: FunnelStep; n: number }>(
      `with w as (select coalesce($1::timestamptz, now()) as until),
       c as (select distinct f.user_id from ${steps('$3')} f, w where f.kind = 'signup' and f.created_at >= w.until - make_interval(hours => 24 * $2) and f.created_at <= w.until)
       select f.kind, count(distinct f.user_id)::int as n from funnel_events f join c on c.user_id = f.user_id, w
       where f.created_at <= w.until group by f.kind`,
      [now ?? null, days, h]),
    db.query<{ source: string; signups: number; trials: number; paid: number }>(
      `with w as (select coalesce($1::timestamptz, now()) as until),
       c as (select distinct f.user_id from ${steps('$3')} f, w where f.kind = 'signup' and f.created_at >= w.until - make_interval(hours => 24 * $2) and f.created_at <= w.until)
       select coalesce(nullif(u.signup_source, ''), 'direct') as source, count(*)::int as signups,
         count(*) filter (where exists (select 1 from funnel_events t, w where t.user_id = c.user_id and t.kind = 'trial_started' and t.created_at <= w.until))::int as trials,
         count(*) filter (where exists (select 1 from funnel_events t, w where t.user_id = c.user_id and t.kind = 'trial_converted' and t.created_at <= w.until))::int as paid
       from c join users u on u.id = c.user_id group by 1 order by signups desc, source`,
      [now ?? null, days, h]),
    db.query<{ day: string; signup: number; trial_started: number; trial_converted: number }>(
      `with w as (select coalesce($1::timestamptz, now()) as until),
       d as (select generate_series(date_trunc('day', (w.until - make_interval(hours => 24 * $2)) at time zone 'utc'), date_trunc('day', w.until at time zone 'utc'), interval '1 day') as day from w)
       select to_char(d.day, 'YYYY-MM-DD') as day,
         count(distinct f.user_id) filter (where f.kind = 'signup')::int as signup,
         count(distinct f.user_id) filter (where f.kind = 'trial_started')::int as trial_started,
         count(distinct f.user_id) filter (where f.kind = 'trial_converted')::int as trial_converted
       from d cross join w left join ${steps('$3')} f on (f.created_at at time zone 'utc') >= d.day and (f.created_at at time zone 'utc') < d.day + interval '1 day'
         and f.created_at >= w.until - make_interval(hours => 24 * $2) and f.created_at <= w.until
       group by d.day order by d.day`,
      [now ?? null, days, h]),
  ]);
  const reachedBy = new Map(cohort.rows.map((x) => [x.kind, x.n]));
  return {
    days,
    since: since.toISOString(),
    counts,
    rates: RATES.map(([from, to, label], i) => ({ label, from, to, rate: counts[from] ? (onward.get(i + 1) ?? 0) / counts[from] : null })),
    steps: BAR_STEPS.map((step) => ({ step, people: reachedBy.get(step) ?? 0 })),
    bySource: sources.rows.map((r) => ({ ...r, rate: r.signups ? r.paid / r.signups : null })),
    daily: daily.rows,
  };
}

const pct = (r: number | null) => (r === null ? '-' : `${(r * 100).toFixed(1)}%`);

/** The report as the CLI prints it. */
export function formatFunnel(f: FunnelReport): string[] {
  const w = Math.max(...FUNNEL_STEPS.map((s) => s.length));
  return [
    `Funnel, last ${f.days} day(s) (since ${f.since.slice(0, 10)}), people per step:`,
    ...FUNNEL_STEPS.map((s) => `  ${s.padEnd(w)}  ${String(f.counts[s]).padStart(6)}`),
    'Conversion:',
    ...f.rates.map((r) => `  ${r.label.padEnd(28)}  ${pct(r.rate).padStart(6)}`),
  ];
}
