// The daily track machine. Once a day it makes up to N candidate tracks, each from a request it picks from the list
// in the repo (studio/shared/src/dailyRequests.ts), and measures them. quality/passesQuality.ts decides: a track
// that passes is published as the daily track of the next free day; one that does not is stored as dropped with the
// reason. Nobody has to listen first; the admin can take a track down (daily/store.ts).
//
// Run from the hourly scan (email/jobs.ts), like the come-back mails. The rules, all in this file:
//   switch  off unless SHAWARMA_DAILY_TRACK=on. Off: nothing is read, written or spent, run after run.
//   number  up to SHAWARMA_DAILY_TRACK_PER_DAY candidates a UTC day (default DEFAULT_PER_DAY, at most MAX_PER_DAY): model
//           turns started, whatever became of them.
//   money   the cheap path a visitor's first track takes (demo/tryRoutes.ts TRY_MODEL), booked as the `machine` cost
//           kind (migration 065; visitor_id DAILY_VISITOR_ID, so the admin's Money tab shows it on its own line).
//           Inside its own day's money (SHAWARMA_DAILY_TRACK_USD, default DAILY_CAP_USD): before each turn the turn's
//           most it can cost (HOLD) is claimed in the database (daily_track_runs, one update under the row's lock), so
//           two servers together never pass the day's number or money. Under the backstop over everyone not paying
//           (billing/spend.ts machineRefusal), with what is in flight counted.
//   checks  it plays (the check service runs it: no error, no unknown sound), has sections and a length between
//           LENGTH_MIN_SEC and LENGTH_MAX_SEC, no silent section, no clashing notes or flams; the render worker plays its
//           first LISTEN_SECONDS: loud enough (peak above QUIET_DB), and the same render is rated (rate/score.ts, no model):
//           below its limit, or with a fault, it is dropped; an Arabic request's notes are inside its maqam; and it is not nearly the same as a recent daily track
//           (shapeOf + similarity: the code's words without numbers, comments and spaces, compared by three-word runs;
//           SIMILAR_MAX or more is "nearly the same"). No render worker: no track is made (nothing would hear it).
//   ahead   no new candidates while DAYS_AHEAD days after today have their track already.
//   alerts  the operator hears once when the machine pauses (no render worker, the stop rule, the backstop), from whichever
//           server sees it first (comeback_mail_alerts, migration 065), and again only after the pause ended.
import { randomBytes } from 'node:crypto';
import { arabicHint, DAILY_REQUESTS, dailyArabicPicks, dailyDayOf, type ArabicCard, type ArabicPicks, type DailyRequest, type InspectReport, type Section } from '@shawarma/shared';
import type { ClientOptions, StreamClient } from '../ai/agent';
import { runAgent } from '../ai/agent';
import { arabicCard } from '../ai/arabicCheck';
import type { UsageLedger } from '../ai/usage';
import type { AlertSender } from '../alerts';
import { machineRefusal, type SpendLimits, type SpendReservations } from '../billing/spend';
import { inspect } from '../check/client';
import { tx, type Db, type Queryable } from '../db';
import { HOLD_USD, TRY_MODEL } from '../demo/tryRoutes';
import { alertOnce, alertOver } from '../email/comeback';
import { PeakTracker } from '../http/exports';
import { log } from '../log';
import { setting, SETTINGS } from '../appSettings/store';
import { overMonthCap } from '../machines/budget';
import { BY_CHECKS, judge, reasonLine, type QualityChecks, type QualityGate, type QualityVerdict } from '../quality/passesQuality';
import { channelsOf, measureAudio, rateHeard, spansOf, type AudioFeatures, type Rating, type TrackToRate } from '../rate';
import type { RenderFn } from '../render';
import { nextFreeDay } from './store';

