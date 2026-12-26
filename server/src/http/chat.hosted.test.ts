// Hosted chat and AI spend: one reply at a time per person (across projects), the allowance and both
// daily caps re-checked before every model round, the expected cost of rounds in flight reserved against
// the shared caps, the round's output bounded, and errors from the company's Anthropic account.
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { ChatEvent } from '@shawarma/shared';
import type { DevOidc } from '../auth/devOidc';
import { fakeClient, watchSteps, type ScriptedTurn } from '../ai/fake';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { checkAllowance, FREE_AI_MESSAGE, FREE_AI_MESSAGE_NO_TRIAL, GLOBAL_CAP_MESSAGE, TASTE_CAP_MESSAGE, TRIAL_CAP_MESSAGE } from '../billing/allowance';
import { noteTrial } from '../operator/emailHistory';
import { SpendReservations, spendRefusal } from '../billing/spend';
import { turnReserveUsd } from '../ai/usage';
import { HOSTED_MAX_OUTPUT_TOKENS, MODEL, REPLY_LIMIT_MS } from '../config';
import { addUsage, setSubscription } from '../billing/testing';
import { freeWeekOf } from '../billing/plans';
import { useKit } from '../testkit';
import type { HostedDeps } from './hosted';
import { createApp, type AppDeps } from './routes';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });
// these tests set the daily caps through the environment (HostedDeps), so the seeded admin budgets (migration
// 024) are cleared: a missing budget falls back to the environment's cap (billing/budgets.ts)
beforeEach(async () => { await kit().db.query('delete from daily_budgets'); });

const parse = (text: string): ChatEvent[] => text.split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)));
const mk = (over: Partial<HostedDeps> = {}, app: Partial<AppDeps> = {}) => createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, ...over }, app));
type App = ReturnType<typeof mk>;

/** Signs someone in on `plan`, with a project "song"; returns a request helper. */
async function person(app: App, email: string, plan: 'free' | 'trial' | 'pro') {
  const { cookie } = await signIn(app, { email });
  const uid = (await kit().db.query('select id from users where email = $1', [email])).rows[0].id as string;
  const now = new Date();
  const end = new Date(now.getTime() + (plan === 'trial' ? 7 : 30) * 864e5);
  if (plan !== 'free') await setSubscription(kit().db, uid, { plan: 'pro', status: plan === 'trial' ? 'trialing' : 'active', start: new Date(now.getTime() - 60_000), end, ...(plan === 'trial' ? { trialEnd: end } : {}) });
  const r = (url: string, json?: unknown) => app.request(url, {
    method: json === undefined ? 'GET' : 'POST',
    headers: { cookie, ...ORIGIN, 'content-type': 'application/json' },
    ...(json === undefined ? {} : { body: JSON.stringify(json) }),
  });
  for (const name of ['song', 'other']) await r('/api/projects', { name, code: 's("bd sd")' });
  return { uid, r, chat: (id = 'song', extra: object = {}) => r(`/api/projects/${id}/chat`, { code: 's("bd sd")', message: 'more', ...extra }) };
}

// one round costs input_tokens * $4/M at Opus 5.5 (no output, no cache)
const costly = (usd: number): ScriptedTurn['usage'] => ({ input_tokens: Math.round(usd * 250_000), output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });
const edit = (usd: number): ScriptedTurn => ({ tools: [{ name: 'propose_edit', input: { find: '"bd sd"', replace: '"bd sd hh"', reason: 'hats' } }], usage: costly(usd) });
const spent = async (uid: string) => (await kit().db.query('select coalesce(sum(cost_usd), 0)::float8 as s from usage_events where user_id = $1', [uid])).rows[0].s as number;

test('one reply runs per person; others are not affected; Stop frees the person', async () => {
  let release!: () => void;
  const started = new Promise<void>((r) => { release = r; });
  let n = 0;
  const app = mk({}, {
    // the first reply hangs until it is stopped; later ones answer at once
    client: () => {
      if (n++ > 0) return fakeClient([{ text: 'Sure.' }]);
      const c = fakeClient([{ text: 'thinking', fail: 'hang' }]);
      const orig = c.stream.bind(c);
      c.stream = (p: any, o: any) => { const s = orig(p, o); release(); return s; };
      return c;
    },
  });
  const a = await person(app, 'busy@example.com', 'pro');
  const b = await person(app, 'free-to-chat@example.com', 'pro');
  const first = a.chat('song');
  await started;
  // (a second message from the same person takes over: the tests at the end of this file)
  // someone else chats normally meanwhile
  const other = await b.chat('song');
  expect(other.status).toBe(200);
  expect(parse(await other.text()).at(-1)?.type).toBe('done');
  // stopping the first reply frees the person (its usage so far is recorded)
  expect(await (await a.r('/api/projects/song/chat/stop', {})).json()).toEqual({ stopped: true });
  const events = parse(await (await first).text());
  expect(events.at(-1)).toMatchObject({ type: 'done', stopped: true });
  expect(await spent(a.uid)).toBeGreaterThan(0);
  const third = await a.chat('other');
  expect(third.status).toBe(200);
  await third.text();
});

test('the allowance crossed mid-turn stops the turn before the next round, with the edits so far', async () => {
  const app = mk({}, { client: () => fakeClient([edit(2.4), { tools: [{ name: 'check_code', input: {} }] }, { text: 'never' }]) });
  const p = await person(app, 'trial-mid@example.com', 'trial');
  const res = await p.chat();
  expect(res.status).toBe(200);
  const events = parse(await res.text());
  const err = events.find((e) => e.type === 'error') as Extract<ChatEvent, { type: 'error' }>;
  expect(err.code).toBe('allowance');
  expect(err.message).toMatch(/^You've used up your trial's chat use/);
  expect(events.find((e) => e.type === 'proposal')).toMatchObject({ summary: ['hats'] });
  expect(events.at(-1)?.type).toBe('done');
  // one model round ran and was recorded
  expect(await spent(p.uid)).toBeCloseTo(2.4);
  // and the next message is refused before it starts
  expect((await p.chat()).status).toBe(402);
});

test('the trial pool and the global cap stop a turn mid-way too, and alert once', async () => {
  const alerts: string[] = [];
  // the pool holds the first round's worst-case reserve (about $0.65 for Opus), not the second's
  const trialApp = mk({ trialCapUsd: 1 }, { client: () => fakeClient([edit(0.9), { text: 'never' }]), alert: async (l) => { alerts.push(l); } });
  const t = await person(trialApp, 'pool@example.com', 'trial');
  const tEvents = parse(await (await t.chat()).text());
  expect(tEvents.find((e) => e.type === 'error')).toEqual({ type: 'error', message: TRIAL_CAP_MESSAGE, code: 'trial_cap' });

  // the trial's $0.90 above counts toward everyone not paying too
  const globalApp = mk({ globalCapUsd: 1.9 }, { client: () => fakeClient([edit(1), { text: 'never' }]), alert: async (l) => { alerts.push(l); } });
  const g = await person(globalApp, 'global@example.com', 'trial');
  const gEvents = parse(await (await g.chat()).text());
  expect(gEvents.find((e) => e.type === 'error')).toEqual({ type: 'error', message: GLOBAL_CAP_MESSAGE, code: 'global_cap' });
  expect(gEvents.find((e) => e.type === 'proposal')).toBeTruthy();
  expect(alerts.filter((a) => a.includes('budget for the trial'))).toHaveLength(1);
  expect(alerts.filter((a) => a.includes('budget for everyone not paying'))).toHaveLength(1);
});

