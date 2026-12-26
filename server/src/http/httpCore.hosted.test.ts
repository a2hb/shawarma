// Hosted HTTP guards: body size caps on sign-in and OAuth, size caps on the app's request fields, rate limits on
// routes that had none, no raw 500 messages, palette calls under the reply lock, and the project count checked one
// request at a time per person.
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { fakeClient } from '../ai/fake';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { setSubscription } from '../billing/testing';
import { useKit } from '../testkit';
import type { HostedDeps } from './hosted';
import { createApp, MAX_CODE_CHARS, PALETTE_BUSY_MESSAGE, SERVER_ERROR_MESSAGE, type AppDeps } from './routes';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });
beforeEach(async () => { await kit().db.query('delete from daily_budgets'); });

const mk = (over: Partial<HostedDeps> = {}, app: Partial<AppDeps> = {}) => createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, ...over }, app));
type App = ReturnType<typeof mk>;

async function person(app: App, email: string, plan: 'free' | 'pro' = 'free') {
  const { cookie } = await signIn(app, { email });
  const uid = (await kit().db.query('select id from users where email = $1', [email])).rows[0].id as string;
  if (plan === 'pro') await setSubscription(kit().db, uid, { plan: 'pro', status: 'active', start: new Date(Date.now() - 60_000), end: new Date(Date.now() + 30 * 864e5) });
  const r = (url: string, method = 'GET', json?: unknown) => app.request(url, {
    method, headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, ...(json === undefined ? {} : { body: JSON.stringify(json) }),
  });
  return { uid, r };
}

