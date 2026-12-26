// Hosted mode's operator hooks on the app: funnel steps and cap hits recorded from the routes' answers,
// the welcome email on first sign-in, and the admin API (/api/admin/*, admins only (Settings, Team): 403
// for everyone else, 401 signed out, checked on every request). The admin API sits behind the same
// session, CSRF/Origin guard and JSON rules as the rest of /api, plus its own rate limit.
import type { Lang } from '@shawarma/shared';
import { rememberLang } from '../i18n';
import { errorReport } from './errors';
import { userIssues } from './issues';
import { addBoost, BudgetError, cancelBoost, setDailyBudget } from '../billing/budgets';
import type { SpendLimits } from '../billing/spend';
import { moneyReport } from './money';
import type { Context, Hono, MiddlewareHandler } from 'hono';
import { z } from 'zod';
import type { AppEnv, SessionUser } from '../auth/context';
import type { Limiter } from '../auth/limits';
import type { Db } from '../db';
import { queueEmail } from '../email/jobs';
import { claimWelcome } from './emailHistory';
import { log } from '../log';
import {
  ACTIVITY_KINDS, AdminError, anthropicLimitUsd, compPro, isAdmin, listUsers, PLAN_KINDS, resetAllowance, SIGNED_DAYS, spendReport, suspendUser, unsuspendUser, userDetail,
  USER_SORTS, type UserQuery,
} from './admin';
import { registerSettingsAdmin } from '../appSettings/routes';
import { activityReport } from './activity';
import { funnelReport, houseEmails, recordCapHit, recordFunnel, type CapHitKind } from './funnel';
import { fillVoiceOutcomes, scanVoiceAsks, scanVoiceAsksSoon } from './voiceAsks';
import { CLIENT_MOMENTS, recordMoment, week2Report } from './week2';
import { addToTest, createTest, inAskDays, joinInvitedTests, listTests, MAX_TEST_DAYS, MAX_TEST_PEOPLE, recordTestEvent, removeFromTest, removeInvite, TEST_EVENTS, TEST_PLANS, testReport, testsBudget } from './namedTests';
import { recordSoundTimes, soundTimesBody, soundTimesReport } from './soundTimes';
import { auditLog, listComps, paymentsReport, revenueReport, subscriptionsReport, userIdByEmail } from './dashboard';

export interface OperatorDeps {
  db: Db;
  /** Lower-cased admin emails (the Settings page's Admins and the root admin; appSettings/store.ts adminSet). */
  adminEmails: ReadonlySet<string>;
  limiter: Limiter;
  now: () => Date;
  /** The environment's daily caps, used where the admin has set no budget (billing/budgets.ts). */
  limits: SpendLimits;
  /** Every sound name the library has (the check service's list), so filled sound gaps leave the Issues tab. */
  soundNames?: () => Promise<Iterable<string> | null>;
}