test('rounds in flight are reserved against the shared caps, not the person\'s own allowance', async () => {
  const db = kit().db;
  const app = mk();
  const a = await person(app, 'res-a@example.com', 'trial');
  const b = await person(app, 'res-b@example.com', 'trial');
  await addUsage(db, a.uid, 0.4, new Date(), { audience: 'trial' });
  const limits = { globalCapUsd: 10, trialCapUsd: 0.5, tasteCapUsd: 1 };
  const reservations = new SpendReservations();
  // nothing in flight: b may start a round expected to cost $0.05
  expect((await spendRefusal(db, limits, b.uid, new Date(), { estimateUsd: 0.05, reservations })).refusal).toBeNull();
  // a's round in flight is expected to cost $0.08: together they would pass the trial pool
  reservations.set(a.uid, 0.08, 'trial');
  expect((await spendRefusal(db, limits, b.uid, new Date(), { estimateUsd: 0.05, reservations })).refusal).toMatchObject({ body: { code: 'trial_cap' } });
  // a person's own reservation does not count against them
  expect((await spendRefusal(db, limits, a.uid, new Date(), { estimateUsd: 0.05, reservations })).refusal).toBeNull();
  reservations.clear(a.uid);
  expect((await spendRefusal(db, limits, b.uid, new Date(), { estimateUsd: 0.05, reservations })).refusal).toBeNull();
  // the global cap likewise
  reservations.set(a.uid, 9.6, null);
  expect((await spendRefusal(db, { globalCapUsd: 10, trialCapUsd: 99, tasteCapUsd: 99 }, b.uid, new Date(), { estimateUsd: 0.05, reservations })).refusal).toMatchObject({ body: { code: 'global_cap' } });
});

test('hosted rounds are bounded at 32k output tokens', async () => {
  const clients: ReturnType<typeof fakeClient>[] = [];
  const app = mk({}, { client: () => { const c = fakeClient([{ text: 'Sure.' }]); clients.push(c); return c; } });
  const p = await person(app, 'bounded@example.com', 'pro');
  await (await p.chat()).text();
  expect(clients[0].calls[0].max_tokens).toBe(32_000);
});

