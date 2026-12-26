// Errors in our own database (operator/errors.ts): a failed request and a job error are kept through
// reportError's sink, the browser reports through POST /api/errors (signed out, rate limited, nothing
// personal kept), the report groups the same error, and the purge drops what is older than 90 days.
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { createApp } from '../http/routes';
import { reportError, setErrorSink } from '../monitoring';
import { useKit } from '../testkit';
import { errorReport, fingerprint, NEW_BROWSER_ERRORS_PER_DAY, normalizeMessage, purgeErrors, recordError, RUN_MIN_COUNT, serverErrorSink } from './errors';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });
beforeEach(() => { setErrorSink(serverErrorSink(kit().db, 'v9.9.9')); });
afterEach(() => { setErrorSink(null); });

const rows = async () => (await kit().db.query('select * from error_events order by id')).rows;
/** The sink writes in the background: waits until its row is there (never a fixed 50 ms: slow CI runners). */
const settle = () => expect.poll(async () => (await rows()).length, { timeout: 10_000 }).toBeGreaterThan(0);
const post = (app: ReturnType<typeof createApp>, json: unknown, ip = '203.0.113.7') => app.request('/api/errors', {
  method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(json),
});

test('the same error with other ids, numbers and values gets one fingerprint; another place gets another', () => {
  expect(normalizeMessage('project 4f1c2b3a-1111-4222-8333-444455556666 not found after 12 ms')).toBe('project :id not found after # ms');
  const a = fingerprint({ source: 'server', type: 'Error', message: 'no row "abc" for 12', place: 'GET /api/projects/:id' });
  const b = fingerprint({ source: 'server', type: 'Error', message: 'no row "xyz" for 99', place: 'GET /api/projects/:id' });
  const c = fingerprint({ source: 'server', type: 'Error', message: 'no row "abc" for 12', place: 'POST /api/projects' });
  expect(a).toBe(b);
  expect(c).not.toBe(a);
});

test('a request that fails with a 500 is kept: route, release, the user as a hash, the email redacted', async () => {
  const app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null }));
  app.get('/api/boom', () => { throw new TypeError('cannot read x of person@example.com'); });
  const { cookie } = await signIn(app);
  const r = await app.request('/api/boom', { headers: { cookie } });
  expect(r.status).toBe(500);
  await settle();
  const [e] = await rows();
  expect(e).toMatchObject({ source: 'server', type: 'TypeError', message: 'cannot read x of [email]', place: 'GET /api/boom', release: 'v9.9.9' });
  expect(e.user_hash).toMatch(/^[0-9a-f]{16}$/);
  expect(e.request_id).toBe(r.headers.get('x-request-id'));
  expect(JSON.stringify(e)).not.toContain('example.com');
});

test('a job error (reportError with where) is kept with where it ran', async () => {
  reportError(new Error('Resend said 500'), { where: 'job send_email' });
  await settle();
  expect(await rows()).toMatchObject([{ source: 'server', place: 'job send_email', message: 'Resend said 500' }]);
});

test('the browser reports signed out; the path loses its query; a bad body is refused; too many from one IP are refused', async () => {
  // bad bodies count too: the limit is checked before the body is read
  const app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: { errors: { limit: 4, windowSec: 600 } } }));
  process.env.TRUST_PROXY = '1';
  const ok = await post(app, { type: 'TypeError', message: 'x is undefined', stack: 'at a\nat b', path: '/learn/halloween?from=tiktok#top', release: 'v1.16.0' });
  expect(ok.status).toBe(204);
  expect((await post(app, { message: '' })).status).toBe(400);
  expect((await post(app, { message: 'x', cookie: 'nope' })).status).toBe(400);
  await post(app, { message: 'again' });
  expect((await post(app, { message: 'one too many' })).status).toBe(429);
  expect((await post(app, { message: 'another visitor' }, '198.51.100.2')).status).toBe(204);
  delete process.env.TRUST_PROXY;
  const kept = await rows();
  expect(kept.map((e) => e.message)).toEqual(['x is undefined', 'again', 'another visitor']);
  expect(kept[0]).toMatchObject({ source: 'browser', type: 'TypeError', place: '/learn/halloween', release: 'v1.16.0', user_hash: null });
});