test('sign-in and OAuth bodies are capped before they are read (413)', async () => {
  const app = mk();
  const big = JSON.stringify({ email: 'a@example.com', pad: 'x'.repeat(200 * 1024) });
  const start = await app.request('/auth/email/start', { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/json' }, body: big });
  expect(start.status).toBe(413);
  const reg = await app.request('/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: big });
  expect(reg.status).toBe(413);
  const token = await app.request('/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `grant_type=x&pad=${'x'.repeat(200 * 1024)}` });
  expect(token.status).toBe(413);
  // a normal sign-in request still goes through to its route
  const small = await app.request('/auth/email/start', { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ email: 'a@example.com' }) });
  expect(small.status).not.toBe(413);
});

test('code, message, name and analysis sizes are capped', async () => {
  const app = mk();
  const p = await person(app, 'sizes@example.com');
  expect((await p.r('/api/projects', 'POST', { name: 'x'.repeat(101) })).status).toBe(400);
  expect((await p.r('/api/projects', 'POST', { name: 'x'.repeat(100) })).status).toBe(200);
  expect((await p.r('/api/projects', 'POST', { name: 'long code', code: 'x'.repeat(MAX_CODE_CHARS + 1) })).status).toBe(400);
  expect((await p.r('/api/projects', 'POST', { name: 'song', code: 's("bd")' })).status).toBe(200);
  const tooLong = 'x'.repeat(MAX_CODE_CHARS + 1);
  expect((await p.r('/api/projects/song', 'PUT', { code: tooLong })).status).toBe(400);
  expect((await p.r('/api/projects/song/accept', 'POST', { code: tooLong })).status).toBe(400);
  expect((await p.r('/api/projects/song/chat', 'POST', { code: tooLong, message: 'more' })).status).toBe(400);
  expect((await p.r('/api/projects/song/chat', 'POST', { code: 's("bd")', message: 'x'.repeat(20_001) })).status).toBe(400);
  expect((await p.r('/api/inspect', 'POST', { code: tooLong })).status).toBe(400);
  expect((await p.r('/api/projects/song', 'PUT', { code: 's("bd sd")' })).status).toBe(200);
  // the analysis report: at most 256 sections
  const section = { label: 'a', peakDb: 0, rmsDb: 0, clipped: 0 };
  const report = (n: number) => ({ fromSec: 0, toSec: 1, peakDb: 0, clipped: 0, sections: Array.from({ length: n }, () => section) });
  expect((await p.r('/api/analysis/x', 'POST', report(257))).status).toBe(400);
  expect((await p.r('/api/analysis/x', 'POST', report(3))).status).toBe(200);
});

test('decisions: versionId capped, and counted as saves', async () => {
  const app = mk({ rateRules: { saves: { limit: 2, windowSec: 600 } } });
  const p = await person(app, 'decide@example.com');
  await p.r('/api/projects', 'POST', { name: 'song', code: 's("bd")' });
  expect((await p.r('/api/projects/song/decisions', 'POST', { proposalId: 'x', status: 'rejected', versionId: 'v'.repeat(101) })).status).toBe(400);
  expect((await p.r('/api/projects/song/decisions', 'POST', { proposalId: 'x', status: 'rejected' })).status).toBe(200);
  const third = await p.r('/api/projects/song/decisions', 'POST', { proposalId: 'x', status: 'rejected' });
  expect(third.status).toBe(429);
  expect(await third.json()).toMatchObject({ code: 'rate_limited' });
});

test('a top-up checkout counts against the billing rate limit', async () => {
  const app = mk({ rateRules: { billing: { limit: 1, windowSec: 600 } } });
  const p = await person(app, 'topup@example.com', 'pro');
  const first = await p.r('/api/billing/topup', 'POST', { pack: '5' });
  expect(first.status).not.toBe(429);
  const second = await p.r('/api/billing/topup', 'POST', { pack: '5' });
  expect(second.status).toBe(429);
});

test('"send to my laptop" queues one email a day and is rate limited', async () => {
  const app = mk({ rateRules: {} });
  const p = await person(app, 'phone@example.com');
  for (let i = 0; i < 5; i++) expect(await (await p.r('/api/desktop-link', 'POST', {})).json()).toEqual({ sent: true });
  const jobs = await kit().db.query(`select count(*)::int as n from jobs where kind = 'send_email' and payload->>'kind' = 'desktop_link'`);
  expect(jobs.rows[0].n).toBe(1);
  for (let i = 0; i < 5; i++) await p.r('/api/desktop-link', 'POST', {});
  const over = await p.r('/api/desktop-link', 'POST', {});
  expect(over.status).toBe(429);
  // The wait runs to the end of the UTC day, so in its last hour the message counts minutes.
  expect((await over.json()).error).toMatch(/^Too many links sent to a computer in a short time\. Wait \d+ (minutes?|hours?) and try again\.$/);
});

test('listening results are rate limited per person', async () => {
  const app = mk({ rateRules: {} });
  const p = await person(app, 'listen@example.com');
  const bodies = Array.from({ length: 300 }, () => p.r('/api/analysis/x', 'POST', { error: 'no' }));
  expect((await Promise.all(bodies)).every((r) => r.status === 200)).toBe(true);
  expect((await p.r('/api/analysis/x', 'POST', { error: 'no' })).status).toBe(429);
});

test('an unexpected error answers a plain message and the request id, never the raw message', async () => {
  const app = mk();
  app.get('/api/boom', () => { throw new Error('connect ECONNREFUSED 10.1.2.3:5432 at /data/files/u1/x.wav'); });
  const p = await person(app, 'boom@example.com');
  const res = await p.r('/api/boom');
  expect(res.status).toBe(500);
  const body = await res.json();
  // the plain message is written for people, so it carries its code (i18n/index.ts codeAnswer)
  expect(body).toEqual({ error: SERVER_ERROR_MESSAGE, code: 'studio.serverError', requestId: res.headers.get('x-request-id') });
  expect(JSON.stringify(body)).not.toContain('10.1.2.3');
});

test('an album palette call is refused while the same person has a reply running', async () => {
  let started!: () => void;
  const running = new Promise<void>((r) => { started = r; });
  const palette = fakeClient([{ tools: [{ name: 'palette', input: { roles: [] } }] }]);
  let n = 0;
  const app = mk({}, {
    routing: false,
    soundNames: async () => ['808_bd', '808_sd'],
    client: () => {
      if (n++ > 0) return palette;
      const c = fakeClient([{ text: 'thinking', fail: 'hang' }]);
      const orig = c.stream.bind(c);
      c.stream = (q: any, o: any) => { const s = orig(q, o); started(); return s; };
      return c;
    },
  });
  const p = await person(app, 'album@example.com', 'pro');
  await p.r('/api/projects', 'POST', { name: 'song', code: 's("bd sd")' });
  const g = await (await p.r('/api/groups', 'POST', { name: 'Night' })).json();
  const chat = p.r('/api/projects/song/chat', 'POST', { code: 's("bd sd")', message: 'more' });
  await running;
  const refused = await p.r(`/api/groups/${g.id}/palette`, 'POST', { description: 'dark trap' });
  expect(refused.status).toBe(409);
  expect((await refused.json()).error).toBe(PALETTE_BUSY_MESSAGE);
  expect(palette.calls).toHaveLength(0);
  await p.r('/api/projects/song/chat/stop', 'POST', {});
  await (await chat).text();
  // once the reply has let go, the palette works again
  expect((await p.r(`/api/groups/${g.id}/palette`, 'POST', { description: 'dark trap' })).status).toBe(200);
});

test('parallel new projects cannot pass the Free project limit together', async () => {
  const app = mk();
  const p = await person(app, 'racer@example.com');
  for (const name of ['one', 'two']) expect((await p.r('/api/projects', 'POST', { name })).status).toBe(200);
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => p.r('/api/projects', 'POST', { name: `extra ${i}` })));
  expect(results.filter((r) => r.status === 200)).toHaveLength(1);
  const dups = await Promise.all(Array.from({ length: 8 }, () => p.r('/api/projects/one/duplicate', 'POST', {})));
  expect(dups.filter((r) => r.status === 200)).toHaveLength(0);
  expect((await kit().db.query('select count(*)::int as n from projects where owner_id = $1 and trashed_at is null', [p.uid])).rows[0].n).toBe(3);
});