/** The library's sound names as a set, or null when they can't be had (the check service is down): hide nothing. */
export async function soundLibrary(names?: () => Promise<Iterable<string> | null>): Promise<Set<string> | null> {
  if (!names) return null;
  try { const n = await names(); return n ? new Set(n) : null; } catch { return null; }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const warn = (what: string) => (e: unknown) => log.warn(what, { err: e });

/**
 * The funnel's sign-up step on someone's first sign-in, and the welcome email when the account is new
 * and its address was never welcomed (a deleted account signing up again is not welcomed twice).
 */
export function onSignIn(db: Db, now: () => Date = () => new Date()) {
  return async (user: SessionUser, meta: { source?: string | null; lang?: Lang | null } = {}) => {
    // the language they signed in from, for the emails that are not answers to a request (i18n/index.ts)
    if (meta.lang) await rememberLang(db, user.id, meta.lang);
    // an address the owner added to a named test before it had an account joins the test now (never fatal to a sign-in)
    await joinInvitedTests(db, user, now()).catch(warn('named test join'));
    if (!(await recordFunnel(db, user.id, 'signup', '', meta.source ? { source: meta.source } : {}))) return;
    // the /go/<source> link they came through (operator/sources.ts), kept on the account
    if (meta.source) await db.query('update users set signup_source = $2 where id = $1 and signup_source is null', [user.id, meta.source]);
    const r = await db.query<{ created_at: Date }>('select created_at from users where id = $1', [user.id]);
    // accounts made before sign-up was recorded (imports, earlier sign-ins) are not welcomed again
    if (r.rows[0] && now().getTime() - r.rows[0].created_at.getTime() < 24 * 60 * 60 * 1000 && await claimWelcome(db, user.email, now())) {
      await queueEmail(db, { userId: user.id, kind: 'welcome' });
    }
  };
}

/**
 * Reads `code` from a JSON error answer without consuming it. An answer whose code cannot be read is said in the log
 * (with its status), never dropped in silence: a cap hit or a funnel step lost that way once left the admin's Spend tab
 * short with nothing to show why (admin.routes.test.ts, "spend: … cap hits", under load).
 */
export async function codeOf(c: Pick<Context, 'res'>): Promise<string | undefined> {
  try {
    const code = ((await c.res.clone().json()) as { code?: unknown }).code;
    if (typeof code !== 'string') log.warn('funnel: an error answer has no code', { status: c.res.status });
    return typeof code === 'string' ? code : undefined;
  } catch (e) {
    log.warn('funnel: could not read an error answer\'s code', { status: c.res.status, err: e });
    return undefined;
  }
}

/** Funnel and cap-hit hooks; register before the routes they watch. */
export function registerFunnelHooks(app: Hono<AppEnv>, deps: OperatorDeps): void {
  const after = (method: string, path: string, fn: (c: Context<AppEnv>) => Promise<void>) =>
    app.use(path, async (c, next) => {
      await next();
      if (c.req.method === method) await fn(c).catch(warn('funnel'));
    });
  const firstProject = async (c: Context<AppEnv>) => {
    if (c.res.ok) await recordFunnel(deps.db, c.get('user').id, 'first_project');
  };
  after('POST', '/api/projects', firstProject);
  after('POST', '/api/projects/:id/duplicate', firstProject);
  // a week's track (week/routes.ts) can be an account's first
  after('POST', '/api/week/track', firstProject);
  after('POST', '/api/projects/:id/chat', async (c) => {
    // the request is in the chat by now: asks for a voice are logged from it (operator/voiceAsks.ts; no text is
    // kept). Started and not waited for: the chat never waits on the log; the admin view's own read catches up
    if (c.res.ok) { scanVoiceAsksSoon(deps.db, warn('voice asks')); return; }
    if (c.res.status !== 402 && c.res.status !== 429) return;
    const code = await codeOf(c);
    const uid = c.get('user').id;
    if (code === 'pro_required') await recordFunnel(deps.db, uid, 'first_chat_refused_free');
    else if (code === 'allowance' || code === 'global_cap' || code === 'trial_cap' || code === 'taste_cap') await recordCapHit(deps.db, uid, code as CapHitKind);
  });
  // moments only the app can see (the Week 2 table): the first sound heard, the limit card shown, the upgrade dialog opened
  app.post('/api/me/moments', async (c) => {
    let raw: unknown;
    try { raw = await c.req.json(); } catch { raw = null; }
    const r = momentBody.safeParse(raw);
    if (!r.success) return c.json({ error: 'unknown moment', code: 'invalid' }, 400);
    await recordMoment(deps.db, c.get('user').id, r.data.kind, deps.now()); // the server's clock, like the admin's counts
    return c.json({ ok: true });
  });
  // a named test's member at its ask (operator/namedTests.ts): saw it, tapped Keep Pro, tapped Go back to Free. Stored
  // once each, only in the ask's own days, only for a member; it changes no plan and no charge
  app.post('/api/me/test', async (c) => {
    let raw: unknown;
    try { raw = await c.req.json(); } catch { raw = null; }
    const r = testEventBody.safeParse(raw);
    if (!r.success) return c.json({ error: 'unknown event', code: 'invalid' }, 400);
    const user = c.get('user').id;
    const at = deps.now();
    if (!(await recordTestEvent(deps.db, user, r.data.event, at)) && !(await inAskDays(deps.db, user, at))) {
      return c.json({ error: 'There is no test to answer now.', code: 'no_test' }, 409);
    }
    return c.json({ ok: true });
  });
  // first sound fast: the two times of a reply that ended with a kept change (operator/soundTimes.ts), numbers only
  app.post('/api/me/sound-times', async (c) => {
    let raw: unknown;
    try { raw = await c.req.json(); } catch { raw = null; }
    const r = soundTimesBody.safeParse(raw);
    if (!r.success) return c.json({ error: 'unknown times', code: 'invalid' }, 400);
    await recordSoundTimes(deps.db, c.get('user').id, r.data);
    return c.json({ ok: true });
  });
}

const momentBody = z.object({ kind: z.enum(CLIENT_MOMENTS) }).strict();
const compBody = z.object({
  until: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).nullable(),
  // email them that Pro is on (default yes), with an optional note in the operator's own words
  notify: z.boolean().optional(),
  note: z.string().trim().max(500).optional(),
}).strict();
// a named test (operator/namedTests.ts): `endsAt` is the end of the owner's own day, `days` days on
const testBody = z.object({
  name: z.string().trim().min(1).max(60),
  days: z.number().int().min(1).max(MAX_TEST_DAYS).optional(),
  endsAt: z.string().datetime({ offset: true }).optional(),
  plan: z.enum(TEST_PLANS).optional(),
}).strict();
const testPeopleBody = z.object({ people: z.array(z.string().trim().min(1).max(254)).min(1).max(MAX_TEST_PEOPLE) }).strict();
const testInviteBody = z.object({ email: z.string().trim().min(3).max(254) }).strict();
const testEventBody = z.object({ event: z.enum(TEST_EVENTS) }).strict();
// a comp given from the Free Pro page by address (operator/dashboard.ts): the same grant and email as the user page's
const compByEmailBody = z.object({
  email: z.string().trim().min(3).max(254),
  until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notify: z.boolean().optional(),
  note: z.string().trim().max(500).optional(),
}).strict();
const suspendBody = z.object({ reason: z.string().trim().max(200).optional() }).strict();
const emptyBody = z.object({}).strict();

