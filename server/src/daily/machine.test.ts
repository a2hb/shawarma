// The daily track machine: the switch, the day's number and money claimed in the database across two servers, the
// cheap path booked as `machine`, the checks, the near-duplicate rule, the days ahead, the stop rule and the one
// alert per pause. Each track is decided by itself: passed on the next free day, or dropped with the reason.
import { beforeEach, expect, test } from 'vitest';
import { arabicHint, DAILY_REQUESTS, dailyArabicPicks, type ArabicPicks, type InspectReport } from '@shawarma/shared';
import { fakeClient, type ScriptedTurn } from '../ai/fake';
import type { Rating } from '../rate';
import { SpendReservations } from '../billing/spend';
import { TRY_MODEL } from '../demo/tryRoutes';
import { useKit } from '../testkit';
import {
  checkTrack, dailyConfig, dailySpend, DAILY_CAP_USD, DAILY_PREFACE, DAILY_VISITOR_ID, DAYS_AHEAD, DEFAULT_PER_DAY, HOLD, runDailyTrack, shapeOf, similarity,
  SIMILAR_MAX, STOP_AFTER, trackMaker, type DailyConfig, type DailyDeps, type Listen, type MakeTrack,
} from './machine';

const kit = useKit();
beforeEach(async () => { await kit().db.query('delete from comeback_mail_alerts'); });

const NOW = new Date('2026-11-10T06:00:00Z');   // a Tuesday
const CFG: DailyConfig = { on: true, perDay: 2, capUsd: DAILY_CAP_USD };
const TRACKS = [
  'setcpm(28)\nconst drums = s("bd ~ sd ~, [~ hh]*4").bank("808").gain(.7)\nconst oud = note("d3 f3 a3 g3").s("oud").gain(.5)\narrange([4, oud], [8, stack(drums, oud)])',
  'setcpm(22)\nconst pad = note("<[c3,e3,g3] [a2,c3,e3]>").s("sawtooth").lpf(900).gain(.2)\nconst bell = note("c5 ~ g5 ~").s("triangle").gain(.3)\nconst kick = s("bd*2").bank("808")\narrange([4, pad], [8, stack(pad, bell, kick)], [4, bell])',
  'setcpm(34)\nconst dar = s("darbuka_doum darbuka_tek ~ darbuka_tek").gain(.6)\nconst ney = note("e4 g4 b4 a4").s("gm_flute").room(.4)\nconst bass = note("e2 ~ b1 ~").s("square").lpf(500)\narrange([2, dar], [8, stack(dar, ney, bass)], [4, stack(ney, bass)])',
];
/** The check service's answer for a track with sections that plays (`seconds` long). */
const report = (seconds = 32, over: Partial<InspectReport> = {}): InspectReport => ({
  ok: true, map: { cps: 0.5, totalCycles: 16, durationSec: seconds, sections: [] }, checkedCycles: 16, issues: [], sectionEventCounts: [12, 30], sounds: ['bd', 'oud'], ...over,
});
/** A maker that writes the next of TRACKS for each request and costs `cost`; `calls` are the requests it got. */
function maker(cost = 0.004, codes = TRACKS) {
  const calls: string[] = [];
  const make: MakeTrack = async (request) => { calls.push(request); return { code: codes[(calls.length - 1) % codes.length], costUsd: cost }; };
  return { make, calls };
}
/** The render worker's answer for a track that sounds right. */
const heard = (over: Partial<Awaited<ReturnType<Listen>>> = {}): Listen => async () => ({
  peak: 0.5, seconds: 32, missing: [],
  ...over,
});
/** The rating of a track with no fault (rate/index.ts rateHeard). */
const RATED: Rating = { scores: { fit: null, harmony: 10, rhythm: 10, arrangement: 9, mix: 9, loop: null, variety: 9, technical: 10 }, total: 9.4, blocking: [], reasons: [], judged: false };
/** The note check's answer for a track inside its maqam. */
const inside = { notes: 32, outside: [], complete: true };
const deps = (over: Partial<DailyDeps> = {}): DailyDeps => ({
  db: kit().db, config: CFG, make: maker().make, now: () => NOW, inspect: async () => report(), listen: heard(), rate: async () => RATED,
  pick: (free) => free[0], arabicCheck: async (_code, picks) => ({ picks, used: null, check: inside }), ...over,
});
const rows = async () => (await kit().db.query<{ id: string; state: string; request_id: string; title_en: string; checks: any; day: string | null; reason: string | null; decided_by: string | null }>(`select id, state, request_id, title_en, checks, to_char(day, 'YYYY-MM-DD') as day, reason, decided_by from daily_tracks order by created_at`)).rows;
const runRow = async (day = '2026-11-10') => (await kit().db.query<{ attempts: number; kept: number; dropped: number; spent_usd: string; held_usd: string }>('select * from daily_track_runs where day = $1', [day])).rows[0];

