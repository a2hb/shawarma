// Errors in our own database (table error_events, migration 027): the server's failed requests, failed jobs and
// crashes (monitoring.ts reportError feeds recordError through setErrorSink) and the browser's (POST /api/errors,
// signed out too). Nothing personal is kept: the user only as a hash, email addresses redacted, no request bodies,
// no query strings. Anyone can post a browser error, so a made-up one must not start a loop run: a group can start
// one (canStartRun) only when it is the server's, a signed-in person had it, or it was seen RUN_MIN_COUNT times from
// at least 2 reporters (a hash of the UTC day and the IP, never the IP). And at most NEW_BROWSER_ERRORS_PER_DAY
// browser errors not seen before are kept a day, from everyone together.
import { createHash, randomBytes } from 'node:crypto';
import type { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../auth/context';
import { clientIp, type Limiter } from '../auth/limits';
import { readSession, sessionToken } from '../auth/sessions';
import type { Queryable } from '../db';
import { errorFields, hashUserId, log, redact } from '../log';
import type { ErrorContext } from '../monitoring';

export const ERROR_KEEP_DAYS = 90;
const MAX_MESSAGE = 500;
const STACK_LINES = 8;
/** A signed-out browser error can start a loop run once seen this many times, from 2 reporters or more. */
export const RUN_MIN_COUNT = 3;
/** Browser errors not seen before, kept per UTC day from everyone together; more are dropped (logged). */
export const NEW_BROWSER_ERRORS_PER_DAY = 50;

export interface ErrorEvent {
  source: 'server' | 'browser';
  type: string;
  message: string;
  place?: string;
  stack?: string;
  release?: string;
  userHash?: string | null;
  requestId?: string | null;
  /** Browser reports: who sent it, as reporterHash (a day's hash of the IP). */
  reporter?: string | null;
}

// a new salt each start: the hash can't be turned back into an IP by trying every address
const REPORTER_SALT = randomBytes(16).toString('hex');
/** Who sent a browser report, for counting reporters: a hash of the UTC day and the IP. */
export const reporterHash = (ip: string, now = new Date()) =>
  createHash('sha256').update(`${REPORTER_SALT}:${now.toISOString().slice(0, 10)}:${ip}`).digest('hex').slice(0, 16);

/** The message with what changes between occurrences of the same error taken out (ids, numbers, quoted values). */
export function normalizeMessage(message: string): string {
  return message
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
    .replace(/\b[0-9a-f]{16,}\b/gi, ':hex')
    .replace(/https?:\/\/\S+/g, ':url')
    .replace(/"[^"]{0,200}"|'[^']{0,200}'/g, ':str')
    .replace(/\d+(\.\d+)?/g, '#')
    .trim();
}

/** Groups the same error: its source, type, normalised message and where it happened. */
export function fingerprint(e: Pick<ErrorEvent, 'source' | 'type' | 'message' | 'place'>): string {
  return createHash('sha256').update([e.source, e.type, normalizeMessage(e.message), e.place ?? ''].join('\u0000')).digest('hex').slice(0, 16);
}

const cut = (s: string | undefined, n: number) => redact(s ?? '').slice(0, n);
const stackHead = (s: string | undefined) => cut(s, 4000).split('\n').slice(0, STACK_LINES).join('\n');
const pathOnly = (p: string | undefined) => cut(p, 300).split(/[?#]/)[0];

/** Stores one error. Never throws: recording an error must not cause another. */
export async function recordError(db: Queryable, e: ErrorEvent, at?: Date): Promise<void> {
  const ev = { ...e, type: cut(e.type, 100) || 'Error', message: cut(e.message, MAX_MESSAGE), place: pathOnly(e.place) };
  const fp = fingerprint(ev);
  try {
    if (ev.source === 'browser' && await tooManyNew(db, fp, at ?? new Date())) {
      log.warn('browser error dropped: too many new ones today', { fingerprint: fp });
      return;
    }
    await db.query(
      `insert into error_events (source, fingerprint, type, message, place, stack, release, user_hash, request_id, created_at, reporter)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, coalesce($10, now()), $11)`,
      [ev.source, fp, ev.type, ev.message, ev.place, stackHead(e.stack), cut(e.release, 40), e.userHash ?? null, e.requestId ? cut(e.requestId, 100) : null, at ?? null, e.reporter ?? null],
    );
  } catch (err) {
    log.warn('could not record an error', { err });
  }
}

/** A browser error not seen before, when NEW_BROWSER_ERRORS_PER_DAY new ones came in already on `at`'s UTC day. */
async function tooManyNew(db: Queryable, fp: string, at: Date): Promise<boolean> {
  const dayStart = new Date(`${at.toISOString().slice(0, 10)}T00:00:00Z`);
  const r = await db.query<{ known: boolean; fresh: number }>(
    `select exists (select 1 from error_events where fingerprint = $1 and created_at <= $3) as known,
            (select count(distinct e.fingerprint) from error_events e
              where e.source = 'browser' and e.created_at >= $2 and e.created_at <= $3
                and not exists (select 1 from error_events o where o.fingerprint = e.fingerprint and o.created_at < $2))::int as fresh`,
    [fp, dayStart, at],
  );
  return !r.rows[0].known && r.rows[0].fresh >= NEW_BROWSER_ERRORS_PER_DAY;
}

/** monitoring.ts's sink: a server error as reportError sees it. */
export function serverErrorSink(db: Queryable, release = process.env.SHAWARMA_VERSION ?? '') {
  return (err: unknown, ctx: ErrorContext) => {
    const f = errorFields(err);
    void recordError(db, {
      source: 'server', type: f.name, message: f.message, stack: f.stack, release,
      place: ctx.route ? `${ctx.method ?? ''} ${ctx.route}`.trim() : ctx.where ?? '',
      userHash: ctx.userId ? hashUserId(ctx.userId) : null, requestId: ctx.requestId ?? null,
    });
  };
}

export async function purgeErrors(db: Queryable, now = new Date()): Promise<void> {
  await db.query('delete from error_events where created_at < $1', [new Date(now.getTime() - ERROR_KEEP_DAYS * 864e5)]);
}

export interface ErrorGroup {
  fingerprint: string;
  source: 'server' | 'browser';
  type: string;
  message: string;
  place: string;
  count: number;
  /** Distinct signed-in people it happened to (signed-out visitors are not counted). */
  people: number;
  /** Browser errors: distinct reporters (a day's hash of the IP) that sent it. */
  reporters: number;
  /** A signed-out error seen once can be made up by anyone. */
  canStartRun: boolean;
  firstSeen: string;
  lastSeen: string;
  /** Releases it happened on, newest first. */
  releases: string[];
  stack: string;
}

/** The errors of the last `days`, grouped, most frequent first. */
export async function errorReport(db: Queryable, days: number, now = new Date()): Promise<{ days: number; total: number; groups: ErrorGroup[] }> {
  const since = new Date(now.getTime() - days * 864e5);
  const r = await db.query<{
    fingerprint: string; source: 'server' | 'browser'; type: string; message: string; place: string; count: number; people: number; reporters: number;
    first_seen: Date; last_seen: Date; releases: string[]; stack: string;
  }>(
    `select fingerprint, min(source) as source, min(type) as type,
            (array_agg(message order by created_at desc))[1] as message,
            (array_agg(place order by created_at desc))[1] as place,
            count(*)::int as count, count(distinct user_hash)::int as people,
            count(distinct reporter)::int as reporters,
            min(created_at) as first_seen, max(created_at) as last_seen,
            array_remove(array_agg(distinct release), '') as releases,
            (array_agg(stack order by created_at desc))[1] as stack
       from error_events where created_at >= $1 and created_at <= $2
      group by fingerprint order by count(*) desc, max(created_at) desc limit 100`,
    [since, now],
  );
  const groups = r.rows.map((g) => ({
    fingerprint: g.fingerprint, source: g.source, type: g.type, message: g.message, place: g.place, count: g.count, people: g.people, reporters: g.reporters,
    canStartRun: g.source === 'server' || g.people > 0 || (g.count >= RUN_MIN_COUNT && g.reporters >= 2),
    firstSeen: g.first_seen.toISOString(), lastSeen: g.last_seen.toISOString(), releases: g.releases.toSorted().reverse(), stack: g.stack,
  }));
  return { days, total: groups.reduce((n, g) => n + g.count, 0), groups };
}

const browserBody = z.object({
  type: z.string().max(100).optional(),
  message: z.string().min(1).max(2000),
  stack: z.string().max(8000).optional(),
  path: z.string().max(500).optional(),
  release: z.string().max(40).optional(),
}).strict();

/**
 * POST /api/errors: the browser's errors (the app and the public pages), signed in or not; per-IP rate limit.
 * Kept with who sent it as hashes only: the signed-in person (hashUserId) and the reporter (reporterHash).
 */
export function registerErrorIntake(app: Hono<AppEnv>, deps: { db: Queryable; limiter: Limiter }): void {
  app.post('/api/errors', deps.limiter.rate('errors'), async (c) => {
    let raw: unknown;
    try { raw = await c.req.json(); } catch { return c.json({ error: 'Send JSON' }, 400); }
    const b = browserBody.safeParse(raw);
    if (!b.success) return c.json({ error: 'Not an error report' }, 400);
    // signed out works too; the session is read when there is one (isPublic skips the sign-in check)
    const session = await readSession(deps.db, sessionToken(c)).catch(() => null);
    await recordError(deps.db, {
      source: 'browser', type: b.data.type || 'Error', message: b.data.message, stack: b.data.stack, place: b.data.path,
      release: b.data.release, requestId: c.get('requestId') ?? null,
      userHash: session ? hashUserId(session.user.id) : null, reporter: reporterHash(clientIp(c)),
    });
    return c.body(null, 204);
  });
}

const reportBody = z.object({ text: z.string().trim().min(1).max(4000), page: z.string().max(500).optional() }).strict();

/**
 * POST /api/feedback/report: what a signed-in person sent with "Report this problem" (the contact page sends it to
 *   us as well as to the inbox). Per-user daily limit.
 */
export function registerReportIntake(app: Hono<AppEnv>, deps: { db: Queryable; limiter: Limiter }): void {
  app.post('/api/feedback/report', deps.limiter.rate('reports'), async (c) => {
    let raw: unknown;
    try { raw = await c.req.json(); } catch { return c.json({ error: 'Send JSON' }, 400); }
    const b = reportBody.safeParse(raw);
    if (!b.success) return c.json({ error: 'Not a report' }, 400);
    // the page without its query (the problem text is in the query)
    const page = (b.data.page ?? '').split('?')[0].slice(0, 200);
    await deps.db.query('insert into user_reports (user_id, page, text) values ($1, $2, $3)', [c.get('user').id, page, b.data.text]);
    return c.body(null, 204);
  });
}

