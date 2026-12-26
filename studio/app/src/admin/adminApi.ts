// The admin API (server/src/operator/routes.ts). The server decides who is an admin on every request;
// this page only shows what it is given.
import type { ArabicCard } from '@shawarma/shared';
import { failure, OfflineError } from '../api';
import { rememberHouse } from '../seo/analytics';

export interface AdminUser {
  id: string; email: string; name: string | null; createdAt: string; lastActiveAt: string | null;
  plan: 'free' | 'pro' | 'studio'; status: string; trialEnd: string | null; periodEnd: string | null; cancelAtPeriodEnd: boolean;
  compUntil: string | null; suspendedAt: string | null; suspendedReason: string | null;
  spentPeriodUsd: number; allowanceUsd: number; spentAllTimeUsd: number; storageBytes: number; logHash: string;
  /** The /go/<source> link they signed up through, if any. */
  signupSource?: string | null;
  /** The plan chip they fall under (server/src/operator/admin.ts planKind). */
  planKind?: PlanKind;
  /** Share of the period's allowance used, 0..100 (Free: of its free replies). */
  usedPercent?: number;
}
export type PlanKind = 'free' | 'trial' | 'pro' | 'studio' | 'comp' | 'past_due' | 'cancelling';
/** GET /api/admin/users: a page of people, what each filter chip would give, and how many match in all. */
export interface UserList {
  users: AdminUser[];
  counts: { plan: Record<string, number>; signed: Record<string, number>; source: Record<string, number>; activity: Record<string, number> };
  total: number; page: number; pageSize: number;
}
export interface AuditEntry { id: number; adminEmail: string; action: string; detail: Record<string, unknown>; createdAt: string }
/** One line of a person's history (newest first): a funnel step, a top-up, an admin action, a suspension. */
export interface HistoryEvent { at: string; type: 'funnel' | 'topup' | 'admin' | 'suspended'; what: string; detail: Record<string, unknown> }
/** GET /api/admin/users/<id>: the person's page in one answer (server/src/operator/admin.ts userDetail). */
export type AdminUserDetail = AdminUser & {
  audit: AuditEntry[];
  period: { start: string; end: string; trial: boolean; daily: { day: string; costUsd: number }[]; byModel: { model: string; replies: number; costUsd: number }[] };
  capHits: { kind: string; count: number; lastAt: string }[];
  alwaysBest: { on: boolean; applies: boolean };
  history: HistoryEvent[];
  projects: { id: string; name: string; updatedAt: string; bytes: number; share: 'live' | 'stopped' | 'taken_down' | null }[];
  payments: {
    subscription: { plan: string; status: string; interval: string | null; periodStart: string | null; periodEnd: string | null; trialEnd: string | null; cancelAtPeriodEnd: boolean; polarCustomer: boolean } | null;
    topUps: { id: number; pack: string; priceUsd: number; creditUsd: number; usedUsd: number; refunded: boolean; createdAt: string }[];
    /** Tracks paid for once ("Take this track with you"); absent from an older server. */
    tracks?: { track: string; slug: string | null; currency: string; amount: number; paidAt: string; refunded: boolean; orderId: string }[];
  };
  shares: AdminShare[];
};
export interface SpendReport {
  totals: { todayUsd: number; last7dUsd: number; last30dUsd: number };
  top: { id: string; email: string; spentUsd: number }[];
  capHits: { kind: string; today: number; last7d: number; last30d: number }[];
  models: { model: string; replies: number; costUsd: number }[];
  routes: { reason: string; requests: number }[];
  alwaysBest: { count: number; applying: number; people: { id: string; email: string; applies: boolean; spentUsd: number }[] };
  topUps?: { packs: { pack: string; bought: number; revenueUsd: number }[]; refunded: number; leftUsd: number };
  /** "Take this track with you", last 30 days: paid orders that stand and what they paid with tax, per currency. */
  tracks?: { byCurrency: { currency: string; bought: number; paid: number }[]; refunded: number };
  /** This UTC month against the Anthropic limit (SHAWARMA_ANTHROPIC_LIMIT_USD) and the month's pace. */
  month?: { start: string; spentUsd: number; forecastUsd: number; limitUsd: number; day: number; daysInMonth: number };
  daily?: { models: string[]; days: { day: string; costUsd: Record<string, number> }[] };
  byPlan?: { plan: 'free_taste' | 'trial' | 'pro' | 'studio'; costUsd: number; replies: number; people: number }[];
  /** Income is not measured (no payment amounts on the server): what is known instead. */
  income?: { measured: false; paidPro: number; paidStudio?: number; topUpsUsd: number; tracks?: { currency: string; bought: number; paid: number }[] };
}
export interface FunnelReport {
  days: number; since: string; counts: Record<string, number>;
  rates: { label: string; from: string; to: string; rate: number | null }[];
  /** The window's sign-ups and how many reached each step by now (server/src/operator/funnel.ts). */
  steps: { step: string; people: number }[];
  bySource: { source: string; signups: number; trials: number; paid: number; rate: number | null }[];
  daily: { day: string; signup: number; trial_started: number; trial_converted: number }[];
}