test('the switch: off unless exactly "on"; the day\'s number and money have defaults and bounds', () => {
  expect(dailyConfig({})).toEqual({ on: false, perDay: DEFAULT_PER_DAY, capUsd: DAILY_CAP_USD });
  expect(dailyConfig({ SHAWARMA_DAILY_TRACK: 'yes' }).on).toBe(false);
  expect(dailyConfig({ SHAWARMA_DAILY_TRACK: ' ON ' }).on).toBe(true);
  expect(dailyConfig({ SHAWARMA_DAILY_TRACK_PER_DAY: '3', SHAWARMA_DAILY_TRACK_USD: '0.3' })).toMatchObject({ perDay: 3, capUsd: 0.3 });
  expect(dailyConfig({ SHAWARMA_DAILY_TRACK_PER_DAY: '99' }).perDay).toBe(5);
  expect(dailyConfig({ SHAWARMA_DAILY_TRACK_PER_DAY: 'x', SHAWARMA_DAILY_TRACK_USD: '-1' })).toMatchObject({ perDay: DEFAULT_PER_DAY, capUsd: DAILY_CAP_USD });
});

test('switch off: nothing is made, read, written or spent, run after run', async () => {
  const m = maker();
  for (let i = 0; i < 3; i++) expect(await runDailyTrack(deps({ config: { ...CFG, on: false }, make: m.make }))).toMatchObject({ made: 0, paused: 'off' });
  expect(m.calls).toEqual([]);
  for (const t of ['daily_tracks', 'daily_track_runs', 'comeback_mail_alerts', 'usage_events']) expect((await kit().db.query(`select 1 from ${t}`)).rowCount, t).toBe(0);
});

test('once a day: up to N candidates from different requests of the list, each the daily track of the next free day; a second run that day makes none', async () => {
  const m = maker();
  const r = await runDailyTrack(deps({ make: m.make }));
  expect(r).toMatchObject({ made: 2, kept: 2, dropped: 0 });
  expect(m.calls).toEqual([DAILY_REQUESTS[0].en, DAILY_REQUESTS[1].en]);
  const list = await rows();
  expect(list.map((x) => [x.state, x.day, x.decided_by])).toEqual([['passed', '2026-11-10', 'checks'], ['passed', '2026-11-11', 'checks']]);
  expect(list[0]).toMatchObject({ request_id: DAILY_REQUESTS[0].id, title_en: DAILY_REQUESTS[0].title.en });
  expect(list[0].checks).toMatchObject({ code: { ok: true }, length: { ok: true, seconds: 32 }, silence: { ok: true }, render: { ok: true }, loudness: { ok: true }, rating: { total: 9.4 }, clash: { ok: true }, similar: { ok: true } });
  expect(await runRow()).toMatchObject({ attempts: 2, kept: 2, dropped: 0 });
  // later that day: nothing more
  expect((await runDailyTrack(deps({ make: m.make }))).made).toBe(0);
  expect(m.calls).toHaveLength(2);
  // the next day, the next requests (not the ones used lately)
  await runDailyTrack(deps({ make: m.make, now: () => new Date('2026-11-11T06:00:00Z') }));
  expect(m.calls.slice(2)).toEqual([DAILY_REQUESTS[2].en, DAILY_REQUESTS[3].en]);
});