test('the report groups by fingerprint, most frequent first, with people, releases and the window', async () => {
  const db = kit().db;
  const now = new Date('2026-10-24T12:00:00Z');
  const at = (h: number) => new Date(now.getTime() - h * 36e5);
  for (const [i, u] of ['u1', 'u2', 'u1'].entries()) await recordError(db, { source: 'server', type: 'Error', message: `chat failed ${i}`, place: 'POST /api/projects/:id/chat', release: i ? 'v1.16.0' : 'v1.15.0', userHash: u }, at(i + 1));
  await recordError(db, { source: 'browser', type: 'Error', message: 'audio blocked', place: '/' }, at(2));
  await recordError(db, { source: 'browser', type: 'Error', message: 'too old', place: '/' }, at(24 * 8));
  const r = await errorReport(db, 7, now);
  expect(r.total).toBe(4);
  expect(r.groups).toHaveLength(2);
  expect(r.groups[0]).toMatchObject({ source: 'server', count: 3, people: 2, releases: ['v1.16.0', 'v1.15.0'], message: 'chat failed 0', firstSeen: at(3).toISOString(), lastSeen: at(1).toISOString() });
  expect(r.groups[1]).toMatchObject({ source: 'browser', count: 1, people: 0 });
});

// anyone can post a browser error, so one made-up report must not start a loop run. A group can start one
// (canStartRun) when it is the server's, when a signed-in person had it, or when it was seen RUN_MIN_COUNT times
// from at least 2 reporters (a day's hash of the IP, never the IP itself).
test('a browser error seen once, or only from one reporter, cannot start a loop run; seen by several or a signed-in person can', async () => {
  const db = kit().db;
  const now = new Date('2026-10-24T12:00:00Z');
  const at = (m: number) => new Date(now.getTime() - m * 6e4);
  await recordError(db, { source: 'server', type: 'Error', message: 'db down' }, at(1));
  await recordError(db, { source: 'browser', type: 'TypeError1', message: 'x', place: '/', reporter: 'r1' }, at(2));
  for (let i = 0; i < RUN_MIN_COUNT + 2; i++) await recordError(db, { source: 'browser', type: 'OneIp', message: 'x', place: '/', reporter: 'r1' }, at(3));
  for (let i = 0; i < RUN_MIN_COUNT; i++) await recordError(db, { source: 'browser', type: 'Many', message: 'x', place: '/', reporter: `r${i % 2}` }, at(4));
  await recordError(db, { source: 'browser', type: 'SignedIn', message: 'x', place: '/app', userHash: 'u1', reporter: 'r9' }, at(5));
  const r = await errorReport(db, 7, now);
  const can = Object.fromEntries(r.groups.map((g) => [g.type, g.canStartRun]));
  expect(can).toEqual({ Error: true, TypeError1: false, OneIp: false, Many: true, SignedIn: true });
  expect(r.groups.find((g) => g.type === 'Many')).toMatchObject({ reporters: 2 });
});

test('the browser intake keeps a reporter hash (not the IP) and, when signed in, the person as a hash', async () => {
  const app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null }));
  process.env.TRUST_PROXY = '1';
  try {
    await post(app, { type: 'TypeError', message: 'out' }, '203.0.113.7');
    const { cookie } = await signIn(app);
    await app.request('/api/errors', {
      method: 'POST', headers: { ...ORIGIN, cookie, 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.9' }, body: JSON.stringify({ type: 'TypeError', message: 'in' }),
    });
  } finally { delete process.env.TRUST_PROXY; }
  const [out, inn] = await rows();
  expect(out.reporter).toMatch(/^[0-9a-f]{16}$/);
  expect(out.user_hash).toBeNull();
  expect(inn.user_hash).toMatch(/^[0-9a-f]{16}$/);
  expect(inn.reporter).not.toBe(out.reporter);
  expect(JSON.stringify([out, inn])).not.toContain('203.0.113.7');
});