test("the company's key or credit failing: the person sees 'unavailable', the operator gets one alert", async () => {
  const alerts: string[] = [];
  const raw = '400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}';
  const app = mk({}, { client: () => ({ stream: () => { throw new Error(raw); } }), alert: async (l) => { alerts.push(l); } });
  const p = await person(app, 'unlucky@example.com', 'pro');
  for (let i = 0; i < 2; i++) {
    const events = parse(await (await p.chat()).text());
    const err = events.find((e) => e.type === 'error') as Extract<ChatEvent, { type: 'error' }>;
    expect(err.message).toMatch(/^The chat isn't working right now/);
    expect(err.message).not.toMatch(/credit|Anthropic|Settings/);
    expect(err.code).toBeUndefined();
  }
  const sent = alerts.filter((a) => a.startsWith('AI unavailable'));
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatch(/out of credit/);
  expect(sent[0]).toMatch(/credit balance is too low/);
  // the stored chat says the same as the live one
  const chat = (await (await p.r('/api/projects/song')).json()).chat;
  expect(chat.at(-1).text).toMatch(/^\[error\] The chat isn't working right now/);
});

test('shutdown stops running chats (their usage so far is recorded) and refuses new ones', async () => {
  let release!: () => void;
  const started = new Promise<void>((r) => { release = r; });
  const app = mk({}, {
    client: () => {
      const c = fakeClient([{ text: 'x'.repeat(400), fail: 'hang', usage: costly(0.1) }]);
      const orig = c.stream.bind(c);
      c.stream = (p: any, o: any) => { const s = orig(p, o); release(); return s; };
      return c;
    },
  });
  const p = await person(app, 'restart@example.com', 'pro');
  // read as it comes, like a page: an unread stream holds the turn, and the drain then waited out its whole 5 s
  const running = Promise.resolve(p.chat()).then((r) => r.text());
  await started;
  const drained = await app.lifecycle.drain(5000, 0);
  expect(drained).toEqual({ chats: 1, exports: 0 });
  const events = parse(await running);
  expect(events.find((e) => e.type === 'done')).toMatchObject({ type: 'done', stopped: true });
  // then why it stopped, and that it was not counted (fix 7)
  expect(events.at(-1)).toMatchObject({ type: 'error', message: expect.stringMatching(/send it again/) });
  expect(await spent(p.uid)).toBeCloseTo(0.1 + (100 * 20) / 1e6, 4);   // input from message_start, 100 tokens of streamed output
  const late = await p.chat('other');
  expect(late.status).toBe(503);
  expect(await late.json()).toEqual({ error: 'Shawarma is restarting. Try again in a minute.', code: 'restarting' });
});

test('a deploy lets running replies finish first; one it still has to cut is not charged and says to send it again (fix 7)', async () => {
  // a reply that finishes inside the drain's finish window is not cut
  let releaseA!: () => void;
  const startedA = new Promise<void>((r) => { releaseA = r; });
  const finishing = mk({}, {
    client: () => {
      const c = fakeClient([{ ...edit(0.01), delayMs: 300 }, { text: 'Done.', usage: costly(0.01) }]);
      const orig = c.stream.bind(c);
      c.stream = (p: any, o: any) => { const s = orig(p, o); releaseA(); return s; };
      return c;
    },
  });
  const a = await person(finishing, 'deploy-finish@example.com', 'pro');
  const runningA = Promise.resolve(a.chat()).then((r) => r.text());
  await startedA;
  await finishing.lifecycle.drain(5000, 3000);
  const gotA = parse(await runningA);
  expect(gotA.find((e) => e.type === 'proposal')).toMatchObject({ summary: ['hats'] });
  expect(gotA.find((e) => e.type === 'error')).toBeUndefined();

  // a reply still running when the window ends is cut: the company still sees what it cost, the person's allowance
  // does not count it, and the page is told to send it again (the request stays in the chat)
  let releaseB!: () => void;
  const startedB = new Promise<void>((r) => { releaseB = r; });
  const cutting = mk({}, {
    client: () => {
      const c = fakeClient([{ text: 'x'.repeat(400), fail: 'hang', usage: costly(0.1) }]);
      const orig = c.stream.bind(c);
      c.stream = (p: any, o: any) => { const s = orig(p, o); releaseB(); return s; };
      return c;
    },
  });
  const b = await person(cutting, 'deploy-cut@example.com', 'pro');
  const runningB = Promise.resolve(b.chat()).then((r) => r.text());
  await startedB;
  await cutting.lifecycle.drain(5000, 100);
  const gotB = parse(await runningB);
  const err = gotB.find((e) => e.type === 'error') as Extract<ChatEvent, { type: 'error' }> | undefined;
  expect(err?.message).toMatch(/restarted while writing this reply.*not counted.*send it again/i);
  expect(await spent(b.uid)).toBeGreaterThan(0);
  expect((await checkAllowance(kit().db, b.uid)).spentUsd).toBe(0);
  const rows = (await kit().db.query('select forgiven from usage_events where user_id = $1', [b.uid])).rows;
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.every((r) => r.forgiven === true)).toBe(true);
  const chat = (await (await b.r('/api/projects/song')).json()).chat;
  expect(chat.find((e: any) => e.role === 'user')).toMatchObject({ text: 'more' });
  expect(chat.at(-1).text).toMatch(/^\[error\] .*send it again/i);
});

const tasteUsed = async (uid: string) => (await kit().db.query('select free_taste_replies as n from users where id = $1', [uid])).rows[0].n as number;
const status = async (p: { r: (url: string) => Response | Promise<Response> }) => (await (await p.r('/api/billing/status')).json());

test('Free: 5 free replies a week, counted per reply (not per model round), recorded as free; then the trial offer', async () => {
  const app = mk({}, { client: () => fakeClient([edit(0.01), { text: 'Done.', usage: costly(0.01) }]) });
  const p = await person(app, 'taster@example.com', 'free');
  expect(await status(p)).toMatchObject({ plan: 'free', ok: true, freeReplies: { total: 5, left: 5 } });
  for (const left of [4, 3, 2, 1, 0]) {
    const res = await p.chat();
    expect(res.status).toBe(200);
    const events = parse(await res.text());
    expect(events.find((e) => e.type === 'error')).toBeUndefined();
    expect(events.find((e) => e.type === 'proposal')).toBeTruthy();
    expect(await status(p)).toMatchObject({ freeReplies: { total: 5, left } });
  }
  expect(await tasteUsed(p.uid)).toBe(5);
  // several model rounds per reply, every one recorded and marked as a free reply
  const rows = (await kit().db.query('select free_taste, cost_usd::float8 as cost from usage_events where user_id = $1', [p.uid])).rows;
  expect(rows.length).toBeGreaterThan(5);
  expect(rows.every((r) => r.free_taste === true && r.cost > 0)).toBe(true);
  const out = await p.chat();
  expect(out.status).toBe(402);
  expect(await out.json()).toEqual({ error: FREE_AI_MESSAGE, code: 'pro_required', canUpgrade: true });
  expect(await status(p)).toMatchObject({ ok: false, code: 'pro_required', freeReplies: { total: 5, left: 0 } });
});

test('Free: the 5 come back on Monday 00:00 UTC, in the real chat; the shared daily pool still caps them', async () => {
  let clock = new Date();
  const app = mk({ now: () => clock, tasteCapUsd: 1.5 }, { client: () => fakeClient([edit(0.01), { text: 'Done.', usage: costly(0.01) }]) });
  const p = await person(app, 'weekly-taster@example.com', 'free');
  const monday = freeWeekOf(clock).end;
  for (let i = 0; i < 5; i++) await (await p.chat()).text();
  expect(await status(p)).toMatchObject({ ok: false, code: 'pro_required', freeReplies: { total: 5, left: 0, renewsAt: monday.toISOString() } });
  expect((await p.chat()).status).toBe(402);
  // the last second of the week: still nothing
  clock = new Date(monday.getTime() - 1000);
  expect((await p.chat()).status).toBe(402);
  // Monday: 5 again, and a reply uses one of the new week's
  clock = monday;
  expect(await status(p)).toMatchObject({ ok: true, freeReplies: { total: 5, left: 5, renewsAt: new Date(monday.getTime() + 7 * 864e5).toISOString() } });
  const res = await p.chat();
  expect(res.status).toBe(200);
  expect(parse(await res.text()).find((e) => e.type === 'proposal')).toBeTruthy();
  expect(await status(p)).toMatchObject({ ok: true, freeReplies: { total: 5, left: 4 } });
  expect(await tasteUsed(p.uid)).toBe(1);
  // the renewal does not go around the pool everyone's free replies share: with the day's pool spent, the 4 left wait
  const other = await person(app, 'weekly-pool@example.com', 'free');
  await addUsage(kit().db, other.uid, 1.5, clock, { freeTaste: true });
  const capped = await p.chat();
  expect(capped.status).toBe(429);
  expect(await capped.json()).toEqual({ error: TASTE_CAP_MESSAGE, code: 'taste_cap', canUpgrade: true });
  expect(await status(p)).toMatchObject({ ok: true, freeReplies: { left: 4 }, paused: { code: 'taste_cap' } });
  expect(await tasteUsed(p.uid)).toBe(1);
});

test('Free at 4 of 5: two replies sent at the same moment never give two changes', async () => {
  const proposals = async (x: { r: (url: string) => Response | Promise<Response> }, id: string) => ((await (await x.r(`/api/projects/${id}`)).json()).chat as { role: string }[]).filter((m) => m.role === 'proposal').length;
  const app = mk({}, { client: () => fakeClient([edit(0.01), { text: 'Done.', usage: costly(0.01) }]) });
  // in two tracks: the second waits its turn (409), it does not run beside the first
  const a = await person(app, 'parallel-a@example.com', 'free');
  await kit().db.query('update users set free_taste_replies = 4 where id = $1', [a.uid]);
  const [x, y] = await Promise.all([a.chat('song'), a.chat('other')]);
  expect([x.status, y.status].sort()).toEqual([200, 409]);
  await Promise.all([x.text(), y.text()]);
  expect(await tasteUsed(a.uid)).toBe(5);
  expect(await proposals(a, 'song') + await proposals(a, 'other')).toBe(1);
  expect((await a.chat('other')).status).toBe(402);
  // in one track (two tabs, a double tap): one reply, or the second takes over the first; never 2 whole changes for 1 left
  const b = await person(app, 'parallel-b@example.com', 'free');
  await kit().db.query('update users set free_taste_replies = 4 where id = $1', [b.uid]);
  const both = await Promise.all([b.chat('song', { message: 'one' }), b.chat('song', { message: 'two' })]);
  const events = await Promise.all(both.map(async (r) => (r.status === 200 ? parse(await r.text()) : [])));
  const whole = events.filter((ev) => ev.some((e) => e.type === 'proposal' && !e.partial)).length;
  expect(whole).toBeLessThanOrEqual(1);
  expect(await tasteUsed(b.uid)).toBeLessThanOrEqual(5);
  for (let i = 0; i < 200 && (await (await b.r('/api/projects/song/chat/status')).json()).running; i++) await new Promise((r) => setTimeout(r, 25));
  if (await tasteUsed(b.uid) === 5) expect((await b.chat('song')).status).toBe(402);
});

test('Free: a reply that never reached the model is not counted; Think deeper is not part of the free replies', async () => {
  const app = mk({}, { client: () => ({ stream: () => { throw new Error('500 {"type":"error","error":{"type":"api_error","message":"boom"}}'); } }) });
  const p = await person(app, 'unlucky-taster@example.com', 'free');
  await (await p.chat()).text();
  expect(await tasteUsed(p.uid)).toBe(0);
  const deep = await p.chat('song', { deep: true });
  expect(deep.status).toBe(402);
  expect(await deep.json()).toMatchObject({ code: 'upgrade_required', canUpgrade: true, error: expect.stringMatching(/^Careful mode is part of Pro/) });
  expect(await tasteUsed(p.uid)).toBe(0);
  expect((await (await p.r('/api/me')).json())).toMatchObject({ plan: 'free', limits: { thinkDeeper: false } });
});

test('Free: a reply cut by a restart is always free, also with a partial change (the person cannot cause a restart, and may find it "Not kept."); a failed reply is free only when it handed no change over; a reply finished with the page gone costs one (r1-land)', async () => {
  const proposals = async (x: { r: (url: string) => Response | Promise<Response> }) => ((await (await x.r('/api/projects/song')).json()).chat as { role: string }[]).filter((m) => m.role === 'proposal');
  // fails part-way, after a round that cost money, with nothing to hand over
  const failing = mk({}, { client: () => fakeClient([{ text: 'half', fail: 'error', usage: costly(0.01) }]) });
  const a = await person(failing, 'cut-taster@example.com', 'free');
  const events = parse(await (await a.chat()).text());
  expect(events.some((e) => e.type === 'error')).toBe(true);
  expect(events.some((e) => e.type === 'proposal')).toBe(false);
  expect(await spent(a.uid)).toBeGreaterThan(0);   // it cost money
  expect(await tasteUsed(a.uid)).toBe(0);          // and no free change
  expect(await status(a)).toMatchObject({ freeReplies: { total: 5, left: 5 } });

  // fails after an edit: the change is handed over all the same (the app keeps it), so it is one free change. Free
  // only when nothing arrived: a free account could otherwise get changes without end
  const failingLate = mk({}, { client: () => fakeClient([edit(0.01), { text: 'half', fail: 'error', usage: costly(0.01) }]) });
  const a2 = await person(failingLate, 'late-fail-taster@example.com', 'free');
  const events2 = parse(await (await a2.chat()).text());
  expect(events2.some((e) => e.type === 'error')).toBe(true);
  expect(events2.some((e) => e.type === 'proposal')).toBe(true);
  expect(await proposals(a2)).toHaveLength(1);
  expect(await tasteUsed(a2.uid)).toBe(1);
  expect(await status(a2)).toMatchObject({ freeReplies: { total: 5, left: 4 } });

  // cut by a restart (deploy) part-way: `first` rounds run, then one hangs until the restart stops it
  const cutByRestart = async (email: string, first: ScriptedTurn[]) => {
    let release!: () => void;
    const started = new Promise<void>((r) => { release = r; });
    let n = 0;
    const restarting = mk({}, {
      client: () => {
        const c = fakeClient([...first, { text: 'x'.repeat(400), fail: 'hang', usage: costly(0.01) }]);
        const orig = c.stream.bind(c);
        c.stream = (p: any, o: any) => { const s = orig(p, o); if (++n > first.length) release(); return s; };
        return c;
      },
    });
    const b = await person(restarting, email, 'free');
    // the page reads the reply as it comes, as a real one does: a stream nobody reads holds the turn on its next write,
    // and the restart's drain then waited out all of its 5 s (twice per run: 10 of this test's 11 s, 17 s on CI)
    const running = Promise.resolve(b.chat()).then((r) => r.text());
    await started;
    await restarting.lifecycle.drain(5000, 0);
    const got = parse(await running);
    expect(await spent(b.uid)).toBeGreaterThan(0);
    return { b, got };
  };
  // before any edit: nothing arrived, no free change
  const early = await cutByRestart('restart-taster@example.com', []);
  expect(await proposals(early.b)).toHaveLength(0);
  expect(await tasteUsed(early.b.uid)).toBe(0);
  // after an edit: the edits so far are handed over as a partial change, and it is still free. The person did not
  // cause the restart, and a partial change found on return is not kept by itself ("Not kept.")
  const late = await cutByRestart('restart-late-taster@example.com', [edit(0.01)]);
  expect(late.got.find((e) => e.type === 'proposal')).toMatchObject({ partial: true });
  expect(await proposals(late.b)).toHaveLength(1);
  expect(await tasteUsed(late.b.uid)).toBe(0);
  expect(await status(late.b)).toMatchObject({ freeReplies: { total: 5, left: 5 } });

  // the page goes away mid-reply: the reply is finished for the person, so it is one free change
  let go!: () => void;
  const gate = new Promise<void>((r) => { go = r; });
  let n = 0;
  const leaving = mk({}, {
    client: () => {
      const c = fakeClient([edit(0.01), { text: 'Done.', usage: costly(0.01) }]);
      const orig = c.stream.bind(c);
      c.stream = (p: any, o: any) => { const s = orig(p, o); const fm = s.finalMessage; if (++n === 2) s.finalMessage = async () => { await gate; return fm(); }; return s; };
      return c;
    },
  });
  const c = await person(leaving, 'asleep-taster@example.com', 'free');
  const res = await c.chat();
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  while (!parse(buf).some((e) => e.type === 'proposal_partial')) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value); }
  await reader.cancel();
  go();
  for (let i = 0; i < 200 && (await (await c.r('/api/projects/song/chat/status')).json()).running; i++) await new Promise((r) => setTimeout(r, 25));
  // stored with the mark that lets the app keep it by itself on return
  expect((await (await c.r('/api/projects/song')).json()).chat.at(-1)).toMatchObject({ role: 'proposal', summary: ['hats'], lands: true, at: expect.any(String) });
  expect(await tasteUsed(c.uid)).toBe(1);
});