test('the day\'s money: each turn\'s most is claimed before it starts; the cap stops the day, whatever the number', async () => {
  const m = maker(HOLD * 0.6);
  // room for one hold; after the first turn its real cost plus a new hold is more than the day's money
  const r = await runDailyTrack(deps({ make: m.make, config: { ...CFG, perDay: 5, capUsd: HOLD * 1.5 } }));
  expect(r.made).toBe(1);
  expect(m.calls).toHaveLength(1);
  const run = await runRow();
  expect(Number(run.spent_usd)).toBeCloseTo(HOLD * 0.6, 5);
  expect(Number(run.spent_usd)).toBeLessThanOrEqual(HOLD * 1.5);
  expect(Number(run.held_usd)).toBe(0);
});

test('two servers at once: together they never pass the day\'s number', async () => {
  const m = maker(0.004);
  const slow: MakeTrack = async (req, s) => { await new Promise((r) => setTimeout(r, 30)); return m.make(req, s); };
  const [a, b] = await Promise.all([runDailyTrack(deps({ make: slow })), runDailyTrack(deps({ make: slow }))]);
  expect(a.made + b.made).toBe(2);
  expect(m.calls).toHaveLength(2);
  expect((await runRow()).attempts).toBe(2);
});

test('the checks: a track that does not play, has no sections, is too short or has a silent section or clashing notes is dropped, kept with the reason', async () => {
  const cases: [string, InspectReport, RegExp][] = [
    ['error', report(32, { ok: false, error: 'x is not defined' }), /does not play: x is not defined/],
    ['unknown sound', report(32, { issues: [{ kind: 'unknown_sound', message: 'no sound "zzz"' }] }), /does not play: no sound/],
    ['no sections', report(32, { map: null }), /no length/],
    ['too short', report(4), /length is out of bounds/],
    ['too long', report(900), /length is out of bounds/],
    ['silent section', report(32, { sectionEventCounts: [10, 0], issues: [{ kind: 'empty_section', message: 'section 2 is silent' }] }), /part is silent/],
    ['clash', report(32, { issues: [{ kind: 'clash', message: 'oud and bass clash' }] }), /clash: oud and bass/],
    ['flam', report(32, { issues: [{ kind: 'flam', message: 'two kicks flam' }] }), /clash: two kicks flam/],
  ];
  for (const [name, rep, why] of cases) {
    await kit().db.query('delete from daily_tracks; delete from daily_track_runs');
    const r = await runDailyTrack(deps({ inspect: async () => rep }));
    expect(r, name).toMatchObject({ made: 2, kept: 0, dropped: 2 });
    for (const x of await rows()) { expect(x, name).toMatchObject({ state: 'rejected', day: null, decided_by: 'checks' }); expect(x.reason, name).toMatch(why); }
    expect(await rows(), name).toHaveLength(2);
  }
  // the check service down: no
  await kit().db.query('delete from daily_tracks; delete from daily_track_runs');
  expect((await runDailyTrack(deps({ inspect: async () => { throw new Error('check busy'); } }))).kept).toBe(0);
  // the model made nothing: dropped, its cost still booked against the day
  await kit().db.query('delete from daily_tracks; delete from daily_track_runs');
  expect((await runDailyTrack(deps({ make: async () => ({ code: null, costUsd: 0.002, why: 'no track' }) })))).toMatchObject({ kept: 0, dropped: 2 });
  expect(Number((await runRow()).spent_usd)).toBeCloseTo(0.004, 6);
});