let houseMarked = false;
async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try { res = await fetch(url, init); } catch { throw new OfflineError(); }
  if (!res.ok) throw await failure(res);
  // the server let this browser in: it is the house's own, so its visits are marked in Umami
  if (!houseMarked && typeof window !== 'undefined') { houseMarked = true; rememberHouse(window); }
  return res.json() as Promise<T>;
}
const post = <T,>(url: string, body: unknown = {}) =>
  call<T>(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const user = (id: string) => `/api/admin/users/${encodeURIComponent(id)}`;

/** Who AI money was for (server: billing/budgets.ts), in the order the Money tab draws them. */
/** `machine`: spent by the product itself, for nobody's request (the come-back mail's new version of a track, the daily track). */
export const AUDIENCES = ['paid', 'comp', 'trial', 'free', 'visitor', 'machine'] as const;
export type Audience = typeof AUDIENCES[number];
export const AUDIENCE_NAMES: Record<Audience, string> = {
  paid: 'Paying Pro', comp: 'Comped Pro', trial: 'On the trial', free: 'Free sign-ups', visitor: 'Visitors, no account', machine: 'Automations (mail versions, daily track, library, loops)',
};
export type Pool = 'visitor' | 'free' | 'trial' | 'global';
export interface PoolToday { pool: Pool; dailyUsd: number; boostUsd: number; budgetUsd: number; spentUsd: number }
export interface Boost { id: number; pool: Pool; extraUsd: number; startsOn: string; endsOn: string; note: string | null; createdBy: string; createdAt: string }
export interface MoneyReport {
  today: {
    day: string; pools: PoolToday[]; byAudience: Record<Audience, number>;
    /** One per model call (each round of a turn, the router), not one per reply. */
    modelCalls: Record<Audience, number>;
    chatTurns: number; visitorTracks: number;
    /** What the house's own accounts spent today, left out of byAudience. */
    houseUsd: number;
  };
  boosts: Boost[];
  daily: { day: string; byAudience: Record<Audience, number> }[];
  month: { spentUsd: number; byAudience: Record<Audience, number>; limitUsd: number; forecastUsd: number; worstCaseUsd: number; day: number; daysInMonth: number };
  /** The `machine` kind by machine. */
  machines?: { today: MachineSpend; month: MachineSpend };
}
/** library and loop: absent from a server before the library pages. */
export interface MachineSpend { comeback: number; daily: number; library?: number; loop?: number }
export const getMoney = () => call<MoneyReport>('/api/admin/money');
export const setBudget = (pool: Pool, dailyUsd: number) =>
  call<MoneyReport>(`/api/admin/budgets/${pool}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ dailyUsd }) });
export const addBoost = (pool: Pool, extraUsd: number, days: number, note: string) => post<MoneyReport>('/api/admin/budgets/boosts', { pool, extraUsd, days, note });
export const cancelBoost = (id: number) => post<MoneyReport>(`/api/admin/budgets/boosts/${id}/cancel`);

/** `search`: the Users tab's query as it is in the address (adminRoute.ts filtersToSearch), passed on as is. */
export const listUsers = (search: string) => call<UserList>(`/api/admin/users${search}`);
export const getUser = (id: string) => call<AdminUserDetail>(user(id));
/** `until`: YYYY-MM-DD (Pro to the end of that day, UTC), or null to end the comp. */
/** `notify` emails them that Pro is on (default on); `note` is added to that email in your own words. */
export const compPro = (id: string, until: string | null, opts: { notify?: boolean; note?: string } = {}) =>
  post<AdminUserDetail>(`${user(id)}/comp`, { until, ...(until && opts.notify === false ? { notify: false } : {}), ...(until && opts.note?.trim() ? { note: opts.note.trim() } : {}) });
export const suspend = (id: string, reason: string) => post<AdminUserDetail>(`${user(id)}/suspend`, reason ? { reason } : {});
export const unsuspend = (id: string) => post<AdminUserDetail>(`${user(id)}/unsuspend`);
export const resetAllowance = (id: string) => post<AdminUserDetail>(`${user(id)}/reset-allowance`);
export const getSpend = () => call<SpendReport>('/api/admin/spend');
export const getFunnel = (days: number) => call<FunnelReport>(`/api/admin/funnel?days=${days}`);
/**
 * The Tests tab: named tests, free Pro by hand with an end date and an ask on the end day
 * (server/src/operator/namedTests.ts has the rules behind every number).
 */
export interface TestMember {
  userId: string; email: string; joinedAt: string;
  /** Worked in days 0 to 6 after joining; in days 7 to 13 (the goal); and whether days 7 to 13 are over. */
  week1: boolean; week2: boolean; week2Done: boolean;
  sawAsk: boolean; keepPro: boolean; paid: boolean;
  /** `tapped`: chose "Go back to Free"; `ended`: the test is over and the person does not pay. */
  backToFree: 'tapped' | 'ended' | null;
}
export interface TestTotals {
  members: number; week1: number; week2: number; week2Done: number; sawAsk: number; keepPro: number; paid: number; backToFree: number;
  /** How many members each pass line needs: 4 of 10 back in week 2, 2 of 10 pay (rounded up). */
  week2Need: number; paidNeed: number; removed: number;
}
/** The plan an offer gives its members. */
export type TestPlan = 'pro' | 'studio';
export interface TestSummary {
  /** Absent from a server before: Pro. */
  plan?: TestPlan;
  id: string; name: string; days: number; startsAt: string; endsAt: string; ended: boolean; invites: string[]; totals: TestTotals;
  /**
   * The test's own daily AI pool: what its members spent today (UTC) and the day's amount. `backstop`: the day's budget
   * for everyone not paying (Money tab), which stays over the test, and what counts against it for a member.
   * Absent from a server before it.
   */
  ai?: { todayUsd: number; capUsd: number; backstop?: { budgetUsd: number; spentUsd: number } };
}
export interface TestReport extends TestSummary { members: TestMember[] }
export type TestAddResult = 'added' | 'invited' | 'already' | 'paying' | 'has_grant' | 'other_test' | 'no_account' | 'invalid' | 'full';
/** `budget`: a test's own daily AI pool, and today's budget for everyone not paying (absent from a server before it). */
export const getTests = () => call<{ tests: TestSummary[]; budget?: { capUsd: number; budgetUsd: number } }>('/api/admin/tests');
export const getTest = (id: string) => call<TestReport>(`/api/admin/tests/${encodeURIComponent(id)}`);
/** `endsAt`: the end of the owner's own day, `days` days on (an ISO time). The end cannot be changed afterwards. */
export const createTest = (name: string, days: number, endsAt: string, plan: TestPlan = 'pro') => post<TestReport>('/api/admin/tests', { name, days, endsAt, plan });
/** `people`: addresses or account ids. Answers what became of each. */
export const addToTest = (id: string, people: string[]) => post<{ results: { who: string; result: TestAddResult }[]; test: TestReport }>(`/api/admin/tests/${encodeURIComponent(id)}/members`, { people });
export const removeFromTest = (id: string, userId: string) => post<TestReport>(`/api/admin/tests/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}/remove`);
export const removeTestInvite = (id: string, email: string) => post<TestReport>(`/api/admin/tests/${encodeURIComponent(id)}/invites/remove`, { email });

/** The Week 2 tab (server/src/operator/week2.ts has the rules behind every number). */
export interface Week2Row {
  key: string; baseline: boolean; from: string | null; to: string;
  signups: number; firstRequest: number; firstSound: number | null; firstKept: number;
  cameBack: { people: number; open: number };
  week2: { worked: number; full: number; workedSoFar: number; started: number; opensAt: string | null; closesAt: string | null };
  turnEnds: { turns: number; cut: number; limit: number | null; left: number };
  voiceAsks: number;
}
export type VoiceAskKind = 'sung_words' | 'rap' | 'humming' | 'singing' | 'voice';
export type VoiceAskOutcome = 'change' | 'words' | 'cut' | 'none';
export interface Week2Report {
  now: string; anchor: string; loggingSince: string;
  cards: { baseline: { worked: number; full: number }; newestFull: { key: string; worked: number; full: number } | null; signups4w: number; voiceAsks4w: number };
  rows: Week2Row[];
  asks: { at: string; userId: string; week: string; kind: VoiceAskKind; outcome: VoiceAskOutcome | null; usedInstead: string }[];
  limitCard: { shown: number; upgradeTapped: number };
  /** People who shared a track, and people who kept a change; absent from a server before it. */
  shared?: { people: number; kept: number };
  /** First sound fast: the times of replies that ended with a kept change (server/src/operator/soundTimes.ts); a server from before it sends none. */
  speed?: SoundTimesReport;
}
export interface SoundTimesGroup { replies: number; heard: number; firstSoundMedianMs: number | null; finishedMedianMs: number | null; under10s: number }
export interface SoundTimesReport { days: number; newTracks: SoundTimesGroup; changes: SoundTimesGroup }
export const getWeek2 = () => call<Week2Report>('/api/admin/week2');
/** The Week 2 tab's Mail block: the come-back mails (server/src/email/comeback.ts has the rules). */
export interface ComebackMailReport {
  /** The machine's switch (SHAWARMA_COMEBACK_MAIL), and whether the server can send email at all. */
  on: boolean; mailOn: boolean;
  /** The switch is on but the machine is held off: the server has no RESEND_WEBHOOK_SECRET (bounces and complaints would not be known). */
  blocked?: 'no_webhook_secret';
  /** Accounts made before this get no mail. */
  since: string;
  versionDailyCapUsd: number; versionSpentTodayUsd: number;
  kinds: {
    kind: 'day1' | 'day3' | 'day7'; sent: number; withVersion: number; opened: number; unsubscribed: number; bounced: number; complained: number;
    failed: number; workedAfter: number; paused: 'unsubscribes' | 'complaints' | null;
  }[];
  /**
   * The weekly mail (server/src/email/weekly.ts), all weeks together; `on`: both switches are on and the machine is
   * not held off; `ownSwitch`: its own switch (SHAWARMA_WEEKLY_MAIL). `madeThisWeek`:
   * people who made the track of this week's idea. Absent from a server before it.
   */
  weekly?: {
    kind: 'weekly'; on: boolean; ownSwitch?: boolean; sent: number; opened: number; unsubscribed: number; bounced: number; complained: number; failed: number; workedAfter: number;
    paused: 'unsubscribes' | 'complaints' | null; week: string; idea: WeekIdeaWords; madeThisWeek: number;
  };
}
export const getComebackMail = () => call<ComebackMailReport>('/api/admin/comeback-mail');
/** The Week 2 tab's Push block (server/src/push/service.ts report): devices, sent / delivered / opened per kind, turned off. */
export interface PushReport {
  on: boolean;
  why: 'no-keys' | 'worker-off' | 'switch-off' | null;
  devices: number;
  people: number;
  kinds: { kind: 'friend' | 'free'; sent: number; delivered: number; opened: number }[];
  turnedOff: { device: number; friend: number; free: number };
  gone: number;
}
export const getPushReport = () => call<PushReport>('/api/admin/push');
/** This week's idea (server/src/week/idea.ts): the owner's words for this week and the next, or the list's. */
export interface WeekIdeaWords { en: string; ar: string }
export interface WeekIdeasReport {
  /** The longest idea, in characters. */
  max: number;
  madeThisWeek: number;
  /** This week, then the next. `owner`: what the owner wrote (null: nothing); `list`: the repo's idea for the week; `shown`: what people see. */
  weeks: { week: string; from: string; owner: WeekIdeaWords | null; list: WeekIdeaWords; shown: WeekIdeaWords }[];
}
export const getWeekIdeas = () => call<WeekIdeasReport>('/api/admin/week-ideas');
/** Sets the idea of this week or the next; both empty takes the owner's idea away (the list's shows again). */
export const setWeekIdea = (week: string, idea: WeekIdeaWords) =>
  call<{ ok: boolean }>(`/api/admin/week-ideas/${encodeURIComponent(week)}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(idea) });
