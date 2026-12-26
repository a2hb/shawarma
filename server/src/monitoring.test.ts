// Logging, error reports and the process handlers: no personal data leaves, nothing happens without a
// DSN, and alerts are rate-limited.
import { EventEmitter } from 'node:events';
import { afterEach, expect, test, vi } from 'vitest';
import { createLogger, hashUserId, redact, resolveLogOptions, setLogger, type Level } from './log';
import { initErrorReporting, installProcessHandlers, rateLimitedAlert, reportError, scrubEvent, setErrorCapture } from './monitoring';

const capture = () => {
  const lines: { line: string; level: Level }[] = [];
  return { lines, logger: createLogger({ format: 'json', level: 'debug', write: (line, level) => lines.push({ line, level }), now: () => new Date('2026-10-16T00:00:00Z') }) };
};
afterEach(() => setErrorCapture(null));

test('JSON lines: level, msg, fields; emails redacted; errors with stack; level filter', () => {
  const { lines, logger } = capture();
  logger.child({ requestId: 'r1' }).info('signed in a@b.example', { who: 'x y@z.com', n: 3 });
  logger.error('boom', { err: new Error('failed for me@example.com') });
  expect(JSON.parse(lines[0].line)).toEqual({ time: '2026-10-16T00:00:00.000Z', level: 'info', msg: 'signed in [email]', requestId: 'r1', who: 'x [email]', n: 3 });
  const e = JSON.parse(lines[1].line);
  expect(e.err).toMatchObject({ name: 'Error', message: 'failed for [email]' });
  expect(e.err.stack).toContain('monitoring.test.ts');
  expect(lines[1].level).toBe('error');
  const quiet: string[] = [];
  createLogger({ level: 'warn', write: (l) => quiet.push(l) }).info('hidden');
  expect(quiet).toEqual([]);
  expect(redact('mail ann.lee+x@mail.co.uk now')).toBe('mail [email] now');
  expect(hashUserId('u1')).toMatch(/^[0-9a-f]{16}$/);
  expect(hashUserId('u1')).not.toBe(hashUserId('u2'));
});

test('format: JSON in hosted mode by default, text locally, LOG_FORMAT wins', () => {
  expect(resolveLogOptions({ SHAWARMA_MODE: 'hosted' })).toEqual({ level: 'info', format: 'json' });
  expect(resolveLogOptions({})).toEqual({ level: 'info', format: 'text' });
  expect(resolveLogOptions({ SHAWARMA_MODE: 'hosted', LOG_FORMAT: 'text', LOG_LEVEL: 'DEBUG' })).toEqual({ level: 'debug', format: 'text' });
});

test('scrubEvent: no request data, headers, cookies, breadcrumbs or emails; user only as an id', () => {
  const out = scrubEvent({
    message: 'x for a@b.com',
    request: { url: 'https://s.example/api/projects/my-song?checkout_id=1', method: 'POST', data: '{"code":"s(\\"bd\\")"}', headers: { cookie: 'shawarma_session=abc' }, cookies: { a: 'b' } },
    user: { id: 'hash1', email: 'a@b.com', ip_address: '1.2.3.4' },
    breadcrumbs: [{ message: 'console: chat text' }],
    exception: { values: [{ type: 'Error', value: 'no user c@d.org' }] },
    extra: { note: 'mail e@f.io' },
    server_name: 'host-1',
  });
  expect(out.request).toEqual({ url: 'https://s.example/api/projects/my-song', method: 'POST' });
  expect(out.user).toEqual({ id: 'hash1' });
  expect(out.breadcrumbs).toEqual([]);
  expect(out.message).toBe('x for [email]');
  expect(out.exception?.values?.[0].value).toBe('no user [email]');
  expect(out.extra).toEqual({ note: 'mail [email]' });
  expect(out.server_name).toBeUndefined();
});