test('the render and loudness checks run where the server can render: too quiet, missing sounds or a low rating is dropped', async () => {
  const loud = await checkTrack(TRACKS[0], { inspect: async () => report(), listen: async () => ({ peak: 0.5, seconds: 20, missing: [] }) });
  expect(loud.render.ok).toBe(true);
  expect(loud.loudness).toMatchObject({ ok: true, peakDb: -6 });
  const quiet = await checkTrack(TRACKS[0], { inspect: async () => report(), listen: async () => ({ peak: 0.001, seconds: 20, missing: [] }) });
  expect(quiet.loudness.ok).toBe(false);
  const missing = await checkTrack(TRACKS[0], { inspect: async () => report(), listen: async () => ({ peak: 0.5, seconds: 20, missing: ['oud'] }) });
  expect(missing.render.ok).toBe(false);
  const broken = await checkTrack(TRACKS[0], { inspect: async () => report(), listen: async () => { throw new Error('worker down'); } });
  expect(broken.render.ok).toBe(false);
  expect((await runDailyTrack(deps({ listen: heard({ peak: 0.0005 }) }))).kept).toBe(0);
  // the rating judges the same render, once: a low one drops the track, and one that could not be made does too
  let renders = 0;
  const once: Listen = async (...a) => { renders++; return heard()(...a); };
  const got: unknown[] = [];
  const rated = await checkTrack(TRACKS[0], { inspect: async () => report(), listen: once, rate: async (_t, _r, h) => { got.push(h.seconds); return RATED; } });
  expect(rated.rating).toEqual(RATED);
  expect([renders, got]).toEqual([1, [32]]);
  await kit().db.query('delete from daily_tracks; delete from daily_track_runs');
  expect((await runDailyTrack(deps({ rate: async () => ({ ...RATED, total: 5.1, reasons: [{ dimension: 'mix', points: 5, says: 'too much bass' }] }) }))).kept).toBe(0);
  expect((await rows())[0].reason).toMatch(/rated 5\.1 of 10: too much bass/);
  expect((await checkTrack(TRACKS[0], { inspect: async () => report(), listen: once, rate: async () => { throw new Error('check busy'); } })).rating).toBeNull();
});

test('the near-duplicate rule: the code\'s shape (no numbers, comments or spaces), compared by three-word runs', async () => {
  const a = TRACKS[0];
  const sameButNumbers = a.replace('setcpm(28)', 'setcpm(30)').replace('.gain(.7)', '.gain(.6)  // softer');
  expect(shapeOf(a)).toBe(shapeOf(sameButNumbers));
  expect(similarity(shapeOf(a), shapeOf(sameButNumbers))).toBe(1);
  expect(similarity(shapeOf(a), shapeOf(TRACKS[1]))).toBeLessThan(SIMILAR_MAX);
  expect(similarity(shapeOf(TRACKS[1]), shapeOf(TRACKS[2]))).toBeLessThan(SIMILAR_MAX);
  // a twin of a recent daily track is dropped
  const m = maker(0.004, [a, sameButNumbers]);
  const r = await runDailyTrack(deps({ make: m.make }));
  expect(r).toMatchObject({ made: 2, kept: 1, dropped: 1 });
  const next = await runDailyTrack(deps({ make: maker(0.004, [sameButNumbers, TRACKS[1]]).make, now: () => new Date('2026-11-11T06:00:00Z') }));
  expect(next).toMatchObject({ kept: 1, dropped: 1 });
});

test('the days ahead: no new candidates while DAYS_AHEAD days after today have a track; nobody is told, the days pass by themselves', async () => {
  const alerts: string[] = [];
  const alert = async (m: string) => { alerts.push(m); };
  for (let i = 0; i <= DAYS_AHEAD; i++) {
    await kit().db.query(`insert into daily_tracks (id, request_id, request_en, request_ar, title_en, title_ar, code, made_on, state, day) values ($1, 'x', 'x', 'x', 'x', 'x', 'x', '2026-11-09', 'passed', $2::date + $3::int)`, [`q${String(i).padStart(11, '0')}`, '2026-11-10', i]);
  }
  const m = maker();
  expect((await runDailyTrack(deps({ make: m.make, alert }))).paused).toBe('ahead');
  expect(m.calls).toEqual([]);
  // the next day one day is free: one track is made for it, not the day's two
  expect(await runDailyTrack(deps({ make: m.make, alert, now: () => new Date('2026-11-11T06:00:00Z') }))).toMatchObject({ made: 1, kept: 1 });
  expect((await rows()).at(-1)!.day).toBe('2026-11-17');
  expect(alerts).toEqual([]);
});

test('no render worker: nothing can hear a track, so none is made and nothing is spent; the operator hears once', async () => {
  const alerts: string[] = [];
  const m = maker();
  for (let i = 0; i < 2; i++) expect(await runDailyTrack(deps({ listen: null, make: m.make, alert: async (x) => { alerts.push(x); } }))).toMatchObject({ made: 0, paused: 'no_render' });
  expect(m.calls).toEqual([]);
  expect(alerts).toHaveLength(1);
  expect(alerts[0]).toContain('render worker');
});