async function parse<T extends z.ZodTypeAny>(c: Context, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try { raw = await c.req.json(); } catch { throw new AdminError('invalid JSON body'); }
  const r = schema.safeParse(raw);
  if (!r.success) throw new AdminError(r.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  return r.data;
}

const oneOf = <T extends string>(options: readonly T[], v: string | undefined): T | null => (options as readonly string[]).includes(v ?? '') ? v as T : null;

/**
 * GET /api/admin/users' query: q (email or name), plan, signed (7/30/90 days), source (a signup source or
 * "direct"), activity (active7/near/suspended), sort (created/last_active/ai_period/ai_all/storage), dir
 * (asc/desc), page. A value it does not know is ignored (that group is "all").
 */
function userQuery(c: Context): UserQuery {
  const get = (k: string) => c.req.query(k)?.slice(0, 200);
  const signed = Number(get('signed'));
  return {
    q: get('q') ?? '',
    plan: oneOf(PLAN_KINDS, get('plan')),
    signedDays: (SIGNED_DAYS as readonly number[]).includes(signed) ? signed : null,
    source: get('source')?.trim() || null,
    activity: oneOf(ACTIVITY_KINDS, get('activity')),
    sort: oneOf(USER_SORTS, get('sort')) ?? 'created',
    dir: get('dir') === 'asc' ? 'asc' : 'desc',
    page: Math.max(1, Math.floor(Number(get('page'))) || 1),
  };
}

/** The admin API. Every route runs requireAdmin first. */
export function registerAdmin(app: Hono<AppEnv>, deps: OperatorDeps): void {
  const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
    if (!isAdmin(deps.adminEmails, c.get('user')?.email)) return c.json({ error: 'Not allowed', code: 'forbidden' }, 403);
    return next();
  };
  app.use('/api/admin/*', requireAdmin, deps.limiter.rate('admin'));
  app.use('/api/admin', requireAdmin);
  const admin = (c: Context<AppEnv>) => c.get('user').email;
  const target = (c: Context) => {
    const id = c.req.param('id') ?? '';
    if (!UUID.test(id)) throw new AdminError('No such user', 404);
    return id;
  };
  const handle = (fn: (c: Context<AppEnv>) => Promise<Response>) => async (c: Context<AppEnv>) => {
    try { return await fn(c); } catch (e) {
      if (e instanceof AdminError) return c.json({ error: e.message }, e.status);
      throw e;
    }
  };

  app.get('/api/admin/users', handle(async (c) => c.json(await listUsers(deps.db, userQuery(c), deps.now()))));
  app.get('/api/admin/users/:id', handle(async (c) => c.json(await userDetail(deps.db, target(c), deps.now()))));
  /** Gives (or ends, `until` null) a comp and emails them when it is given; shared by the user page and the Free Pro page. */
  const comp = async (c: Context<AppEnv>, id: string, until: string | null, notify?: boolean, note?: string) => {
    // a date alone means the end of that day (UTC)
    const end = until === null ? null : new Date(/^\d{4}-\d{2}-\d{2}$/.test(until) ? `${until}T23:59:59.999Z` : until);
    if (end && Number.isNaN(end.getTime())) throw new AdminError('until: not a date');
    await compPro(deps.db, admin(c), id, end, deps.now());
    // one email per comp end date (asking again for the same date sends nothing new)
    if (end && notify !== false) {
      await queueEmail(deps.db, { userId: id, kind: 'comp_pro', key: end.toISOString().slice(0, 10), data: { compUntil: end.toISOString(), ...(note ? { note } : {}) } });
    }
  };
  app.post('/api/admin/users/:id/comp', handle(async (c) => {
    const id = target(c);
    const { until, notify, note } = await parse(c, compBody);
    await comp(c, id, until, notify, note);
    return c.json(await userDetail(deps.db, id, deps.now()));
  }));
  // the Free Pro page's Comps tab: the plain grants, and a new one by address
  app.get('/api/admin/comps', handle(async (c) => c.json({ comps: await listComps(deps.db, deps.now()) })));
  app.post('/api/admin/comps', handle(async (c) => {
    const { email, until, notify, note } = await parse(c, compByEmailBody);
    const id = await userIdByEmail(deps.db, email);
    if (!id) throw new AdminError('No account with this address', 404);
    await comp(c, id, until, notify, note);
    return c.json({ comps: await listComps(deps.db, deps.now()) });
  }));
  // named tests (operator/namedTests.ts): free Pro by hand with an end date and an ask. No route changes a test's end.
  const testId = (c: Context) => {
    const id = c.req.param('id') ?? '';
    if (!UUID.test(id)) throw new AdminError('No such test', 404);
    return id;
  };
  const reportOf = async (id: string) => {
    const r = await testReport(deps.db, id, deps.now(), deps.limits);
    if (!r) throw new AdminError('No such test', 404);
    return r;
  };
  app.get('/api/admin/tests', handle(async (c) => c.json({ tests: await listTests(deps.db, deps.now(), deps.limits), budget: await testsBudget(deps.db, deps.limits, deps.now()) })));
  app.post('/api/admin/tests', handle(async (c) => {
    const b = await parse(c, testBody);
    const t = await createTest(deps.db, admin(c), { name: b.name, days: b.days, endsAt: b.endsAt ? new Date(b.endsAt) : null, plan: b.plan }, deps.now());
    return c.json(await reportOf(t.id));
  }));
  app.get('/api/admin/tests/:id', handle(async (c) => c.json(await reportOf(testId(c)))));
  app.post('/api/admin/tests/:id/members', handle(async (c) => {
    const id = testId(c);
    const { people } = await parse(c, testPeopleBody);
    const results = await addToTest(deps.db, admin(c), id, people, deps.now());
    return c.json({ results, test: await reportOf(id) });
  }));
  app.post('/api/admin/tests/:id/members/:userId/remove', handle(async (c) => {
    const id = testId(c);
    await parse(c, emptyBody);
    const userId = c.req.param('userId') ?? '';
    if (!UUID.test(userId) || !(await removeFromTest(deps.db, admin(c), id, userId, deps.now()))) throw new AdminError('This person is not in the test', 404);
    return c.json(await reportOf(id));
  }));
  app.post('/api/admin/tests/:id/invites/remove', handle(async (c) => {
    const id = testId(c);
    const { email } = await parse(c, testInviteBody);
    await removeInvite(deps.db, id, email);
    return c.json(await reportOf(id));
  }));
  app.post('/api/admin/users/:id/suspend', handle(async (c) => {
    const id = target(c);
    const { reason } = await parse(c, suspendBody);
    await suspendUser(deps.db, admin(c), id, reason || null);
    return c.json(await userDetail(deps.db, id, deps.now()));
  }));
  app.post('/api/admin/users/:id/unsuspend', handle(async (c) => {
    const id = target(c);
    await parse(c, emptyBody);
    await unsuspendUser(deps.db, admin(c), id);
    return c.json(await userDetail(deps.db, id, deps.now()));
  }));
  app.post('/api/admin/users/:id/reset-allowance', handle(async (c) => {
    const id = target(c);
    await parse(c, emptyBody);
    await resetAllowance(deps.db, admin(c), id, deps.now());
    return c.json(await userDetail(deps.db, id, deps.now()));
  }));
  // the house (left out of the numbers): the admins this app was given, plus Settings' own accounts
  const house = () => new Set([...deps.adminEmails, ...houseEmails()]);
  // the dashboard's own reads (operator/dashboard.ts): subscriptions, revenue, payments, the audit log
  app.get('/api/admin/subscriptions', async (c) => c.json(await subscriptionsReport(deps.db, deps.now(), house())));
  app.get('/api/admin/revenue', async (c) => c.json(await revenueReport(deps.db, deps.now(), house())));
  app.get('/api/admin/payments', async (c) => c.json(await paymentsReport(deps.db, deps.now(), house())));
  app.get('/api/admin/audit', async (c) => c.json({ entries: await auditLog(deps.db) }));
  app.get('/api/admin/spend', async (c) => c.json(await spendReport(deps.db, deps.now(), anthropicLimitUsd())));
  // the Money tab: spend by who it was for, and the daily budgets with their extra amounts
  const money = (c: Context<AppEnv>) => moneyReport(deps.db, deps.limits, deps.now(), anthropicLimitUsd(), house()).then((r) => c.json(r));
  const budget = (fn: (c: Context<AppEnv>, body: Record<string, unknown>) => Promise<void>) => async (c: Context<AppEnv>) => {
    let body: Record<string, unknown>;
    try { body = await c.req.json(); } catch { return c.json({ error: 'Send JSON' }, 400); }
    try { await fn(c, body ?? {}); } catch (e) {
      if (e instanceof BudgetError) return c.json({ error: e.message }, e.status);
      throw e;
    }
    return money(c);
  };
  const auditBudget = (c: Context<AppEnv>, action: string, detail: Record<string, unknown>) =>
    deps.db.query('insert into admin_audit (admin_email, action, detail) values ($1, $2, $3)', [admin(c), action, JSON.stringify(detail)]);
  app.get('/api/admin/money', money);
  app.put('/api/admin/budgets/:pool', budget(async (c, body) => {
    const usd = await setDailyBudget(deps.db, c.req.param('pool'), body.dailyUsd, admin(c));
    await auditBudget(c, 'set_budget', { pool: c.req.param('pool'), dailyUsd: usd });
  }));
  app.post('/api/admin/budgets/boosts', budget(async (c, body) => {
    const b = await addBoost(deps.db, { pool: body.pool, extraUsd: body.extraUsd, days: body.days, note: body.note }, admin(c), deps.now());
    await auditBudget(c, 'add_boost', { id: b.id, pool: b.pool, extraUsd: b.extraUsd, startsOn: b.startsOn, endsOn: b.endsOn });
  }));
  app.post('/api/admin/budgets/boosts/:id/cancel', budget(async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id < 1) throw new BudgetError('No such extra amount', 404);
    await cancelBoost(deps.db, id);
    await auditBudget(c, 'cancel_boost', { id });
  }));
  // the Settings page: every feature switch and limit, saved with the audit log (appSettings/)
  registerSettingsAdmin(app);
  // what Shawarma did by itself, with the undo (operator/activity.ts)
  app.get('/api/admin/activity', async (c) => c.json(await activityReport(deps.db, deps.now())));
  app.get('/api/admin/funnel', async (c) => {
    const days = Math.min(365, Math.max(1, Math.floor(Number(c.req.query('days') ?? 30)) || 30));
    return c.json(await funnelReport(deps.db, days, deps.now(), house()));
  });
  // the goal number per sign-up week (operator/week2.ts); the voice log is brought up to date first
  app.get('/api/admin/week2', async (c) => {
    await scanVoiceAsks(deps.db);
    await fillVoiceOutcomes(deps.db, deps.now());
    // with the times to first sound and to the kept change (first sound fast, operator/soundTimes.ts)
    return c.json({ ...(await week2Report(deps.db, deps.now(), house())), speed: await soundTimesReport(deps.db, deps.now(), house()) });
  });
  // what users struggle with: sound gaps the library still lacks, frustration, problem reports (operator/issues.ts),
  // and the public pages' own checks (errors of type PageCheck)
  app.get('/api/admin/issues', async (c) => {
    const days = Math.min(365, Math.max(1, Math.floor(Number(c.req.query('days') ?? 30)) || 30));
    const library = await soundLibrary(deps.soundNames);
    const [issues, errors] = await Promise.all([userIssues(deps.db, days, deps.now(), library), errorReport(deps.db, days, deps.now())]);
    return c.json({ ...issues, pageChecks: errors.groups.filter((g) => g.type === 'PageCheck') });
  });
}