export const DEFAULT_PER_DAY: number = SETTINGS.dailyTrackPerDay.default;
export const MAX_PER_DAY: number = SETTINGS.dailyTrackPerDay.max;
/** What the machine may spend per UTC day (SHAWARMA_DAILY_TRACK_USD). */
export const DAILY_CAP_USD: number = SETTINGS.dailyTrackUsd.default;
/** No new candidates while this many days after today have their track. */
export const DAYS_AHEAD = 6;
/** The stop rule: after this many posted tracks... */
export const STOP_AFTER = 30;
/** ...fewer than this share of plays leading to "Make your own from this" means one track a week. */
export const STOP_SHARE = 0.01;
/** A candidate this similar (0..1) to a recent daily track is "nearly the same". */
export const SIMILAR_MAX = 0.9;
/** How many recent daily tracks a candidate is compared with. */
export const LOOK_BACK = 30;
/** A request is not picked again while it made one of the last this many candidates. */
export const REQUEST_REST = 30;
export const LENGTH_MIN_SEC = 12;
export const LENGTH_MAX_SEC = 300;
/** The render check: seconds rendered, and the quietest peak (dBFS) that counts as heard. */
export const LISTEN_SECONDS = 60;
export const QUIET_DB = -40;
/** usage_events.visitor_id of the machine's turns (audience `machine`). */
export const DAILY_VISITOR_ID = 'daily-track';
/** The turn's most it can cost, claimed before it starts (the visitors' first-track hold). */
export const HOLD = HOLD_USD;
const TURN_TIMEOUT_MS = 120_000;
/**
 * A hold older than this was left by a process that died between its claim and its release (a turn, its checks and
 * its render take a few minutes at most): the next run gives it back, so the day's and the month's money are not
 * held for ever. Far longer than any live turn, so a turn in flight on the other server keeps its hold.
 */
export const STALE_HOLD_MINUTES = 30;

export interface DailyConfig { on: boolean; perDay: number; capUsd: number }

/** The machine's switch and bounds: Admin, Settings, else the environment as before (only the word "on" turns it on). */
export function dailyConfig(env: NodeJS.ProcessEnv = process.env): DailyConfig {
  return { on: setting('dailyTrack', env), perDay: setting('dailyTrackPerDay', env), capUsd: setting('dailyTrackUsd', env) };
}

// ---- the near-duplicate rule -------------------------------------------------------------------------------------

/** The code's shape: comments, numbers, quotes and spaces out, lower case. Two tracks that differ only there are one. */
export function shapeOf(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/[0-9.]+/g, ' ')
    .replace(/["'`]/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const runsOf = (shape: string): Set<string> => {
  const words = shape.split(/[^a-z_]+/).filter(Boolean);
  const out = new Set<string>();
  if (words.length < 3) { if (words.length) out.add(words.join(' ')); return out; }
  for (let i = 0; i + 2 < words.length; i++) out.add(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
  return out;
};

/** How alike two shapes are, 0..1: the share of three-word runs they have in common (Jaccard). */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  const x = runsOf(a);
  const y = runsOf(b);
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const r of x) if (y.has(r)) both += 1;
  return both / (x.size + y.size - both);
}

// ---- the checks --------------------------------------------------------------------------------------------------

/** What is measured of a daily track (quality/passesQuality.ts judges it). */
export type DailyChecks = QualityChecks;

/**
 * Plays `seconds` of `code` on the render worker: its peak (linear), the seconds it made and what its sound measures
 * (`audio`, for the rating; absent: not measured), or throws. `signal`: the run is stopping (the job's worker
 * stops): the render is given up.
 */
export type Listen = (code: string, seconds: number, signal?: AbortSignal, sections?: Section[]) => Promise<{ peak: number; seconds: number; missing: string[]; audio?: AudioFeatures }>;
/** Rates a track from its report and that same render (tests give their own); default: rate/index.ts rateHeard. */
export type RateHeard = (track: TrackToRate, report: InspectReport, heard: Awaited<ReturnType<Listen>>) => Promise<Rating>;
const rateAs = (user: string): RateHeard => async (t, report, h) => {
  if (!h.audio) throw new Error('the sound was not measured');
  return rateHeard(t, report, { audio: h.audio, missing: h.missing }, { user });
};

/** The render worker as a Listen: plays `seconds` of the code and measures it (no file is written). */
export function listenWith(render: RenderFn): Listen {
  return async (code, seconds, signal, sections = []) => {
    const peak = new PeakTracker();
    const parts: Buffer[] = [];
    const s = await render({ code, cycles: 100_000, maxSeconds: seconds, timeoutMs: 60_000 + seconds * 1000 }, { onPcm: (b) => { peak.push(b); parts.push(b); }, ...(signal ? { signal } : {}) });
    const audio = measureAudio(...channelsOf(parts), s.sampleRate, 1 / s.cps, spansOf(sections, s.seconds));
    return { peak: peak.peak, seconds: s.seconds, missing: s.missing, audio };
  };
}