test('a candidate left undecided (from when a person decided, or cut short by a stop) is decided at the next run', async () => {
  const old = (id: string, code: string) => kit().db.query(`insert into daily_tracks (id, request_id, request_en, request_ar, title_en, title_ar, code, checks, made_on) values ($1, 'x', 'x', 'x', $1, 'x', $2, '{"code":{"ok":true}}', '2026-11-01')`, [id, code]);
  await old('old000000001', TRACKS[0]);
  await old('old000000002', 'broken');
  const inspect = async (code: string) => (code === 'broken' ? report(32, { ok: false, error: 'broken is not defined' }) : report());
  await runDailyTrack(deps({ inspect, config: { ...CFG, perDay: 1 }, make: maker(0.004, [TRACKS[1]]).make }));
  const by = Object.fromEntries((await rows()).map((x) => [x.id, x]));
  expect(by.old000000001).toMatchObject({ state: 'passed', day: '2026-11-10', decided_by: 'checks', checks: { render: { ok: true } } });
  expect(by.old000000002).toMatchObject({ state: 'rejected', reason: 'It does not play: broken is not defined' });
  // a stop in the middle of the checks: kept undecided, then decided
  await kit().db.query('delete from daily_tracks; delete from daily_track_runs');
  const stop = new AbortController();
  await runDailyTrack(deps({ listen: async () => { stop.abort(); throw new Error('stopped'); } }), { signal: stop.signal });
  expect((await rows()).map((x) => x.state)).toEqual(['waiting']);
  await runDailyTrack(deps({ config: { ...CFG, perDay: 1 } }));
  expect((await rows()).map((x) => x.state)).toEqual(['passed']);
});

test('the judge alone decides: another passesQuality is used as it answers', async () => {
  const seen: string[] = [];
  const r = await runDailyTrack(deps({ passes: async (t) => { seen.push(`${t.kind}:${t.code === TRACKS[0]}`); return t.code === TRACKS[0] ? { ok: true, reasons: [], score: 8.5 } : { ok: false, reasons: ['Rated 3 of 10'], score: 3 }; } }));
  expect(r).toMatchObject({ kept: 1, dropped: 1 });
  expect(seen).toEqual(['daily:true', 'daily:false']);
  expect((await rows()).map((x) => [x.state, x.reason])).toEqual([['passed', null], ['rejected', 'Rated 3 of 10']]);
});

test('the stop rule: after 30 posted tracks with fewer than 1 in 100 plays leading to "Make your own", one track a week (Mondays)', async () => {
  const alerts: string[] = [];
  for (let i = 0; i < STOP_AFTER; i++) {
    const day = new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10);
    await kit().db.query(`insert into daily_tracks (id, request_id, request_en, request_ar, title_en, title_ar, code, made_on, state, day, plays, make_own) values ($1, 'x', 'x', 'x', 'x', 'x', 'x', $2, 'passed', $2, 40, 0)`, [`s${String(i).padStart(11, '0')}`, day]);
  }
  const m = maker();
  expect((await runDailyTrack(deps({ make: m.make, alert: async (x) => { alerts.push(x); } }))).paused).toBe('stop_rule');
  expect(m.calls).toEqual([]);
  expect(alerts[0]).toContain('one track a week');
  // a Monday: it makes the week's candidates
  expect((await runDailyTrack(deps({ make: m.make, now: () => new Date('2026-11-16T06:00:00Z') }))).kept).toBe(2);
  // enough "Make your own" taps: every day again
  await kit().db.query(`update daily_tracks set make_own = 20 where id = 's00000000000'`);
  expect((await runDailyTrack(deps({ make: m.make, now: () => new Date('2026-11-17T06:00:00Z') }))).made).toBe(2);
});