test('the free replies share a daily pool: once spent, Free gets the trial offer for today; trials and Pro are not affected', async () => {
  const alerts: string[] = [];
  // the pool holds one round's ceiling (an Opus round reserves about $0.67 while it runs) and a bit more
  const app = mk({ tasteCapUsd: 1.5 }, { client: () => fakeClient([edit(0.95), { text: 'Done.' }]), alert: async (l) => { alerts.push(l); } });
  const a = await person(app, 'pool-a@example.com', 'free');
  const b = await person(app, 'pool-b@example.com', 'free');
  const t = await person(app, 'pool-trial@example.com', 'trial');
  // someone else's free replies spent most of the pool today
  await addUsage(kit().db, b.uid, 0.6, new Date(), { freeTaste: true });
  // a's reply starts under the pool and is stopped before its next round, once the pool is spent
  const first = parse(await (await a.chat()).text());
  expect(first.find((e) => e.type === 'error')).toEqual({ type: 'error', message: TASTE_CAP_MESSAGE, code: 'taste_cap', canUpgrade: true });
  expect(await tasteUsed(a.uid)).toBe(1);   // it cost money, so it counts
  const refused = await a.chat();
  expect(refused.status).toBe(429);
  expect(await refused.json()).toEqual({ error: TASTE_CAP_MESSAGE, code: 'taste_cap', canUpgrade: true });
  // no word about other people's tries: it reads as this person's own free replies for the day
  expect(TASTE_CAP_MESSAGE).toBe("You've used today's free changes. Start the 7-day free trial to keep going, or come back tomorrow.");
  expect(await tasteUsed(a.uid)).toBe(1);
  // the status says so before the next message (the app shows it instead of the composer); /api/me too
  const paused = { code: 'taste_cap', message: TASTE_CAP_MESSAGE, canUpgrade: true };
  expect(await status(a)).toMatchObject({ ok: true, freeReplies: { total: 5, left: 4 }, paused });
  expect(await status(b)).toMatchObject({ ok: true, paused });
  expect((await (await a.r('/api/me')).json()).billing).toMatchObject({ paused });
  expect(await status(t)).not.toHaveProperty('paused');
  // the refusal before a turn is counted in the admin's cap hits
  expect((await kit().db.query("select count(*)::int as n from cap_hits where user_id = $1 and kind = 'taste_cap'", [a.uid])).rows[0].n).toBe(1);
  const trial = await t.chat();
  expect(trial.status).toBe(200);
  await trial.text();
  expect(alerts.filter((l) => l.includes("budget for Free's free replies"))).toHaveLength(1);
});