const BAD_ISSUES = new Set(['eval_error', 'unknown_sound', 'multiple_arrange']);
const SILENT_ISSUES = new Set(['no_events', 'empty_section']);
const CLASH_ISSUES = new Set(['clash', 'flam']);
/** What the check service heard clash, as a check. */
export const clashOf = (report: InspectReport | null): { ok: boolean; why?: string } => {
  const bad = report?.issues.find((i) => CLASH_ISSUES.has(i.kind));
  return bad ? { ok: false, why: bad.message.slice(0, 120) } : { ok: true };
};

/** The checks of one candidate (without the near-duplicate rule, which needs the database). */
export async function checkTrack(code: string, d: { inspect?: (code: string) => Promise<InspectReport>; listen?: Listen | null; rate?: RateHeard | undefined; signal?: AbortSignal } = {}): Promise<Omit<DailyChecks, 'similar'>> {
  const run = d.inspect ?? ((c: string) => inspect(c, { user: DAILY_VISITOR_ID }));
  let report: InspectReport | null = null;
  let why = '';
  try { report = await run(code); } catch (e) { why = (e as Error).message || 'the check did not run'; }
  const bad = report?.issues.find((i) => BAD_ISSUES.has(i.kind));
  const plays = Boolean(report?.ok) && !bad;
  const seconds = report?.map ? Math.round(report.map.durationSec) : null;
  const out: Omit<DailyChecks, 'similar'> = {
    code: plays ? { ok: true } : { ok: false, why: (bad?.message ?? report?.error ?? why ?? 'does not play').slice(0, 160) },
    length: { ok: plays && seconds !== null && seconds >= LENGTH_MIN_SEC && seconds <= LENGTH_MAX_SEC, seconds },
    silence: { ok: plays && Boolean(report?.sectionEventCounts.length) && report!.sectionEventCounts.every((n) => n > 0) && !report!.issues.some((i) => SILENT_ISSUES.has(i.kind)) },
    clash: clashOf(report),
    render: { ok: null },
    loudness: { ok: null },
    rating: null,
  };
  if (!plays || !d.listen) return out;
  try {
    const heard = await d.listen(code, Math.min(LISTEN_SECONDS, seconds ?? LISTEN_SECONDS), d.signal, report?.map?.sections);
    const peakDb = heard.peak > 0 ? Math.round(20 * Math.log10(heard.peak) * 10) / 10 : -Infinity;
    out.render = heard.missing.length ? { ok: false, why: `missing sounds: ${heard.missing.slice(0, 3).join(', ')}` } : { ok: heard.seconds > 0 };
    out.loudness = { ok: Number.isFinite(peakDb) && peakDb > QUIET_DB, ...(Number.isFinite(peakDb) ? { peakDb } : {}) };
    // rated from this same render; a rating that could not be made leaves null, and the track is dropped
    out.rating = await (d.rate ?? rateAs(DAILY_VISITOR_ID))({ code, request: '' }, report!, heard).catch((e) => { log.warn('machine track not rated', { err: e }); return null; });
  } catch (e) {
    out.render = { ok: false, why: ((e as Error).message || 'render failed').slice(0, 160) };
  }
  return out;
}

// ---- making one track --------------------------------------------------------------------------------------------

/** `opts.arabic`: Arabic mode's picks: the model gets the same precise hint a person's request gets (arabicHint). */
export type MakeTrack = (request: string, signal?: AbortSignal, opts?: { arabic?: ArabicPicks | null }) => Promise<{ code: string | null; costUsd: number; why?: string }>;

/** The note check of a machine's Arabic track (ai/arabicCheck.ts arabicCard; no AI call). */
export type ArabicCheck = (code: string, picks: ArabicPicks) => Promise<ArabicCard>;
/** The check service as an ArabicCheck, as `who` (the machine's visitor id). */
export const arabicCheckAs = (who: string): ArabicCheck => (code, picks) => arabicCard(code, picks, { user: who });

/** The words the model gets before the request. Every track has sections, so the page can draw its parts. */
export const DAILY_PREFACE = "This is Shawarma's daily track, made with no person waiting. Write one complete track for the request below from scratch: "
  + 'finished-sounding, with a clear groove and a melody, built only from the built-in sounds, with two to four sections in arrange(), '
  + 'about 20 to 60 seconds long. Make it in one go and keep your words to one short sentence.';

