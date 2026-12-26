// Error reporting (Sentry protocol, so a self-hosted GlitchTip works too) and the last-resort process
// handlers. SENTRY_DSN unset: nothing is loaded and reportError only logs. Reports carry no personal data:
// no request bodies, headers, cookies or breadcrumbs, the user only as a hash, and email addresses in
// any text replaced with [email].
import type { AlertSender } from './alerts';
import { errorFields, hashUserId, log, redact } from './log';

export interface ErrorContext {
  requestId?: string;
  route?: string;
  method?: string;
  userId?: string;
  /** What was running (a job kind, "uncaughtException", ...). */
  where?: string;
}

type Capture = (err: unknown, ctx: ErrorContext) => void;
let capture: Capture | null = null;
// our own copy of every error (operator/errors.ts: table error_events), set once the database is up
let sink: Capture | null = null;
let flushReports: (ms: number) => Promise<unknown> = async () => {};

const MAX_TEXT = 1000;

/** Deep copy of `v` with email addresses redacted and long strings cut. */
function scrubValue(v: unknown, depth = 0): unknown {
  if (typeof v === 'string') return redact(v).slice(0, MAX_TEXT);
  if (depth > 8 || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x) => scrubValue(x, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) out[k] = scrubValue(x, depth + 1);
  return out;
}

export interface ReportEvent {
  message?: string;
  exception?: { values?: { type?: string; value?: string; stacktrace?: unknown }[] };
  request?: Record<string, unknown>;
  user?: { id?: string | number; [k: string]: unknown } | null;
  breadcrumbs?: unknown[];
  extra?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  tags?: Record<string, unknown>;
  server_name?: string;
  [k: string]: unknown;
}

/** What leaves this server in an error report (also the browser's rule; see studio/app/src/monitoring.ts). */
export function scrubEvent<E extends ReportEvent>(e: E): E {
  const out = { ...e };
  // the URL path stays (no query: it may carry checkout ids or return paths); nothing else of the request
  if (out.request) {
    const url = typeof out.request.url === 'string' ? out.request.url.split('?')[0] : undefined;
    out.request = { ...(url ? { url } : {}), ...(typeof out.request.method === 'string' ? { method: out.request.method } : {}) };
  }
  out.user = out.user?.id !== undefined ? { id: String(out.user.id) } : null;
  out.breadcrumbs = [];
  delete out.server_name;
  if (out.message) out.message = scrubValue(out.message) as string;
  if (out.exception?.values) {
    out.exception = { ...out.exception, values: out.exception.values.map((x) => ({ ...x, ...(x.value ? { value: scrubValue(x.value) as string } : {}) })) };
  }
  if (out.extra) out.extra = scrubValue(out.extra) as Record<string, unknown>;
  if (out.tags) out.tags = scrubValue(out.tags) as Record<string, unknown>;
  return out;
}

type SentryModule = typeof import('@sentry/node');

/**
 * Starts error reporting when SENTRY_DSN is set (SENTRY_ENVIRONMENT, SENTRY_RELEASE optional). Returns
 * whether it is on. `load` is for tests.
 */
export async function initErrorReporting(env: NodeJS.ProcessEnv = process.env, load: () => Promise<SentryModule> = () => import('@sentry/node')): Promise<boolean> {
  const dsn = env.SENTRY_DSN?.trim();
  if (!dsn) return false;
  try {
    const Sentry = await load();
    Sentry.initWithoutDefaultIntegrations({
      dsn,
      environment: env.SENTRY_ENVIRONMENT?.trim() || (env.SHAWARMA_MODE === 'hosted' ? 'production' : 'local'),
      ...(env.SENTRY_RELEASE?.trim() ? { release: env.SENTRY_RELEASE.trim() } : {}),
      dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
      // errors only: no tracing, no OpenTelemetry instrumentation of every request
      enableOpenTelemetrySetup: false,
      integrations: [Sentry.dedupeIntegration(), Sentry.linkedErrorsIntegration(), Sentry.functionToStringIntegration()],
      beforeSend: (event) => scrubEvent(event as unknown as ReportEvent) as unknown as typeof event,
      beforeBreadcrumb: () => null,
    });
    capture = (err, ctx) => {
      Sentry.withScope((scope) => {
        if (ctx.userId) scope.setUser({ id: hashUserId(ctx.userId) });
        if (ctx.requestId) scope.setTag('request_id', ctx.requestId);
        if (ctx.route) scope.setTag('route', ctx.route);
        if (ctx.method) scope.setTag('method', ctx.method);
        if (ctx.where) scope.setTag('where', ctx.where);
        Sentry.captureException(err);
      });
    };
    flushReports = (ms) => Sentry.flush(ms);
    log.info('error reporting on', { sentry: new URL(dsn).host });
    return true;
  } catch (e) {
    log.warn('error reporting could not start', { err: e });
    return false;
  }
}

/** Tests: a fake capture (null turns reporting off again). */
export function setErrorCapture(fn: Capture | null): void {
  capture = fn;
}

/** Where reportError also keeps every error (the database's error_events); null turns it off. */
export function setErrorSink(fn: Capture | null): void {
  sink = fn;
}

/** Keeps `err` in the database and sends it to the error tracker when one is configured. Never throws. */
export function reportError(err: unknown, ctx: ErrorContext = {}): void {
  try { sink?.(err, ctx); } catch { /* reporting must never break the caller */ }
  try { capture?.(err, ctx); } catch { /* reporting must never break the caller */ }
}

/**
 * Wraps an alert sender so a burst of the same kind of trouble sends one alert per `windowMs` (default 10
 * minutes); the next one after the window says how many were held back.
 */
export function rateLimitedAlert(alert: AlertSender, windowMs = 10 * 60 * 1000, now: () => number = Date.now): AlertSender & { held(): number } {
  let last = -Infinity;
  let held = 0;
  const send: AlertSender = async (message) => {
    const t = now();
    if (t - last < windowMs) { held++; return; }
    const extra = held ? ` (${held} more since the last alert)` : '';
    last = t;
    held = 0;
    await alert(`${message}${extra}`);
  };
  return Object.assign(send, { held: () => held });
}

/**
 * Logs, reports and alerts (rate-limited) on unhandled promise rejections and uncaught exceptions. A
 * rejection is survivable; an uncaught exception leaves the process in an unknown state, so it exits
 * (the container restarts it) after giving the report up to two seconds to leave.
 */
export function installProcessHandlers(alert: AlertSender, opts: { exit?: (code: number) => void; proc?: NodeJS.EventEmitter } = {}): void {
  const proc = opts.proc ?? process;
  const exit = opts.exit ?? ((code: number) => process.exit(code));
  // rejections are rate limited; a crash always alerts (the process ends, so there is only one), with the count of
  // rejection alerts held back before it, which would otherwise be lost with the process
  const rejections = rateLimitedAlert(alert);
  proc.on('unhandledRejection', (reason: unknown) => {
    log.error('unhandled promise rejection', { err: reason });
    reportError(reason, { where: 'unhandledRejection' });
    void rejections(`server error (unhandled rejection): ${errorFields(reason).message.slice(0, 200)}`);
  });
  proc.on('uncaughtException', (err: unknown) => {
    log.error('uncaught exception, exiting', { err });
    reportError(err, { where: 'uncaughtException' });
    const held = rejections.held();
    void Promise.allSettled([
      alert(`server crashed (uncaught exception): ${errorFields(err).message.slice(0, 200)}${held ? ` (${held} more unhandled rejections since the last alert)` : ''}`),
      flushReports(2000),
    ]).finally(() => exit(1));
  });
}