test('a turn that cannot afford one round is refused before it starts: the same worst-case reserve as each round', async () => {
  let calls = 0;
  const app = mk({ tasteCapUsd: 1 }, { client: () => { calls++; return fakeClient([{ text: 'Done.' }]); } });
  const a = await person(app, 'floor-a@example.com', 'free');
  const b = await person(app, 'floor-b@example.com', 'free');
  // $0.40 left in the pool: less than one Opus round's ceiling (about $0.64 of output alone)
  await addUsage(kit().db, b.uid, 0.6, new Date(), { freeTaste: true });
  const res = await a.chat();
  expect(res.status).toBe(429);
  expect(await res.json()).toEqual({ error: TASTE_CAP_MESSAGE, code: 'taste_cap', canUpgrade: true });
  expect(calls).toBe(0);
  expect(await tasteUsed(a.uid)).toBe(0);
});

test('the global cap: paying Pro is exempt (its allowance bounds it); the trial and the free replies are not', async () => {
  const app = mk({ globalCapUsd: 1 });
  const payer = await person(app, 'global-payer@example.com', 'pro');
  const trier = await person(app, 'global-trier@example.com', 'trial');
  const taster = await person(app, 'global-taster@example.com', 'free');
  await addUsage(kit().db, payer.uid, 1, new Date());
  const pro = await payer.chat();
  expect(pro.status).toBe(200);
  expect(parse(await pro.text()).find((e) => e.type === 'error')).toBeUndefined();
  for (const who of [trier, taster]) {
    const res = await who.chat();
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: GLOBAL_CAP_MESSAGE, code: 'global_cap' });
  }
  expect(await tasteUsed(taster.uid)).toBe(0);
  // Pro comped by the operator is not paying, but it has its own daily pool (spend.comp.test.ts), so the shared
  // backstop being spent does not stop it
  await kit().db.query("insert into plan_overrides (user_id, until, created_by) values ($1, now() + interval '30 days', 'op@example.com')", [taster.uid]);
  const comped = await taster.chat();
  expect(comped.status).toBe(200);
  await comped.text();
});

test('Free after a trial (this account or an earlier one with the address): Pro, not a second trial, is offered', async () => {
  const app = mk();
  const p = await person(app, 'comeback@example.com', 'free');
  expect(await status(p)).toMatchObject({ plan: 'free', trialUsed: false });
  await noteTrial(kit().db, p.uid, new Date());
  await kit().db.query('update users set free_taste_replies = 5 where id = $1', [p.uid]);
  expect(await status(p)).toMatchObject({ plan: 'free', ok: false, trialUsed: true, message: FREE_AI_MESSAGE_NO_TRIAL });
  const out = await p.chat();
  expect(out.status).toBe(402);
  expect(await out.json()).toEqual({ error: FREE_AI_MESSAGE_NO_TRIAL, code: 'pro_required', canUpgrade: true });
  expect(FREE_AI_MESSAGE_NO_TRIAL).not.toMatch(/trial/i);
});

// A new message from the same person now takes over: the old reply stops (keeping what it had) and this one runs.
// `holdAbortMs`: the hanging reply lets go only that long after it is told to stop, so messages sent together all
// meet it still running, however long each takes to reach that point on a busy machine
function hangingFirst({ holdAbortMs = 0 } = {}) {
  let started!: () => void;
  const first = new Promise<void>((r) => { started = r; });
  let n = 0;
  const client = () => {
    if (n++ > 0) return fakeClient([{ text: 'Sure.' }]);
    const c = fakeClient([{ text: 'thinking', fail: 'hang' }]);
    const orig = c.stream.bind(c);
    c.stream = (p: any, o: any) => {
      let opts = o;
      if (holdAbortMs && o?.signal) {
        const late = new AbortController();
        o.signal.addEventListener('abort', () => { setTimeout(() => late.abort(), holdAbortMs); }, { once: true });
        opts = { ...o, signal: late.signal };
      }
      const s = orig(p, opts); started(); return s;
    };
    return c;
  };
  return { first, client };
}

test('a new message takes over a reply still running in the same song (a page that left mid-reply)', async () => {
  const h = hangingFirst();
  const app = mk({}, { client: h.client });
  const a = await person(app, 'left-the-page@example.com', 'pro');
  const old = a.chat('song');   // the page that left: nobody reads this stream any more
  await h.first;
  const again = await a.chat('song', { message: 'and now?' });
  expect(again.status).toBe(200);
  expect(parse(await again.text()).at(-1)?.type).toBe('done');
  // the old reply was stopped, not left running, and its cost so far is recorded
  expect(parse(await (await old).text()).at(-1)).toMatchObject({ type: 'done', stopped: true });
  expect(await spent(a.uid)).toBeGreaterThan(0);
  // the chat keeps both messages, in order
  const { chat } = await (await a.r('/api/projects/song')).json() as { chat: { role: string; text?: string }[] };
  expect(chat.filter((m) => m.role === 'user').map((m) => m.text)).toEqual(['more', 'and now?']);
});