export interface MakerDeps {
  /** The cost ledger's visitor_id of these turns (default DAILY_VISITOR_ID): each machine on its own line. */
  visitorId?: string;
  /** The words before the request (default DAILY_PREFACE). */
  preface?: string;
  db: Queryable;
  ledger: UsageLedger;
  reservations: SpendReservations;
  limits: SpendLimits;
  now: () => Date;
  /** The model client for the company's key, or null when there is no key. */
  client: (opts?: ClientOptions) => Promise<StreamClient | null>;
}

/**
 * Makes one track from nothing on the visitors' cheap path (the same model and bounds as a visitor's first track),
 * each round booked as `machine` (visitor_id DAILY_VISITOR_ID): not the visitors' budget, nobody's account. Bounded by
 * the backstop over everyone not paying, with its hold counted while it is made. `code: null` when it could not.
 */
export function trackMaker(d: MakerDeps): MakeTrack {
  let n = 0;
  const who = d.visitorId ?? DAILY_VISITOR_ID;
  return async (request, signal, opts) => {
    const hold = `${who}:${++n}`;
    const client = await d.client({ thread: {} });
    if (!client) return { code: null, costUsd: 0, why: 'no key' };
    const refused = await machineRefusal(d.db, d.limits, hold, d.now(), { estimateUsd: HOLD, reservations: d.reservations });
    if (refused) return { code: null, costUsd: 0, why: `budget ${refused}` };
    d.reservations.set(hold, HOLD, null);
    const ac = new AbortController();
    const stop = () => ac.abort();
    signal?.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(stop, TURN_TIMEOUT_MS);
    let spent = 0;
    let code = '';
    try {
      if (signal?.aborted) throw new Error('stopped');
      await runAgent(
        {
          code: '', selection: null, message: request, history: [], deep: false, inspectReport: null, preface: d.preface ?? DAILY_PREFACE,
          // Arabic mode: the same hint, on the same path, as a person's request with the mode on (routes.ts chat)
          ...(opts?.arabic ? { hint: arabicHint(opts.arabic, request) } : {}),
        },
        {
          client,
          model: TRY_MODEL.model, effort: TRY_MODEL.effort, maxRounds: TRY_MODEL.maxRounds, maxTokens: TRY_MODEL.maxTokens,
          checkUser: who,
          signal: ac.signal,
          usage: {
            record: async (model, u) => {
              const cost = await d.ledger.record(null, null, model, u, { audience: 'machine', visitorId: who });
              spent += cost;
              d.reservations.set(hold, Math.max(0, HOLD - spent), null);
              return cost;
            },
            spentToday: async () => spent,
            // bounded by the rounds and tokens above, inside the hold claimed for this turn
            assertUnderCap: async () => {},
          },
          requestAnalysis: async () => { throw new Error('listening is not available here'); },
          // only a finished track whose code plays: not a part of a cut reply, not one whose check failed
          emit: (e) => { if (e.type === 'proposal') code = e.partial || e.check || !e.code.trim() ? '' : e.code; },
        },
      );
    } catch (e) {
      code = '';
      log.warn('machine track turn failed', { machine: who, err: e });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      d.reservations.clear(hold);
    }
    return code ? { code, costUsd: spent } : { code: null, costUsd: spent, why: 'no track' };
  };
}

// ---- the run -----------------------------------------------------------------------------------------------------

export interface DailyDeps {
  db: Db;
  config: DailyConfig;
  make: MakeTrack;
  now?: () => Date;
  inspect?: (code: string) => Promise<InspectReport>;
  /** The render worker; absent: no track is made (nothing would hear it). */
  listen?: Listen | null;
  /** The rating of what was heard (tests). */
  rate?: RateHeard;
  /** The judge (tests); default: quality/passesQuality.ts. */
  passes?: QualityGate;
  alert?: AlertSender;
  /** The request to use (tests); default: one the machine has not used lately, at random. */
  pick?: (free: readonly DailyRequest[]) => DailyRequest;
  /** The note check of an Arabic track (tests); default: the check service (arabicCheckAs(DAILY_VISITOR_ID)). */
  arabicCheck?: ArabicCheck;
}