test('at most NEW_BROWSER_ERRORS_PER_DAY new browser errors a day, from everyone together; known ones and the server\'s are still kept', async () => {
  const db = kit().db;
  const now = new Date('2026-10-24T12:00:00Z');
  await recordError(db, { source: 'browser', type: 'Known', message: 'x' }, new Date('2026-10-23T12:00:00Z'));
  for (let i = 0; i < NEW_BROWSER_ERRORS_PER_DAY; i++) await recordError(db, { source: 'browser', type: `New${i}`, message: 'x' }, now);
  await recordError(db, { source: 'browser', type: 'OneTooMany', message: 'x' }, now);
  await recordError(db, { source: 'browser', type: 'Known', message: 'x' }, now);
  await recordError(db, { source: 'server', type: 'ServerNew', message: 'x' }, now);
  const types = (await rows()).map((e) => e.type);
  expect(types).not.toContain('OneTooMany');
  expect(types.filter((t) => t === 'Known')).toHaveLength(2);
  expect(types).toContain('ServerNew');
  // the next day there is room again
  await recordError(db, { source: 'browser', type: 'NextDay', message: 'x' }, new Date('2026-10-25T01:00:00Z'));
  expect((await rows()).map((e) => e.type)).toContain('NextDay');
});

test('the purge drops errors older than 90 days', async () => {
  const db = kit().db;
  const now = new Date('2026-10-24T12:00:00Z');
  await recordError(db, { source: 'server', type: 'Error', message: 'old' }, new Date(now.getTime() - 91 * 864e5));
  await recordError(db, { source: 'server', type: 'Error', message: 'recent' }, new Date(now.getTime() - 89 * 864e5));
  await purgeErrors(db, now);
  expect((await rows()).map((e) => e.message)).toEqual(['recent']);
});

test('"Report this problem": a signed-in person\'s report is kept for the admin view and the loop; signed out is refused; at most 10 a day', async () => {
  const app = createApp(hostedTestDeps(kit(), oidc.url, {}));
  const send = (json: unknown, cookie?: string) => app.request('/api/feedback/report', {
    method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(json),
  });
  expect((await send({ text: 'x', page: '/contact' })).status).toBe(401);
  const { cookie } = await signIn(app, { email: 'reporter@example.com' });
  expect((await send({ text: 'What I saw: The reply was cut off\nPage: /app', page: '/contact?from=app' }, cookie)).status).toBe(204);
  expect((await send({ page: '/contact' }, cookie)).status).toBe(400);
  const kept = (await kit().db.query('select u.email, r.page, r.text from user_reports r join users u on u.id = r.user_id')).rows;
  expect(kept).toEqual([{ email: 'reporter@example.com', page: '/contact', text: 'What I saw: The reply was cut off\nPage: /app' }]);
  for (let i = 0; i < 9; i++) await send({ text: `r${i}`, page: '/contact' }, cookie);
  expect((await send({ text: 'one more', page: '/contact' }, cookie)).status).toBe(429);
});

test('a browser\'s Trusted Types report reaches the hosted server signed out, with its own content type and no Origin (http/cspReports.ts)', async () => {
  const app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null }));
  const body = JSON.stringify({ 'csp-report': { 'effective-directive': 'require-trusted-types-for', 'script-sample': 'Element innerHTML|x' } });
  const res = await app.request('/api/csp-report', { method: 'POST', headers: { 'content-type': 'application/csp-report' }, body });
  expect(res.status).toBe(204);
  const viaReportingApi = await app.request('/api/csp-report', { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/reports+json' }, body: '[]' });
  expect(viaReportingApi.status).toBe(204);
  // nothing stored, and other POSTs keep the Origin check
  expect(await rows()).toEqual([]);
  expect((await app.request('/api/errors', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"message":"x"}' })).status).toBe(403);
});