test('another song waits its turn: the reply still working is never cut off; takeover stops it on request', async () => {
  const h = hangingFirst();
  const app = mk({}, { client: h.client });
  const a = await person(app, 'left-for-other@example.com', 'pro');
  const old = a.chat('song');
  await h.first;
  const waiting = await a.chat('other');
  expect(waiting.status).toBe(409);
  expect(await waiting.json()).toMatchObject({ code: 'other_song_busy', song: 'song' });
  // the person is never locked out by a reply they left: after a while the app offers to stop it
  const other = await a.chat('other', { takeover: true });
  expect(other.status).toBe(200);
  expect(parse(await other.text()).at(-1)?.type).toBe('done');
  expect(parse(await (await old).text()).at(-1)).toMatchObject({ type: 'done', stopped: true });
});

test('two messages at once: one runs, the other is refused plainly (never two replies for one person)', async () => {
  // without the hold, the second message could arrive after the first had taken over and take over in turn (by design:
  // a second tab), so both answered 200 on a slow machine (deploy test run)
  const h = hangingFirst({ holdAbortMs: 1500 });
  const app = mk({}, { client: h.client });
  const a = await person(app, 'double@example.com', 'pro');
  const old = a.chat('song');
  await h.first;
  const [x, y] = await Promise.all([a.chat('song', { message: 'one' }), a.chat('song', { message: 'two' })]);
  expect([x.status, y.status].sort()).toEqual([200, 409]);
  await Promise.all([x.text(), y.text(), (await old).text()]);
});

// Like Claude Code: it is added to the running reply and read at the next step (`steered` names it), kept in the
// chat where it was read.
function gatedClient(script: ScriptedTurn[]) {
  let open!: () => void;
  const gate = new Promise<void>((r) => { open = r; });
  let waiting!: () => void;
  const atGate = new Promise<void>((r) => { waiting = r; });
  const c = fakeClient(script);
  const orig = c.stream.bind(c);
  let first = true;
  c.stream = (p: any, o: any) => {
    const s = orig(p, o) as any;
    if (first) {
      first = false;
      const fm = s.finalMessage;
      s.finalMessage = async () => { waiting(); await gate; return fm(); };
    }
    return s;
  };
  return { client: c, open, atGate };
}

test('a message added mid-reply is read at the next step, answered in the same reply, and kept in the chat', async () => {
  const g = gatedClient([{ tools: [{ name: 'check_code', input: {} }] }, { text: 'Clap added, and slower too.' }]);
  const app = mk({}, { client: () => g.client });
  const a = await person(app, 'steer@example.com', 'pro');
  const reply = a.chat('song', { message: 'add a clap' });
  await g.atGate;
  expect(await (await a.r('/api/projects/song/chat/steer', { id: 'q1', text: 'and make it slower' })).json()).toEqual({ accepted: true });
  g.open();
  const events = parse(await (await reply).text());
  expect(events).toContainEqual({ type: 'steered', ids: ['q1'] });
  // the model read it after the tool step, in the same reply
  expect(JSON.stringify(g.client.calls[1].messages.at(-1))).toContain('and make it slower');
  expect(g.client.calls).toHaveLength(2);
  const { chat } = await (await a.r('/api/projects/song')).json() as { chat: { role: string; text?: string }[] };
  expect(chat.map((m) => `${m.role}:${m.text ?? ''}`)).toEqual(['user:add a clap', 'user:and make it slower', 'assistant:Clap added, and slower too.']);
});

test('a message added as the reply was finishing is still answered in that reply', async () => {
  const g = gatedClient([{ text: 'Done.' }, { text: 'Slower now too.' }]);
  const app = mk({}, { client: () => g.client });
  const a = await person(app, 'steer-late@example.com', 'pro');
  const reply = a.chat('song', { message: 'add a clap' });
  await g.atGate;
  await a.r('/api/projects/song/chat/steer', { id: 'q2', text: 'and slower' });
  g.open();
  const events = parse(await (await reply).text());
  expect(events).toContainEqual({ type: 'steered', ids: ['q2'] });
  expect(g.client.calls).toHaveLength(2);
  expect(events.filter((e) => e.type === 'text').map((e) => (e as { delta: string }).delta).join('')).toContain('Slower now too.');
});

test('with no reply running a message is not taken (the app sends it as its own); bad ones are refused', async () => {
  const app = mk({}, { client: () => fakeClient([{ text: 'ok' }]) });
  const a = await person(app, 'steer-idle@example.com', 'pro');
  expect(await (await a.r('/api/projects/song/chat/steer', { id: 'q3', text: 'hello' })).json()).toEqual({ accepted: false });
  expect((await a.r('/api/projects/song/chat/steer', { id: 'bad id!', text: 'x' })).status).toBe(400);
  expect((await a.r('/api/projects/song/chat/steer', { id: 'q4', text: '   ' })).status).toBe(400);
});

test('a message added mid-reply can be taken back until the reply reads it', async () => {
  const g = gatedClient([{ tools: [{ name: 'check_code', input: {} }] }, { text: 'Done.' }]);
  const app = mk({}, { client: () => g.client });
  const a = await person(app, 'unsteer@example.com', 'pro');
  const reply = a.chat('song', { message: 'add a clap' });
  await g.atGate;
  await a.r('/api/projects/song/chat/steer', { id: 'q5', text: 'oops, wrong song' });
  expect(await (await a.r('/api/projects/song/chat/unsteer', { id: 'q5' })).json()).toEqual({ removed: true });
  g.open();
  const events = parse(await (await reply).text());
  expect(events.some((e) => e.type === 'steered')).toBe(false);
  expect(JSON.stringify(g.client.calls[1].messages)).not.toContain('wrong song');
  expect(await (await a.r('/api/projects/song/chat/unsteer', { id: 'q5' })).json()).toEqual({ removed: false });
});

test('a sound the person asked for that the library lacks is logged for the admin view and the loop (no chat text)', async () => {
  const app = mk({}, { client: () => fakeClient([
    { tools: [{ name: 'note_missing_sound', input: { sound: 'Oud', kind: 'sound', used_instead: 'gm_sitar' } }] },
    { text: 'An oud-like line on a sitar.' },
  ]) });
  const p = await person(app, 'gap@example.com', 'pro');
  await (await p.chat()).text();
  const rows = (await kit().db.query('select user_id, project_id is not null as has_song, sound, kind, used_instead from sound_gaps')).rows;
  expect(rows).toEqual([{ user_id: p.uid, has_song: true, sound: 'oud', kind: 'sound', used_instead: 'gm_sitar' }]);
});