export interface DailyRunResult { made: number; kept: number; dropped: number; paused?: 'off' | 'ahead' | 'no_render' | 'stop_rule' | 'budget' | 'month_cap' | 'done' }

export const newDailyId = () => randomBytes(12).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12).padEnd(12, '0');

/** The stop rule's numbers: posted tracks (not taken down), their plays and "Make your own" taps, and whether it holds. */
export async function stopRule(db: Queryable, now: Date): Promise<{ posted: number; plays: number; makeOwn: number; weekly: boolean }> {
  const r = (await db.query<{ posted: number; plays: number; make_own: number }>(
    `select count(*)::int as posted, coalesce(sum(plays), 0)::int as plays, coalesce(sum(make_own), 0)::int as make_own
     from daily_tracks where state = 'passed' and day <= $1::date`, [dailyDayOf(now)])).rows[0];
  const weekly = r.posted >= STOP_AFTER && r.make_own < STOP_SHARE * r.plays;
  return { posted: r.posted, plays: r.plays, makeOwn: r.make_own, weekly: weekly || (r.posted >= STOP_AFTER && r.plays === 0) };
}

const PAUSES = ['no_render', 'stop_rule', 'budget', 'month_cap'] as const;
const PAUSE_WORDS: Record<(typeof PAUSES)[number], string> = {
  no_render: 'The daily track is on but this server has no render worker (RENDER_SERVICE_URL and RENDER_KEY): nothing can hear a track before it is public, so none is made.',
  stop_rule: `The daily track's stop rule: after ${STOP_AFTER} posted tracks, fewer than 1 in ${Math.round(1 / STOP_SHARE)} plays led to "Make your own from this". The machine now makes candidates on Mondays only (one track a week).`,
  budget: 'The daily track machine stopped for today: the day\'s budget for everyone not paying is used up.',
  month_cap: 'The daily track machine stopped until the next month: the machines together used up their month\'s budget (admin, Machines).',
};
const alertKey = (p: string) => `daily:${p}`;

/**
 * One run: makes today's candidates if they are not made yet. Safe to run from two servers at once and every hour:
 * the day's number and money are claimed in the database before each turn. `signal`: the worker is stopping.
 */
/**
 * How a run is bounded: `signal`, the worker is stopping (an in-flight turn and its render are given up); `timeUp`, the
 * run's time is used (machines/jobs.ts): no new turn is started, the one in flight finishes.
 */
export interface MachineRunOptions { signal?: AbortSignal; timeUp?: () => boolean }