/** Shared songs (/s/<id>), reported ones first. */
export interface AdminShare {
  id: string; name: string; ownerEmail: string; maker: string | null; plays: number; remixes: number; reports: number;
  createdAt: string; live: boolean; takenDown: boolean; lastReport: string | null;
  /** A friend's version of it that was reported and is still up: it can be taken down alone. */
  reportedVersion?: string | null;
}
export const getShares = () => call<{ shares: AdminShare[] }>('/api/admin/shares').then((r) => r.shares);
export const takeDownShare = (id: string, down: boolean) => post<{ shares: AdminShare[] }>(`/api/admin/shares/${encodeURIComponent(id)}/take-down`, { down }).then((r) => r.shares);

/** A game table board someone gave to another game master by a link (server/src/table/boards.ts). */
export interface AdminBoard { id: string; name: string; words: string[]; ownerEmail: string | null; copies: number; reports: number; lastReport: string | null; createdAt: string; takenDown: boolean }
export const getBoards = () => call<{ boards: AdminBoard[] }>('/api/admin/table-boards').then((r) => r.boards);
export const takeDownBoard = (id: string, down: boolean) => post<{ boards: AdminBoard[] }>(`/api/admin/table-boards/${encodeURIComponent(id)}/take-down`, { down }).then((r) => r.boards);