test('a reply that runs too long is ended by the server, watched or not: the lock and the reserve are free, it costs no free change, the chat says so', async () => {
  expect(REPLY_LIMIT_MS).toBe(5 * 60_000);
  // the free pool has room for one reply's first round, not for two at once
  const reserve = turnReserveUsd(MODEL, HOSTED_MAX_OUTPUT_TOKENS, 'more');
  let started!: () => void;
  const first = new Promise<void>((r) => { started = r; });
  let n = 0;
  const app = mk({ tasteCapUsd: reserve * 1.5 }, {
    replyLimitMs: 1500,
    client: () => {
      if (n++ > 0) return fakeClient([edit(0.001), { text: 'Done.', usage: costly(0.001) }]);
      const c = fakeClient([{ text: 'thinking', fail: 'hang', usage: costly(0.001) }]);
      const orig = c.stream.bind(c);
      c.stream = (p: any, o: any) => { const st = orig(p, o); started(); return st; };
      return c;
    },
  });
  const a = await person(app, 'stuck-reply@example.com', 'free');
  const b = await person(app, 'someone-else@example.com', 'free');
  const running = async (x: typeof a) => (await (await x.r('/api/projects/song/chat/status')).json()).running as boolean;
  try {
    // the model call hangs, and the page goes away: nobody is left to press Stop
    const res = await a.chat();
    await first;
    await res.body!.cancel();
    expect(await running(a)).toBe(true);
    // while it hangs it holds its reserve against the pool (someone else's reply cannot start) and the person's one reply
    expect(await (await b.chat()).json()).toMatchObject({ code: 'taste_cap' });
    // the limit passes: the server ends it
    await expect.poll(() => running(a), { timeout: 8000, interval: 100 }).toBe(false);
    const { chat } = await (await a.r('/api/projects/song')).json() as { chat: { role: string; text?: string }[] };
    // what the page finds: the words it had, then the plain sentence of a failed reply
    expect(chat.map((m) => m.role)).toEqual(['user', 'assistant', 'assistant']);
    expect(chat.at(-1)!.text).toBe('[error] Shawarma ran into a problem. Send again in a moment.');
    // no change was handed over: it costs no free change, though its round is paid for
    expect(await tasteUsed(a.uid)).toBe(0);
    expect(await status(a)).toMatchObject({ freeReplies: { total: 5, left: 5 } });
    // the reserve is back in the pool: someone else's reply runs
    const other = await b.chat();
    expect(other.status).toBe(200);
    expect(parse(await other.text()).at(-1)).toMatchObject({ type: 'done' });
    // and the lock is free: the person's next message is accepted and answered (no takeover needed, nothing is held)
    const next = await a.chat('song', { message: 'again' });
    expect(next.status).toBe(200);
    const events = parse(await next.text());
    expect(events.some((e) => e.type === 'proposal')).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: 'done' });
  } finally {
    await a.r('/api/projects/song/chat/stop', {});   // never leave a reply hanging behind a failed test
  }
});

test('a watched reply that runs too long ends the same way: the error comes down the stream, then the end', async () => {
  // The limit is wide (10 s) so that the first round (an edit, checked by the check service) is always over before it,
  // even while other suites load this machine and on a slow CI runner: the
  // test is about what the limit does, so it asserts the order of what happened (the edit round, the hang, the limit's
  // error, the edit handed over, the end), never an upper bound on time.
  const LIMIT = 10_000;
  const seen: string[] = [];
  const app = mk({}, {
    replyLimitMs: LIMIT,
    client: () => {
      const c = fakeClient([edit(0.001), { text: 'half', fail: 'hang', usage: costly(0.001) }]);
      const orig = c.stream.bind(c);
      let round = 0;
      c.stream = (p: any, o: any) => { seen.push(++round === 1 ? 'edit round' : 'hanging round'); return orig(p, o); };
      return c;
    },
  });
  const a = await person(app, 'watching@example.com', 'free');
  const t0 = Date.now();
  const events = parse(await (await a.chat()).text());
  // nobody pressed Stop: the server's limit ended it, so not before the limit
  expect(Date.now() - t0).toBeGreaterThanOrEqual(LIMIT - 50);
  expect(seen).toEqual(['edit round', 'hanging round']);
  const at = (type: string) => events.findIndex((e) => e.type === type);
  // the limit's error, then the edit so far handed over (a partial proposal, as an aborted turn hands it), then the end
  expect(at('error')).toBeGreaterThanOrEqual(0);
  expect(at('error')).toBeLessThan(at('proposal'));
  expect(at('proposal')).toBe(events.length - 2);
  expect(events.find((e) => e.type === 'error')).toMatchObject({ message: 'Shawarma ran into a problem. Send again in a moment.' });
  expect(events.at(-1)).toMatchObject({ type: 'done' });
  // its edit so far is handed over (the app keeps it), so by the rule of a failed reply it is one free change
  expect(events.find((e) => e.type === 'proposal')).toMatchObject({ partial: true });
  expect(await tasteUsed(a.uid)).toBe(1);
  expect((await (await a.r('/api/projects/song/chat/status')).json()).running).toBe(false);
}, 60_000);