test('without SENTRY_DSN nothing is loaded and reportError does nothing', async () => {
  const load = vi.fn();
  expect(await initErrorReporting({}, load)).toBe(false);
  expect(load).not.toHaveBeenCalled();
  expect(() => reportError(new Error('x'))).not.toThrow();
});

test('with SENTRY_DSN: initialised with scrubbing, captures with a hashed user', async () => {
  const restore = setLogger(capture().logger);
  const calls: { opts?: Record<string, unknown>; user?: unknown; tags: Record<string, string>; err?: unknown } = { tags: {} };
  const fake = {
    initWithoutDefaultIntegrations: (o: Record<string, unknown>) => { calls.opts = o; },
    dedupeIntegration: () => ({}), linkedErrorsIntegration: () => ({}), functionToStringIntegration: () => ({}),
    withScope: (fn: (s: unknown) => void) => fn({ setUser: (u: unknown) => { calls.user = u; }, setTag: (k: string, v: string) => { calls.tags[k] = v; } }),
    captureException: (e: unknown) => { calls.err = e; },
    flush: async () => true,
  };
  try {
    expect(await initErrorReporting({ SENTRY_DSN: 'https://k@glitchtip.example/1', SHAWARMA_MODE: 'hosted' }, async () => fake as never)).toBe(true);
    expect(calls.opts).toMatchObject({ dsn: 'https://k@glitchtip.example/1', environment: 'production', enableOpenTelemetrySetup: false });
    expect((calls.opts!.beforeBreadcrumb as () => unknown)()).toBeNull();
    const err = new Error('x');
    reportError(err, { userId: 'u1', requestId: 'r1', route: '/api/me' });
    expect(calls.err).toBe(err);
    expect(calls.user).toEqual({ id: hashUserId('u1') });
    expect(calls.tags).toMatchObject({ request_id: 'r1', route: '/api/me' });
  } finally {
    restore();
  }
});

test('rateLimitedAlert: one alert per window, then a count of what was held back', async () => {
  let t = 0;
  const sent: string[] = [];
  const a = rateLimitedAlert(async (m) => { sent.push(m); }, 1000, () => t);
  await a('one'); await a('two'); await a('three');
  t = 1500;
  await a('four');
  expect(sent).toEqual(['one', 'four (2 more since the last alert)']);
});

test('process handlers: a rejection is logged, reported and alerted; an uncaught exception also exits', async () => {
  const { lines, logger } = capture();
  const restore = setLogger(logger);
  const reported: unknown[] = [];
  setErrorCapture((e) => reported.push(e));
  const alerts: string[] = [];
  const proc = new EventEmitter();
  const exit = vi.fn();
  try {
    installProcessHandlers(async (m) => { alerts.push(m); }, { proc, exit });
    proc.emit('unhandledRejection', new Error('lost for x@y.com'));
    proc.emit('uncaughtException', new Error('crash'));
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));
    expect(reported).toHaveLength(2);
    // the crash alerts even inside the rejections' window (the process ends: it would be lost)
    expect(alerts).toEqual(['server error (unhandled rejection): lost for [email]', 'server crashed (uncaught exception): crash']);
    expect(lines.map((l) => JSON.parse(l.line).msg)).toEqual(['unhandled promise rejection', 'uncaught exception, exiting']);
  } finally {
    restore();
  }
});

test('a crash soon after rejection alerts is still sent, with the rejections held back', async () => {
  const restore = setLogger(capture().logger);
  const alerts: string[] = [];
  const proc = new EventEmitter();
  const exit = vi.fn();
  try {
    installProcessHandlers(async (m) => { alerts.push(m); }, { proc, exit });
    proc.emit('unhandledRejection', new Error('one'));
    proc.emit('unhandledRejection', new Error('two'));
    proc.emit('unhandledRejection', new Error('three'));
    proc.emit('uncaughtException', new Error('down'));
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));
    expect(alerts).toEqual(['server error (unhandled rejection): one', 'server crashed (uncaught exception): down (2 more unhandled rejections since the last alert)']);
  } finally {
    restore();
  }
});