export async function runDailyTrack(d: DailyDeps, o: MachineRunOptions = {}): Promise<DailyRunResult> {
  const out: DailyRunResult = { made: 0, kept: 0, dropped: 0 };
  // off: nothing is read and nothing is written
  if (!d.config.on) return { ...out, paused: 'off' };
  const { db } = d;
  const now = d.now?.() ?? new Date();
  const day = dailyDayOf(now);
  const pause = async (p: (typeof PAUSES)[number]) => {
    const told = await alertOnce(db, alertKey(p), PAUSE_WORDS[p], async () => d.alert?.(PAUSE_WORDS[p], { title: 'Daily track paused' }));
    if (told) log.warn('daily track paused', { why: p });
    return { ...out, paused: p };
  };
  const over = (p: (typeof PAUSES)[number]) => alertOver(db, alertKey(p));

  if (!d.listen) return pause('no_render');
  await over('no_render');
  await settleWaiting(d, now, o);
  const rule = await stopRule(db, now);
  if (rule.weekly) {
    if (now.getUTCDay() !== 1) return pause('stop_rule');
  } else await over('stop_rule');
  const ahead = async () => (await db.query<{ n: number }>(`select count(*)::int as n from daily_tracks where state = 'passed' and day > $1::date`, [day])).rows[0].n;
  if (await ahead() >= DAYS_AHEAD) return { ...out, paused: 'ahead' };
  await db.query('insert into daily_track_runs (day) values ($1) on conflict (day) do nothing', [day]);
  // holds a dead process left behind (claimed, never released): given back
  await db.query(`update daily_track_runs set held_usd = 0, updated_at = now() where held_usd > 0 and updated_at < now() - make_interval(mins => $1)`, [STALE_HOLD_MINUTES]);

  const used = new Set((await db.query<{ request_id: string }>('select request_id from daily_tracks order by created_at desc limit $1', [REQUEST_REST])).rows.map((r) => r.request_id));
  let backstop = false;
  let monthCap = false;
  for (let k = 0; k < d.config.perDay && !o.signal?.aborted && !o.timeUp?.(); k++) {
    if (await ahead() >= DAYS_AHEAD) break;
    // all the machines together: nothing new past the month's budget (machines/budget.ts)
    if (await overMonthCap(db, now, HOLD)) { monthCap = true; break; }
    // the turn's room, claimed under the day's row lock: never more turns or money than the day's, across servers
    const claim = await db.query(
      `update daily_track_runs set attempts = attempts + 1, held_usd = held_usd + $2, updated_at = now()
       where day = $1 and attempts < $3 and spent_usd + held_usd + $2 <= $4 returning attempts`,
      [day, HOLD, d.config.perDay, d.config.capUsd]);
    if (!claim.rowCount) break;
    out.made += 1;
    const free = DAILY_REQUESTS.filter((r) => !used.has(r.id));
    const request = (d.pick ?? ((list) => list[randomBytes(4).readUInt32BE(0) % list.length]))(free.length ? free : DAILY_REQUESTS);
    used.add(request.id);
    let made: Awaited<ReturnType<MakeTrack>> = { code: null, costUsd: 0, why: 'not made' };
    const arabic = dailyArabicPicks(request);
    try {
      made = await d.make(request.en, o.signal, arabic ? { arabic } : undefined);
    } finally {
      // what it really cost takes the hold's place
      await db.query('update daily_track_runs set spent_usd = spent_usd + $2, held_usd = greatest(0, held_usd - $3), updated_at = now() where day = $1', [day, made.costUsd, HOLD]);
    }
    if (made.why?.startsWith('budget')) backstop = true;
    const why = made.code ? await consider(d, request, made.code, made.costUsd, day, arabic, o.signal) : made.why ?? 'no track';
    if (why === null) out.kept += 1;
    else {
      out.dropped += 1;
      log.info('daily track candidate dropped', { request: request.id, why });
    }
    await db.query(`update daily_track_runs set ${why === null ? 'kept = kept + 1' : 'dropped = dropped + 1'} where day = $1`, [day]);
  }
  if (backstop) return pause('budget');
  await over('budget');
  if (monthCap) return pause('month_cap');
  await over('month_cap');
  if (out.made) log.info('daily track run', { ...out });
  return out.made ? out : { ...out, paused: 'done' };
}

/** How like the recent daily tracks a shape is (never compared with itself, nor with dropped ones). */
async function nearest(q: Queryable, shape: string, self: string | null): Promise<DailyChecks['similar']> {
  const recent = (await q.query<{ shape: string; title_en: string }>(
    `select shape, title_en from daily_tracks where state in ('passed', 'taken_down') and id is distinct from $2 order by day desc limit $1`, [LOOK_BACK, self])).rows;
  let best = { score: 0, to: undefined as string | undefined };
  for (const r of recent) {
    const s = similarity(shape, r.shape);
    if (s > best.score) best = { score: s, to: r.title_en };
  }
  return { ok: best.score < SIMILAR_MAX, score: Math.round(best.score * 100) / 100, ...(best.to ? { to: best.to } : {}) };
}

/** Measures a candidate and has it judged. */
async function examine(d: DailyDeps, code: string, arabic: ArabicPicks | null, self: string | null, signal?: AbortSignal): Promise<{ checks: DailyChecks; verdict: QualityVerdict; shape: string }> {
  const base = await checkTrack(code, { ...(d.inspect ? { inspect: d.inspect } : {}), listen: d.listen ?? null, rate: d.rate, ...(signal ? { signal } : {}) });
  const sound = base.code.ok && base.length.ok && base.silence.ok && base.render.ok && base.loudness.ok;
  const card = arabic && sound ? await (d.arabicCheck ?? arabicCheckAs(DAILY_VISITOR_ID))(code, arabic) : null;
  const shape = shapeOf(code);
  const checks: DailyChecks = { ...base, similar: await nearest(d.db, shape, self), ...(card ? { arabic: card } : {}) };
  return { checks, verdict: await judge(d.passes, { kind: 'daily', code, checks }), shape };
}