test('the cheap path: the visitors\' model and bounds, the daily preface, each round booked as `machine` (nobody\'s account, not the visitors\' budget)', async () => {
  const script: ScriptedTurn[] = [
    { tools: [{ name: 'propose_edit', input: { from: 0, to: 0, replace: TRACKS[0], reason: 'a first track' } }], usage: { input_tokens: 3000, output_tokens: 400 } },
    { text: 'Here is the track.' },
  ];
  const clients: ReturnType<typeof fakeClient>[] = [];
  const make = trackMaker({
    db: kit().db, ledger: kit().ledger, reservations: new SpendReservations(), limits: { globalCapUsd: 50, trialCapUsd: 3, tasteCapUsd: 1 }, now: () => NOW,
    client: async () => { const c = fakeClient(script); clients.push(c); return c; },
  });
  const made = await make(DAILY_REQUESTS[0].en);
  expect(made.code).toContain('arrange(');
  expect(made.costUsd).toBeGreaterThan(0);
  const call = clients[0].calls[0];
  expect(call.model).toBe(TRY_MODEL.model);
  expect(call.max_tokens).toBe(TRY_MODEL.maxTokens);
  expect(JSON.stringify(call)).toContain(DAILY_PREFACE.slice(0, 40));
  expect(JSON.stringify(call.messages)).toContain(DAILY_REQUESTS[0].en);
  const usage = (await kit().db.query('select user_id, audience, visitor_id from usage_events')).rows;
  expect(usage.length).toBeGreaterThan(0);
  for (const u of usage) expect(u).toEqual({ user_id: null, audience: 'machine', visitor_id: DAILY_VISITOR_ID });
  expect((await dailySpend(kit().db, new Date(Date.now() + 1000))).todayUsd).toBeCloseTo(made.costUsd, 6);
});

test('the backstop over everyone not paying: no turn when it is spent; one alert', async () => {
  const alerts: string[] = [];
  await kit().db.query(`insert into usage_events (visitor_id, model, input_tokens, output_tokens, cost_usd, created_at, audience) values ('v', 'claude-haiku-5-5', 1, 1, 5, $1, 'visitor')`, [new Date(NOW.getTime() - 60_000)]);
  const clients: ReturnType<typeof fakeClient>[] = [];
  const make = trackMaker({
    db: kit().db, ledger: kit().ledger, reservations: new SpendReservations(), limits: { globalCapUsd: 5, trialCapUsd: 3, tasteCapUsd: 1 }, now: () => NOW,
    client: async () => { const c = fakeClient([{ text: 'x' }]); clients.push(c); return c; },
  });
  const r = await runDailyTrack(deps({ make, alert: async (x) => { alerts.push(x); } }));
  expect(r).toMatchObject({ kept: 0, paused: 'budget' });
  expect(clients.flatMap((c) => c.calls)).toEqual([]);
  await runDailyTrack(deps({ make, alert: async (x) => { alerts.push(x); }, now: () => new Date('2026-11-11T06:00:00Z') }));
  expect(alerts).toHaveLength(1);
});

test('Arabic mode: an Arabic request goes with its picks; the hint reaches the model on the same path as a person\'s', async () => {
  // the run: the picks of the request (shared/machineArabic.ts) go to the maker; a plain request goes without
  const got: { request: string; arabic: ArabicPicks | null | undefined }[] = [];
  const make: MakeTrack = async (request, _s, opts) => { got.push({ request, arabic: opts?.arabic }); return { code: TRACKS[got.length - 1], costUsd: 0.004 }; };
  const plain = DAILY_REQUESTS.find((r) => !dailyArabicPicks(r))!;
  const order = [DAILY_REQUESTS[0], plain];
  await runDailyTrack(deps({ make, pick: (free) => free.find((r) => r.id === order[got.length].id)! }));
  expect(got).toEqual([{ request: DAILY_REQUESTS[0].en, arabic: { maqam: 'bayati', rhythm: 'maqsum', lead: 'oud' } }, { request: plain.en, arabic: undefined }]);
  // the maker: the hint after the request, and no groove idea (ai/agent.ts), exactly as a person's chat with the mode on
  const script: ScriptedTurn[] = [{ tools: [{ name: 'propose_edit', input: { from: 0, to: 0, replace: TRACKS[0], reason: 'a first track' } }] }, { text: 'Here.' }];
  const clients: ReturnType<typeof fakeClient>[] = [];
  const maker2 = trackMaker({
    db: kit().db, ledger: kit().ledger, reservations: new SpendReservations(), limits: { globalCapUsd: 50, trialCapUsd: 3, tasteCapUsd: 1 }, now: () => NOW,
    client: async () => { const c = fakeClient(script); clients.push(c); return c; },
  });
  const picks = dailyArabicPicks(DAILY_REQUESTS[0])!;
  await maker2(DAILY_REQUESTS[0].en, undefined, { arabic: picks });
  const sent = JSON.stringify(clients[0].calls[0].messages);
  expect(sent).toContain(JSON.stringify(arabicHint(picks, DAILY_REQUESTS[0].en)).slice(1, -1));
  expect(sent).toContain('51.5');   // Bayati's E half-flat as a number: a true quarter tone
  expect(sent).not.toContain('GROOVE IDEA');
});