test('a board request: the scene-board note reaches the model only with the app\'s explicit intent, and it is one counted reply', async () => {
  const clients: ReturnType<typeof fakeClient>[] = [];
  const app = mk({}, { client: () => { const c = fakeClient([edit(0.01), { tools: [{ name: 'check_code', input: {} }], usage: costly(0.01) }, { text: 'Five scenes.', usage: costly(0.01) }]); clients.push(c); return c; } });
  const p = await person(app, 'gamemaster@example.com', 'free');
  const firstTurn = (c: ReturnType<typeof fakeClient>) => JSON.stringify(c.calls[0].messages.at(-1));
  // free text that only sounds like a board is an ordinary request
  const plain = await p.chat('song', { message: 'music for our Friday game: tavern, travel, fight, boss, rest' });
  expect(plain.status).toBe(200);
  await plain.text();
  expect(firstTurn(clients.at(-1)!)).not.toMatch(/SCENE BOARD/);
  expect(await status(p)).toMatchObject({ freeReplies: { total: 5, left: 4 } });
  // the app says it is a board: the same request with the note, one reply (three model rounds), one free change
  const before = clients.length;
  const board = await p.chat('song', { message: 'music for our Friday game: tavern, travel, fight, boss, rest', intent: 'board' });
  expect(board.status).toBe(200);
  const events = parse(await board.text());
  expect(events.find((e) => e.type === 'error')).toBeUndefined();
  expect(events.find((e) => e.type === 'proposal')).toBeTruthy();
  const turn = firstTurn(clients[before]);
  expect(turn).toMatch(/SCENE BOARD/);
  expect(turn).toMatch(/scene: Name/);
  expect(turn).toMatch(/REQUEST:\\nmusic for our Friday game/);
  expect(clients[before].calls.length).toBe(3);
  expect(await status(p)).toMatchObject({ freeReplies: { total: 5, left: 3 } });
  expect(await tasteUsed(p.uid)).toBe(2);
  // the chat keeps the person's own words, not the note
  const { chat } = await (await p.r('/api/projects/song')).json() as { chat: { role: string; text?: string }[] };
  expect(chat.filter((m) => m.role === 'user').map((m) => m.text)).toEqual(Array(2).fill('music for our Friday game: tavern, travel, fight, boss, rest'));
  expect(JSON.stringify(chat)).not.toMatch(/SCENE BOARD/);
  // an unknown intent is refused, not guessed
  expect((await p.chat('song', { intent: 'party' })).status).toBe(400);
  // a new track's first request gets a groove idea to start from (a regional beat or a drum machine); a board's
  // first request does not (the one account that came back made game music and found it "too Arabic for the scene")
  expect(firstTurn(clients[0])).toMatch(/GROOVE IDEA/);
  const q = await person(app, 'gamemaster2@example.com', 'pro');
  let n = clients.length;
  await (await q.chat('song', { message: 'tavern, fight', intent: 'board' })).text();
  expect(firstTurn(clients[n])).toMatch(/SCENE BOARD/);
  expect(firstTurn(clients[n])).not.toMatch(/GROOVE IDEA/);
  // /board typed in the chat is the same request (the note once, in the request itself)
  n = clients.length;
  await (await q.chat('other', { message: '/board tavern, fight' })).text();
  expect(firstTurn(clients[n]).split('SCENE BOARD')).toHaveLength(2);
  expect(firstTurn(clients[n])).not.toMatch(/GROOVE IDEA/);
  expect(firstTurn(clients[n])).toMatch(/REQUEST:\\nMake this track a set of looping scenes for a game table: tavern, fight/);
});

// First sound fast: the starter and the steps are free and change nothing about what a reply costs.
test('Free with a starter and steps: a kept reply is one free change; a reply that breaks after a step played hands nothing over and costs none', async () => {
  const taste = async (uid: string) => Number((await kit().db.query('select free_taste_replies as n from users where id = $1', [uid])).rows[0].n);
  const usageRows = async (uid: string) => Number((await kit().db.query('select count(*)::int as n from usage_events where user_id = $1', [uid])).rows[0].n);
  let script: ScriptedTurn[] = [];
  const app = mk({}, { client: () => fakeClient(script) });
  const p = await person(app, 'fast-free@example.com', 'free');
  // a whole reply: the starter first (no model call for it), two steps, the change
  // (the model waits for the steps the page gets, never a fixed time: a step's check takes what the machine needs)
  const w1 = watchSteps();
  script = [
    { afterBlock: (n) => (n === 1 ? w1.stepsSent(1)() : undefined), tools: [
      { name: 'propose_edit', input: { find: '"bd sd"', replace: '"bd sd hh"', reason: 'hats' } },
      { name: 'propose_edit', input: { find: '"bd sd hh"', replace: '"bd sd hh cp"', reason: 'a clap' } },
    ] },
    { tools: [{ name: 'check_code', input: {} }] },
    { text: 'Done.', before: w1.stepsSent(2) },
  ];
  const whole = parse(await w1.read(p.chat('song', { message: 'lofi beat', starter: true, steps: true })));
  expect(whole[0]).toMatchObject({ type: 'starter', id: 'lofi' });
  expect(whole.filter((e) => e.type === 'step')).toHaveLength(2);
  expect(whole.some((e) => e.type === 'proposal')).toBe(true);
  expect(await taste(p.uid)).toBe(1);
  // the model was asked three times (the edits, its check, the words): the starter and the steps' checks are no model calls
  expect(await usageRows(p.uid)).toBe(3);
  // a reply that breaks after its first edit was sent as a step: no change, no free change used
  const w2 = watchSteps();
  script = [{ afterBlock: w2.stepsSent(1), breakAfterBlocks: 1, tools: [
    { name: 'propose_edit', input: { find: '"bd sd"', replace: '"bd sd hh"', reason: 'hats' } },
    { name: 'propose_edit', input: { find: '"bd sd hh"', replace: '"bd sd hh cp"', reason: 'a clap' } },
  ] }];
  const cut = parse(await w2.read(p.chat('other', { message: 'house beat', starter: true, steps: true })));
  expect(cut[0]).toMatchObject({ type: 'starter', id: 'house' });
  expect(cut.filter((e) => e.type === 'step')).toHaveLength(1);
  expect(cut.some((e) => e.type === 'proposal')).toBe(false);
  expect(cut.some((e) => e.type === 'error')).toBe(true);
  expect(await taste(p.uid)).toBe(1);
});

// It gets the starter and its steps like any new track's first request, the scene-board note still goes with it, and
// it is one counted reply
test('a board\'s first request with a starter and steps: the starter first, the steps, the change; the board note; one free change', async () => {
  const clients: ReturnType<typeof fakeClient>[] = [];
  const set = 'setcpm(60)\nconst a = s("bd sd")\nconst b = s("hh*8")\narrange(\n  [4, a],   // scene: Tavern\n  [4, b],   // scene: Fight\n)\n';
  const w = watchSteps();
  const app = mk({}, { client: () => { const c = fakeClient([
    { tools: [{ name: 'propose_edit', input: { from: 0, to: 0, replace: set, reason: 'two scenes' } }] },
    { tools: [{ name: 'check_code', input: {} }] },
    { text: 'Two scenes.', before: w.stepsSent(1) },
  ]); clients.push(c); return c; } });
  const p = await person(app, 'board-fast@example.com', 'free');
  const res = await p.chat('song', { message: 'music for our Friday game: tavern, fight', intent: 'board', starter: true, steps: true });
  expect(res.status).toBe(200);
  const events = parse(await w.read(res));
  expect(events[0]).toMatchObject({ type: 'starter' });
  const steps = events.filter((e) => e.type === 'step');
  expect(steps.length).toBeGreaterThanOrEqual(1);
  const proposal = events.find((e) => e.type === 'proposal') as Extract<ChatEvent, { type: 'proposal' }>;
  expect(proposal.code).toContain('// scene: Fight');
  expect((steps.at(-1) as Extract<ChatEvent, { type: 'step' }>).code).toBe(proposal.code);
  expect(events.indexOf(steps.at(-1)!)).toBeLessThan(events.indexOf(proposal));
  expect(JSON.stringify(clients[0].calls[0].messages.at(-1))).toMatch(/SCENE BOARD/);
  expect(await tasteUsed(p.uid)).toBe(1);
});