/** The verdict in the database: passed (public on the next free day) or dropped, with the reason. Answers the reason, or null. */
async function settle(d: DailyDeps, at: Date, x: Awaited<ReturnType<typeof examine>>, self: string | null, write: (q: Queryable, state: 'passed' | 'rejected', day: string | null, why: string | null, checks: DailyChecks) => Promise<unknown>): Promise<string | null> {
  return tx(d.db, async (c) => {
    // one at a time: two servers never take the same day, and two candidates made at once are compared with each other
    await c.query(`select pg_advisory_xact_lock(hashtext('daily-track-days'))`);
    let { checks, verdict } = x;
    if (verdict.ok) {
      const similar = await nearest(c, x.shape, self);
      if (!similar.ok) { checks = { ...checks, similar }; verdict = { ok: false, reasons: ['It is nearly the same as another track'], score: null }; }
    }
    const why = verdict.ok ? null : reasonLine(verdict);
    await write(c, verdict.ok ? 'passed' : 'rejected', verdict.ok ? await nextFreeDay(c, at) : null, why, checks);
    return why;
  });
}

/** Checks a new candidate and stores it, passed or dropped; null when it passed, else why not. */
async function consider(d: DailyDeps, request: DailyRequest, code: string, costUsd: number, madeOn: string, arabic: ArabicPicks | null, signal?: AbortSignal): Promise<string | null> {
  const x = await examine(d, code, arabic, null, signal);
  const at = d.now?.() ?? new Date();
  if (signal?.aborted) {
    // the server is stopping: the checks were cut short and say nothing. Kept undecided; the next run checks it (settleWaiting)
    await d.db.query(
      `insert into daily_tracks (id, request_id, request_en, request_ar, title_en, title_ar, code, shape, checks, cost_usd, made_on)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [newDailyId(), request.id, request.en, request.ar, request.title.en, request.title.ar, code, x.shape, JSON.stringify(x.checks), costUsd, madeOn]);
    return 'the server is stopping: checked again at the next run';
  }
  return settle(d, at, x, null, (c, state, day, why, checks) => c.query(
    `insert into daily_tracks (id, request_id, request_en, request_ar, title_en, title_ar, code, shape, checks, cost_usd, made_on, state, day, reason, decided_by, decided_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
    [newDailyId(), request.id, request.en, request.ar, request.title.en, request.title.ar, code, x.shape, JSON.stringify(checks), costUsd, madeOn, state, day, why, BY_CHECKS, at]));
}

/** Undecided candidates (when they waited for a person, or cut short by a stop): checked and decided like a new one. */
async function settleWaiting(d: DailyDeps, at: Date, { signal, timeUp }: MachineRunOptions): Promise<void> {
  const rows = (await d.db.query<{ id: string; code: string; checks: DailyChecks }>(`select id, code, checks from daily_tracks where state = 'waiting' order by created_at limit 20`)).rows;
  for (const r of rows) {
    if (signal?.aborted || timeUp?.()) return;
    const x = await examine(d, r.code, r.checks?.arabic?.picks ?? null, r.id, signal);
    if (signal?.aborted) return;   // a check cut short says nothing about the track
    const why = await settle(d, at, x, r.id, (c, state, day, reason, checks) => c.query(
      `update daily_tracks set state = $2, day = $3, reason = $4, decided_by = $5, decided_at = $6, checks = $7, shape = $8 where id = $1 and state = 'waiting'`,
      [r.id, state, day, reason, BY_CHECKS, at, JSON.stringify(checks), x.shape]));
    log.info('daily track decided', { id: r.id, passed: why === null, ...(why ? { why } : {}) });
  }
}

/** What the machine spent: today and this calendar month (UTC), from the cost ledger (usage_events). */
export async function dailySpend(db: Queryable, now: Date): Promise<{ todayUsd: number; monthUsd: number }> {
  const dayStart = new Date(`${dailyDayOf(now)}T00:00:00Z`);
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const r = (await db.query<{ today: number; month: number }>(
    `select coalesce(sum(cost_usd) filter (where created_at >= $1), 0)::float8 as today, coalesce(sum(cost_usd), 0)::float8 as month
     from usage_events where audience = 'machine' and visitor_id = $3 and created_at >= $2 and created_at <= $4`,
    [dayStart, monthStart, DAILY_VISITOR_ID, now])).rows[0];
  return { todayUsd: r.today, monthUsd: r.month };
}