/** Takes one friend's version of a shared track down; the maker's track stays. */
export const takeDownVersion = (versionId: string) => post<{ shares: AdminShare[] }>(`/api/admin/share-versions/${encodeURIComponent(versionId)}/take-down`, { down: true }).then((r) => r.shares);

export const usd = (n: number) => `$${n.toFixed(2)}`;
/** An amount in its own currency: "$5.00", "SAR 19.00". */
export const money = (currency: string, n: number) => (currency === 'USD' ? usd(n) : `${currency} ${n.toFixed(2)}`);
export const bytes = (n: number) => (n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : n < 1024 ** 3 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`);
export const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-CA', { timeZone: 'UTC' }) : '-');
/** Date and time in the admin's own time zone, e.g. */
export const dateTime = (iso: string | null) => {
  if (!iso) return '-';
  const d = new Date(iso), p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
export const pct = (r: number | null) => (r === null ? '-' : `${(r * 100).toFixed(1)}%`);
const KIND_LABELS: Record<PlanKind, string> = {
  free: 'Free', trial: 'Pro (trial)', pro: 'Pro', studio: 'Studio', comp: 'Pro (comp)', past_due: 'Pro (past due)', cancelling: 'Pro (cancelling)',
};
/** "Pro (trial)", "Pro (comp)", "Free", with Polar's status when it says more. */
export function planLabel(u: AdminUser, now = new Date()): string {
  // past due and cancelling name the plan they are on
  if (u.plan === 'studio' && (u.planKind === 'past_due' || u.planKind === 'cancelling')) return KIND_LABELS[u.planKind].replace('Pro', 'Studio');
  if (u.planKind) return KIND_LABELS[u.planKind];
  if (u.plan === 'free') return 'Free';
  if (u.plan === 'studio') return u.status === 'past_due' ? 'Studio (past due)' : 'Studio';
  if (u.compUntil && new Date(u.compUntil) > now && u.status !== 'active' && u.status !== 'trialing') return 'Pro (comp)';
  return u.status === 'trialing' ? 'Pro (trial)' : u.status === 'past_due' ? 'Pro (past due)' : 'Pro';
}

/** claude-opus-5-5 -> Opus 5.5; other names (the free backup's) as they are. */
export const modelName = (m: string) => {
  const x = /^claude-([a-z]+)-(\d+)(?:-(\d+))?$/.exec(m);
  return x ? `${x[1][0].toUpperCase()}${x[1].slice(1)} ${x[2]}${x[3] ? `.${x[3]}` : ''}` : m;
};

/** route_events reasons (server/src/ai/router.ts chooseModel), in words. */
export const ROUTE_NAMES: Record<string, string> = {
  'tier:small': 'Small request: Haiku',
  'tier:normal': 'New part or rework: Sonnet',
  'tier:big': 'Arrangement, rewrite or listening: Opus',
  'escalate:unhappy': 'Moved up to Opus: sounded unhappy',
  'escalate:undone': 'Moved up to Opus: last change undone',
  'escalate:repeat': 'Moved up to Opus: asked again',
  'escalate:sticky': 'Kept on Opus after a move up',
  pinned: 'Kept the chat\'s model (warm cache)',
  deep: 'Think deeper: Opus',
  always_best: 'Always use the best model: Opus',
  router_failed: 'Router failed: Opus',
};

/** The funnel_events steps (server/src/operator/funnel.ts), in words. */
export const STEP_NAMES: Record<string, string> = {
  signup: 'Signed up',
  first_project: 'Made a first project',
  first_chat_refused_free: 'Asked in the chat on Free',
  trial_started: 'Started the trial',
  trial_converted: 'Paid after the trial',
  canceled: 'Cancelled',
  churned: 'Left Pro',
};

/** cap_hits kinds, in words. */
export const capName = (kind: string) =>
  kind === 'allowance' ? 'Allowance used up' : kind === 'global_cap' ? 'Global daily cap' : kind === 'taste_cap' ? 'Free replies pool cap' : kind === 'trial_cap' ? 'Trial pool cap' : kind;

/** Admin actions (admin_audit.action), in words. */
export const ACTION_NAMES: Record<string, string> = {
  comp_pro: 'Comped Pro', uncomp_pro: 'Ended the comp', test_add: 'Added to an offer', test_remove: 'Removed from an offer', test_create: 'Made an offer',
  suspend: 'Suspended', unsuspend: 'Unsuspended', reset_allowance: 'Reset the allowance', set_setting: 'Changed a setting',
  share_take_down: 'Took down a shared track', share_restore: 'Restored a shared track',
  share_version_take_down: 'Took down a friend’s version', share_version_restore: 'Restored a friend’s version',
  set_budget: 'Changed a daily AI budget', add_boost: 'Added extra AI money', cancel_boost: 'Cancelled extra AI money',
  week_idea_set: 'Set the week’s idea', week_idea_clear: 'Cleared the week’s idea',
};

/** A history line in words: "Signed up through tiktok", "Bought a $5 top-up (refunded)", "Comped Pro, by boss@…". */
export function historyText(e: HistoryEvent): string {
  const d = e.detail;
  if (e.type === 'funnel') return `${STEP_NAMES[e.what] ?? e.what.replace(/_/g, ' ')}${e.what === 'signup' && d.source ? ` through ${String(d.source)}` : ''}`;
  if (e.type === 'topup') return `Bought a ${/^\d/.test(e.what) ? `$${e.what} top-up` : `${e.what} pass`}${d.refunded ? ' (refunded)' : ''}`;
  if (e.type === 'suspended') return `Suspended${d.reason ? `: ${String(d.reason)}` : ''}`;
  const what = ACTION_NAMES[e.what] ?? e.what.replace(/_/g, ' ');
  const more = e.what === 'comp_pro' && d.until ? ` until ${date(String(d.until))}`
    : e.what === 'suspend' && d.reason ? `: ${String(d.reason)}`
      : e.what === 'reset_allowance' && typeof d.spentBeforeUsd === 'number' ? ` (${usd(d.spentBeforeUsd)} used before)` : '';
  return `${what}${more}, by ${String(d.by ?? 'an admin')}`;
}

/** What Shawarma did by itself (server/src/operator/activity.ts). */
export type ActivityType = 'daily' | 'library' | 'pack';
export type ActivityResult = 'published' | 'passed' | 'dropped' | 'off';
export interface ActivityItem {
  id: string; at: string; type: ActivityType; title: string; where: string | null; result: ActivityResult; reason: string | null;
  url?: string;
  play?: { code: string; precheck: string }; undo?: { label: 'Take down' | 'Take off' | 'Put back'; path: string; reason: boolean };
}
export interface ActivityReport { items: ActivityItem[] }
export const getActivity = () => call<ActivityReport>('/api/admin/activity');
export const undoActivity = (path: string, reason: string | null) => post<unknown>(path, reason === null ? {} : { reason });
/** The pre-flight check of the track being played: only its own code. */
export const precheckActivity = (play: { code: string; precheck: string }) => (code: string) => (code !== play.code
  ? Promise.resolve({ hang: false, error: 'Only this track can be checked here.' })
  : post<{ ok: boolean; hang?: boolean; error?: string }>(play.precheck, { code }).then((r) => ({ hang: Boolean(r.hang), ...(r.error ? { error: r.error } : {}) })));

export interface IssuesReport {
  days: number;
  soundGaps: { sound: string; kind: 'sound' | 'effect'; asks: number; people: number; usedInstead: string[] }[];
  frustration: {
    turns: number; unhappy: number; people: number; repeats: number; undone: number; byIssue: Record<string, number>;
    songsWithSeveral: number; failedReplies: number; rejectedChanges: number; acceptedChanges: number;
  };
  reports: { at: string; page: string; text: string }[];
  pageChecks: { fingerprint: string; message: string; count: number; lastSeen: string }[];
}
export const getIssues = (days = 30) => call<IssuesReport>(`/api/admin/issues?days=${days}`);


// ---- the daily track, the library and the loop packs: their numbers (server/src/daily/routes.ts, library/routes.ts) ----
interface MachineTrack { id: string; state: 'waiting' | 'passed' | 'rejected' | 'taken_down'; plays: number; makeOwn: number }
interface MachineRun { on: boolean; perDay: number; capUsd: number; spend: { todayUsd: number; monthUsd: number } }
export interface DailyReport extends MachineRun {
  today: string; decided: (MachineTrack & { day: string | null })[];
  calendar: { day: string; track: { id: string; title: string; state: string } | null }[];
  counts: { passedNotPosted: number; posted: number };
  stopRule: { after: number; share: number; posted: number; plays: number; makeOwn: number; weekly: boolean };
}
export interface LibraryReport {
  library: MachineRun & { minTracks: number; decided: MachineTrack[] };
  loops: MachineRun & { held: 'no_render' | null; month: string; decided: MachineTrack[] };
}
export const getDailyReport = () => call<DailyReport>('/api/admin/daily');
export const getLibraryReport = () => call<LibraryReport>('/api/admin/library');

// ---- the machines room (server/src/machines/room.ts) ----
export interface MachineRow {
  id: 'M1' | 'M2' | 'M3' | 'M4' | 'M5' | 'M6' | 'M7'; sub?: 'weekly' | 'test_end'; name: string;
  state: 'on' | 'off' | 'held' | 'always' | 'not_built'; why: string; change: string | null; week: string;
  monthUsd: number | null; capUsd: number | null; capWords: string | null; stop: string; stopped: boolean; lastRun: string | null;
}
export interface MachinesReport {
  month: string; weekFrom: string; weekTo: string; capUsd: number; spentUsd: number; heldUsd: number; on: number; of: number;
  stoppedCount: number; rows: MachineRow[];
}
export const getMachines = () => call<MachinesReport>('/api/admin/machines');

// ---- the dashboard's own reads (server/src/operator/dashboard.ts) ----
export type SubState = 'paying' | 'trial' | 'past_due' | 'cancelling';
export interface SubscriptionRow {
  userId: string; email: string; plan: 'pro' | 'studio'; interval: 'month' | 'year' | null; state: SubState;
  monthlyUsd: number; price: { currency: string; amount: number } | null; nextAt: string | null;
}
export interface SubscriptionsReport { counts: Record<SubState, number>; rows: SubscriptionRow[] }
export const getSubscriptions = () => call<SubscriptionsReport>('/api/admin/subscriptions');
export interface RevenueReport {
  mrrUsd: number; paying: number; newThisMonth: { count: number; usd: number }; lostThisMonth: { count: number; usd: number };
  oneOff: { usd: number; count: number; topUps: { count: number; usd: number }; tracks: { count: number; usd: number } };
  months: { month: string; mrrUsd: number; newUsd: number; lostUsd: number }[];
}
export const getRevenue = () => call<RevenueReport>('/api/admin/revenue');
export interface PaymentRow { at: string; userId: string; email: string; kind: 'topup' | 'track'; what: string; currency: string; amount: number; usd: number; refunded: boolean }
export interface PaymentsReport { days: number; totals: { usd: number; count: number; refunded: number; topUpsUsd: number; tracksUsd: number }; rows: PaymentRow[] }
export const getPayments = () => call<PaymentsReport>('/api/admin/payments');
export interface CompRow { userId: string; email: string; until: string; by: string; since: string }
export const getComps = () => call<{ comps: CompRow[] }>('/api/admin/comps').then((r) => r.comps);
/** A comp by address: Pro to the end of `until` (YYYY-MM-DD, UTC); emails them unless `notify` is false. */
export const addComp = (email: string, until: string, notify: boolean) => post<{ comps: CompRow[] }>('/api/admin/comps', { email, until, notify }).then((r) => r.comps);
export interface AuditLogRow { id: number; at: string; by: string; action: string; target: { id: string; email: string } | null; detail: Record<string, unknown> }
export const getAuditLog = () => call<{ entries: AuditLogRow[] }>('/api/admin/audit').then((r) => r.entries);