test('Arabic mode: the note check is kept with the candidate; notes outside the maqam drop it', async () => {
  const outside = { picks: { maqam: 'bayati' as const, rhythm: 'maqsum' as const, lead: 'oud' as const }, used: { lead: true, rhythm: true }, check: { notes: 32, outside: [4, 11], complete: true } };
  const seen: ArabicPicks[] = [];
  const r = await runDailyTrack(deps({ make: maker().make, config: { ...CFG, perDay: 1 }, arabicCheck: async (_c, p) => { seen.push(p); return outside; } }));
  expect(r).toMatchObject({ made: 1, kept: 0, dropped: 1 });
  expect(seen).toEqual([outside.picks]);
  const [row] = await rows();
  expect(row).toMatchObject({ state: 'rejected', reason: 'It has notes outside its maqam' });
  expect(row.checks.arabic).toEqual(outside);
  // a plain request: no check, no card
  const plain = DAILY_REQUESTS.find((x) => !dailyArabicPicks(x))!;
  await runDailyTrack(deps({ make: maker(0.004, [TRACKS[1]]).make, config: { ...CFG, perDay: 1 }, now: () => new Date('2026-11-11T06:00:00Z'), pick: (free) => free.find((x) => x.id === plain.id)!, arabicCheck: async () => { throw new Error('not for a plain request'); } }));
  expect((await rows())[1].checks.arabic).toBeUndefined();
});

test('Arabic mode: a candidate that fails the product\'s checks is dropped before any note check runs', async () => {
  let checked = 0;
  const r = await runDailyTrack(deps({ config: { ...CFG, perDay: 1 }, inspect: async () => report(4), arabicCheck: async (_c, picks) => { checked++; return { picks, used: null, check: null }; } }));
  expect(r).toMatchObject({ kept: 0, dropped: 1 });
  expect(checked).toBe(0);
});

test('a hold left by a process that died between claim and release is given back at the next run; a fresh one is kept', async () => {
  // yesterday's row: a dead turn's hold, 2 hours old; today's: one claimed a minute ago (a live turn on the other server)
  await kit().db.query(`insert into daily_track_runs (day, attempts, held_usd, updated_at) values ('2026-11-09', 1, $1, now() - interval '2 hours'), ('2026-11-10', 1, $1, now() - interval '1 minute')`, [HOLD]);
  await runDailyTrack(deps({ config: { ...CFG, perDay: 2 } }));
  const held = async (day: string) => Number((await kit().db.query('select held_usd from daily_track_runs where day = $1', [day])).rows[0].held_usd);
  expect(await held('2026-11-09')).toBe(0);
  expect(await held('2026-11-10')).toBeCloseTo(HOLD, 6);
  // two hours on, today's is stale too: given back
  await kit().db.query(`update daily_track_runs set updated_at = now() - interval '2 hours' where day = '2026-11-10'`);
  await runDailyTrack(deps());
  expect(await held('2026-11-10')).toBe(0);
});

test('a run whose time is used starts no new turn; the turn in flight is kept and its hold released', async () => {
  const m = maker();
  const r = await runDailyTrack(deps({ make: m.make, config: { ...CFG, perDay: 3 } }), { timeUp: () => m.calls.length >= 1 });
  expect(r).toMatchObject({ made: 1, kept: 1 });
  expect(m.calls).toHaveLength(1);
  expect(await runRow()).toMatchObject({ attempts: 1, kept: 1 });
  expect(Number((await runRow()).held_usd)).toBe(0);
  // the next run (the next hour) goes on with the day's room
  await runDailyTrack(deps({ make: m.make, config: { ...CFG, perDay: 3 } }));
  expect(m.calls).toHaveLength(3);
});
