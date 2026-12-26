// A song before signing up (the try-first plan): a visitor types what they want to hear, the AI makes it, the
// landing page plays it, and "Keep this song" signs them up with the song already in their account.
//
//   GET  /api/try               -> { available, song?, kept? }: whether the budget has room for this phone's song now,
//                                  or the song it made already, and whether an account has kept it (never which one)
//   POST /api/try { request }   -> { song } or { fallback: true } (budget spent, limits, or the AI failed);
//                                  a marked check (MONITOR_UA_TOKEN in the user agent) gets the fixed test track: no
//                                  model call and no row, and the page plays it the same way
//   GET  /api/try/:id           -> the song (its id is random; the editor's /open?try=<id> copies it)
//   POST /api/try/:id/precheck  -> the pre-flight check browsers without site isolation need (that song only)
//   POST /api/try/:id/change { chip } or { change } -> { song, change }: the track's ONE free change with no
//     account, for the phone that made it only; or { fallback: true, left } when it could not be made (budget, limits,
//     the AI failed)
//   POST /api/try/example { example, chip } or { example, change } -> the same one free change, of one of the Learn pages'
//                                  examples (demo/exampleChange.ts)
//   POST /api/try/event { step } -> counts a step of the path per day (source_visits: try-seen, try-box, try-keep;
//                                  measurement only: try-refused, try-focus, try-typed)
//   POST /api/try/:id/kept       -> signed in: the editor made its copy (visitor_songs.kept_by, kept_project)
//   GET  /api/try/:id/kept       -> signed in: the project this account already made from it, or null
//
// Money: every cost is a `visitor` row in usage_events, inside the visitors' daily budget and the backstop over
// everyone not paying (billing/budgets.ts), with what is in flight reserved (SpendReservations). A phone that opens
// the page holds nothing; only a song being made is held. One song per phone (a signed cookie) and at most
// TRY_PER_IP a day per IP. Never a "limit reached" page: when there is no budget the page shows the example songs
// and the sign-up instead.
//
// The first track runs on FIRST_MODEL while the day has room for it, else on the cheap TRY_MODEL.
// The free change runs on the cheap path (TRY_MODEL): a `visitor` row, held against the same
// daily budget while it is made. One per track, enforced here: the row's change_tries counts every model turn started
// for it (at most CHANGE_TRIES, so a failing change cannot be asked for ever), changed_code is written once, and a
// second ask gets the changed track back with no model call. At most CHANGE_PER_IP a day per IP, counted apart from
// the tracks, so a change never takes a track from the address.
import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { Context, Hono, MiddlewareHandler } from 'hono';
import { getSignedCookie, setSignedCookie, getCookie, setCookie } from 'hono/cookie';
import { isMonitor, type Feel } from '@shawarma/shared';
import { z } from 'zod';
import type { AppEnv } from '../auth/context';
import { clientIp, hitRate, type Limiter } from '../auth/limits';
import type { Queryable } from '../db';
import type { ClientOptions, StreamClient } from '../ai/agent';
import { runAgent } from '../ai/agent';
import { cleanFeel } from '../ai/feel';
import { roundCeilingUsd, type UsageLedger } from '../ai/usage';
import { visitorRefusal, type SpendLimits, type SpendReservations } from '../billing/spend';
import { CheckHangError } from '../check/client';
import { log } from '../log';
import { cleanSource, fromMonitor, SOURCE_COOKIE } from '../operator/sources';
import type { AlertSender } from '../alerts';
import { EXAMPLE_API, exampleList, registerExampleChange } from './exampleChange';
import { isPublicShareChangeApi, registerShareChange } from './shareChange';

export const VISITOR_COOKIE = 'sh_visitor';
export const TRY_PER_IP = 5;
/** The cheap path: a visitor's free change, a first track once the day's money is low, and the machines' tracks. */
export const TRY_MODEL = { model: 'claude-haiku-5-5', effort: 'medium' as const, maxRounds: 4, maxTokens: 6000 };
/**
 * The model of a visitor's FIRST track, the most important one we make. While the visitors' day has room for the
 * most it can cost; after that TRY_MODEL makes it, and only then the page falls back.
 */
export const FIRST_MODEL = { model: 'claude-sonnet-5-6', effort: 'medium' as const, maxRounds: 4, maxTokens: 6000 };
/** The first round's request, in characters: system prompt, tools, preface and the request, with room to spare (a test counts it). */
export const TRY_REQUEST_CHARS = 36_000;
/**
 * What one song may cost at most, held against the budget while it is made (a real one costs about $0.001): every
 * round writes all its output tokens and reads a request that grew by that much each round before.
 */
const mostOf = (m: { model: string; maxRounds: number; maxTokens: number }, codeChars = 0) => Array.from({ length: m.maxRounds }, (_, r) =>
  roundCeilingUsd(m.model, m.maxTokens, TRY_REQUEST_CHARS + codeChars + r * m.maxTokens * 4)).reduce((a, b) => a + b, 0);
export const HOLD_USD = mostOf(TRY_MODEL);
/** The same for a first track on FIRST_MODEL (a real one costs about $0.03). */
export const FIRST_HOLD_USD = mostOf(FIRST_MODEL);
const TURN_TIMEOUT_MS = 120_000;

/** Free changes a day from one IP: one for each track it can make. */
export const CHANGE_PER_IP = TRY_PER_IP;
/** Model turns one track's free change may start: the change, and one more when the first one failed. */
export const CHANGE_TRIES = 2;
/** What one change may cost at most (as HOLD_USD), for a track of `codeChars`: every round also reads the track. */
export const changeHoldUsd = (codeChars: number) => mostOf(TRY_MODEL, codeChars);
/** The one-tap changes of the card (landing/tryBox.ts) and what each asks the model for. The page sends the id only. */
export const CHANGE_CHIPS = { faster: 'Make it faster', bass: 'Add a bass line', darker: 'Make it darker' } as const;
export type ChangeChip = keyof typeof CHANGE_CHIPS;

export const FIRST_SONG_PREFACE = 'This person is trying Shawarma for the first time, before signing up, on a phone. '
  + 'Write one complete track for their request from scratch: lively, finished-sounding, with a clear groove and a melody, '
  + 'built only from the built-in sounds. Make it in one go and keep your words to one short sentence.';

export const FREE_CHANGE_PREFACE = 'This person made this track on the home page of Shawarma, before signing up, and asks for one change to it. '
  + 'Make that one change to the track below and keep everything else as it is, using only the built-in sounds. '
  + 'Make it in one go and keep your words to one short sentence.';

const EXAMPLE_CHANGE_PREFACE = 'This person opened one of the example tracks on a learning page of Shawarma, before signing up, and asks for one change to it. '
  + 'Make that one change to the track below and keep everything else as it is, using only the built-in sounds. '
  + 'Make it in one go and keep your words to one short sentence.';

/** What a marked check gets: one fixed track, the same for all of them. Never stored, so never in any count. */
export const TEST_TRACK = { id: 'testtrack000', code: 'note("c3 eb3 g3 bb3").s("piano")' };

export const isPublicTryApi = (method: string, p: string) =>
  (method === 'GET' && (p === '/api/try' || /^\/api\/try\/[a-z0-9]{10,16}$/.test(p)))
  || (method === 'POST' && (p === '/api/try' || p === '/api/try/event' || p === EXAMPLE_API || /^\/api\/try\/[a-z0-9]{10,16}\/(precheck|change)$/.test(p)))
  // a friend's one free change to a shared track, and the version it makes (demo/shareChange.ts)
  || isPublicShareChangeApi(method, p);

export interface TryDeps {
  db: Queryable;
  ledger: UsageLedger;
  reservations: SpendReservations;
  limiter: Limiter;
  limits: SpendLimits;
  sessionSecret: string;
  secureCookies: boolean;
  now: () => Date;
  /** The model client for the company's key, or null when there is no key. */
  client: (opts?: ClientOptions) => Promise<StreamClient | null>;
  precheck: (code: string, who: { user?: string }) => Promise<object>;
  /** Where the browser loads the sound packs from (SHAWARMA_PACKS_URL), sent with every song. */
  packsUrl?: string;
  /** The public routes' own per-IP limits on prechecks and reports of a friend's version (default on; off in local and test runs). */
  limitsOn?: boolean | undefined;
  /** The site's address, for the operator's alert about a reported version. */
  publicUrl?: string | undefined;
  alert?: AlertSender | undefined;
  /** The built app: its list of the Learn pages' examples (demo/exampleChange.ts). */
  appDist?: string | undefined;
}

/**
 * The free-change machinery of this file, as demo/shareChange.ts uses it for a shared track's one free change: the same
 * cookie, model turn, holds and per-IP count as the home page's change, so there is one set of rules and one place to
 * change them.
 */
export interface TryKit {
  byIp: MiddlewareHandler<AppEnv>;
  packs: { packsUrl?: string };
  /** This browser's visitor id from its signed cookie; `create` false: null when it has none (nothing is set). */
  visitor(c: Context<AppEnv>, create: boolean): Promise<string | null>;
  /** A hash of the address, for counting a visitor once (no address kept). */
  ipHash(c: Context): string;
  chips: typeof CHANGE_CHIPS;
  changeBody: typeof changeBody;
  changeTries: number;
  changeHoldUsd(codeChars: number): number;
  /** A new key for one turn's hold on the visitors' budget. */
  holdKey(vid: string, kind: string): string;
  /** Counts one free-change turn for the address today; false when it has none left (CHANGE_PER_IP). */
  takeIpTurn(ip: string): Promise<boolean>;
  /** Gives a counted turn back: no model turn was started. */
  giveBackIpTurn(ip: string): Promise<void>;
  newId(): string;
  count(step: string): Promise<unknown>;
  changeTurn(t: { client: StreamClient; vid: string; code: string; ask: string; preface: string; hold: string; holdUsd: number }): Promise<{ code: string; spent: number }>;
}

export interface VisitorSong { id: string; request: string; code: string }
/** The track's free change, as the page hears it: whether one is left, and what the used one asked. */
export type FreeChange = { left: boolean; chip?: ChangeChip | null; text?: string };
type SongRow = VisitorSong & { kept: boolean; changed_code: string | null; change_request: string | null; change_chip: string | null; change_tries: number; feel: unknown };

const newId = (bytes: number) => randomBytes(bytes).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12).padEnd(12, '0');
const tryBody = z.object({ request: z.string().trim().min(3).max(300) }).strict();
// refused, focus, typed: measurement only: a box the server took away, the first focus, the first letter typed
// guide-edit, guide-carry: the guides' live editor opened, and its code made into a track
// (landing/learn/guideCode.ts) person, view, sound: a hand on the page, the box really in view, a first sound; odd:
// a hand on a page whose screen alone marked it as a machine (tryBox.ts countPerson): it checks that mark
const STEPS = new Set(['seen', 'box', 'keep', 'refused', 'focus', 'typed', 'person', 'view', 'sound', 'odd', 'guide-edit', 'guide-carry']);
// one of the card's chips (its id), or typed words: never both, and nothing else (no model, no code)
const changeBody = z.union([
  z.object({ chip: z.enum(Object.keys(CHANGE_CHIPS) as [ChangeChip, ...ChangeChip[]]) }).strict(),
  z.object({ change: z.string().trim().min(3).max(200) }).strict(),
]);
const SONG_COLUMNS = 'id, request, code, kept_by is not null as kept, changed_code, change_request, change_chip, change_tries, feel';
/** The track as it plays now (after its change, when it has one) and the state of its free change. */
const present = (r: SongRow): { song: VisitorSong; kept: boolean; change: FreeChange; feel?: Feel } => ({
  song: { id: r.id, request: r.request, code: r.changed_code ?? r.code },
  // "The feel" of a request that named an artist or a known work: the stored lines, cleaned again on the way out
  ...(r.feel ? (() => { const feel = cleanFeel(r.feel, r.request); return feel ? { feel } : {}; })() : {}),
  kept: r.kept,
  change: r.changed_code !== null
    ? { left: false, chip: r.change_chip && r.change_chip in CHANGE_CHIPS ? r.change_chip as ChangeChip : null, text: r.change_request ?? '' }
    : { left: !r.kept && r.change_tries < CHANGE_TRIES },
});

export function registerTry(app: Hono<AppEnv>, deps: TryDeps): void {
  const byIp = deps.limiter.rate('songPage');
  const key = (vid: string) => `visitor:${vid}`;
  // the songs being made now, by phone: one at a time per phone, so a script cannot start many with one cookie
  const making = new Set<string>();
  let requests = 0;
  /** This phone's id from its signed cookie, made on the first visit. */
  const cookieVisitor = async (c: Context<AppEnv>): Promise<string | null> => {
    const v = await getSignedCookie(c, deps.sessionSecret, VISITOR_COOKIE);
    return typeof v === 'string' && /^[a-z0-9]{12}$/.test(v) ? v : null;
  };
  const visitor = async (c: Context<AppEnv>): Promise<string> => {
    const v = await cookieVisitor(c);
    if (v) return v;
    const id = newId(12);
    await setSignedCookie(c, VISITOR_COOKIE, id, deps.sessionSecret, { path: '/', maxAge: 180 * 24 * 3600, httpOnly: true, secure: deps.secureCookies, sameSite: 'Lax' });
    return id;
  };
  const packs = deps.packsUrl ? { packsUrl: deps.packsUrl } : {};
  /** The track as it plays now (its changed version when it has one); `first` is the track before its change. */
  const songById = async (id: string): Promise<(VisitorSong & { first: string }) | null> => {
    if (id === TEST_TRACK.id) return { ...TEST_TRACK, request: 'Test track', first: TEST_TRACK.code };
    const r = await deps.db.query<VisitorSong & { first: string }>('select id, request, coalesce(changed_code, code) as code, code as first from visitor_songs where id = $1', [id]);
    return r.rows[0] ?? null;
  };
  const songOf = async (vid: string): Promise<SongRow | null> => {
    const r = await deps.db.query<SongRow>(`select ${SONG_COLUMNS} from visitor_songs where visitor_id = $1 and example is null order by created_at desc limit 1`, [vid]);
    return r.rows[0] ?? null;
  };
  const count = (step: string) => deps.db.query(
    `insert into source_visits (source, day, visits) values ($1, $2::date, 1)
     on conflict (source, day) do update set visits = source_visits.visits + 1`,
    [`try-${step}`, deps.now().toISOString().slice(0, 10)],
  );
  const ipKey = (ip: string) => `tryIp:${ip}`;
  const ipRule = { limit: TRY_PER_IP, windowSec: 24 * 3600 };
  const ipUsed = async (ip: string) => {
    const start = new Date(Math.floor(deps.now().getTime() / 864e5) * 864e5);
    const r = await deps.db.query<{ count: number }>('select count from rate_limits where key = $1 and window_start = $2', [ipKey(ip), start]);
    return r.rows[0]?.count ?? 0;
  };

  app.get('/api/try', byIp, async (c) => {
    const vid = await visitor(c);
    const mine = await songOf(vid);
    if (mine) return c.json({ available: false, ...present(mine), ...packs });
    if ((await ipUsed(clientIp(c))) >= TRY_PER_IP || !(await deps.client())) return c.json({ available: false });
    const refused = await visitorRefusal(deps.db, deps.limits, key(vid), deps.now(), { estimateUsd: HOLD_USD, reservations: deps.reservations });
    // where the sounds are: the page loads the song engine while the song is made, before POST answers
    return c.json({ available: !refused, ...(refused ? {} : packs) });
  });

  app.post('/api/try', byIp, async (c) => {
    const vid = await visitor(c);
    let input: { request: string };
    try { input = tryBody.parse(await c.req.json()); } catch { return c.json({ error: 'Type what you want to hear, in a few words.', code: 'invalid' }, 400); }
    if (isMonitor(c.req.header('user-agent'))) return c.json({ song: { ...TEST_TRACK, request: input.request }, ...packs });
    const existing = await songOf(vid);
    if (existing) {
      const { song, change, feel } = present(existing);
      return c.json({ song, change, ...(feel ? { feel } : {}), ...packs });
    }
    if (making.has(vid)) return c.json({ error: 'Your track is still being made.', code: 'busy' }, 409);
    making.add(vid);
    try { return await makeSong(c, vid, input); } finally { making.delete(vid); }
  });
  const makeSong = async (c: Context<AppEnv>, vid: string, input: { request: string }) => {
    // the hold is this request's own: clearing it never clears another's
    const hold = `${key(vid)}:${++requests}`;
    const fallback = async (why: string) => {
      deps.reservations.clear(hold);
      await count('fallback').catch(() => {});
      log.info('visitor song fallback', { why });
      return c.json({ fallback: true });
    };
    // a first song has no earlier conversation: its rounds are a message thread within this one turn
    const client = await deps.client({ thread: {} });
    if (!client) return fallback('no key');
    // the better model while the day has room for the most it can cost, else the cheap one, else no track
    const noRoom = (estimateUsd: number) => visitorRefusal(deps.db, deps.limits, hold, deps.now(), { estimateUsd, reservations: deps.reservations });
    const best = !(await noRoom(FIRST_HOLD_USD));
    const by = best ? FIRST_MODEL : TRY_MODEL;
    const holdUsd = best ? FIRST_HOLD_USD : HOLD_USD;
    const refused = best ? null : await noRoom(holdUsd);
    if (refused) return fallback(`budget ${refused}`);
    if (!best) log.info('visitor first track on the cheap model: the day has no room for the better one');
    if (!(await hitRate(deps.db, ipKey(clientIp(c)), ipRule, deps.now())).ok) return fallback('ip limit');
    deps.reservations.set(hold, holdUsd, 'visitor');
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), TURN_TIMEOUT_MS);
    let spent = 0;
    let code = '';
    const got: { feel: Feel | null } = { feel: null };
    try {
      await runAgent(
        { code: '', selection: null, message: input.request, history: [], deep: false, inspectReport: null, preface: FIRST_SONG_PREFACE },
        {
          client,
          model: by.model, effort: by.effort, maxRounds: by.maxRounds, maxTokens: by.maxTokens,
          checkUser: key(vid),
          signal: ac.signal,
          usage: {
            record: async (model, u) => {
              const cost = await deps.ledger.record(null, null, model, u, { audience: 'visitor', visitorId: vid });
              spent += cost;
              // what is recorded is counted as spent: the hold keeps only the rest
              deps.reservations.set(hold, Math.max(0, holdUsd - spent), 'visitor');
              return cost;
            },
            spentToday: async () => spent,
            // bounded by the rounds and tokens above, inside the hold taken for this phone
            assertUnderCap: async () => {},
          },
          // the first version that plays and has no issue is the track: nobody reads a goodbye round here, so nobody waits for it
          review: async () => null,
          // no browser to listen with: the song is judged by the checks alone
          requestAnalysis: async () => { throw new Error('listening is not available here'); },
          // code that does not play (the last check failed: the card's `check`) is never the visitor's track: the page falls
          // back to the examples and the sign-up instead (and the feel of a request that named an artist or a known work comes
          // in the same reply: ai/feel.ts)
          emit: (e) => {
            if (e.type === 'proposal' && e.code.trim()) code = e.check ? '' : e.code;
            if (e.type === 'feel') { const { type: _type, ...lines } = e; got.feel = lines; }
          },
        },
      );
    } catch (e) {
      log.warn('visitor song failed', { err: e });
    } finally {
      clearTimeout(timer);
      deps.reservations.clear(hold);
    }
    if (!code) return fallback('no song');
    const song: VisitorSong = { id: newId(12), request: input.request, code };
    await deps.db.query('insert into visitor_songs (id, visitor_id, request, code, cost_usd, feel) values ($1, $2, $3, $4, $5, $6)', [song.id, vid, song.request, song.code, spent, got.feel ? JSON.stringify(got.feel) : null]);
    await count('made').catch(() => {});
    return c.json({ song, change: { left: true } satisfies FreeChange, ...(got.feel ? { feel: got.feel } : {}), ...packs });
  };

  app.get('/api/try/:id', byIp, async (c) => {
    const found = await songById(c.req.param('id'));
    if (!found) return c.json({ error: 'That track is gone.', code: 'not_found' }, 404);
    const { first: _first, ...song } = found;
    return c.json({ ...song, ...packs });
  });

  app.post('/api/try/:id/precheck', byIp, async (c) => {
    let code = '';
    try { code = String(((await c.req.json()) as { code?: unknown }).code ?? ''); } catch { /* bad body */ }
    const song = await songById(c.req.param('id'));
    if (!song) return c.json({ error: 'That track is gone.', code: 'not_found' }, 404);
    // the track as it plays now, or as it was before its free change (a tab that still plays the first one)
    if (code !== song.code && code !== song.first) return c.json({ ok: false, error: 'Only that track can be checked here.' }, 400);
    try {
      return c.json({ ok: true, ...(await deps.precheck(code, { user: `try:${c.req.param('id')}` })) });
    } catch (e) {
      if (e instanceof CheckHangError) return c.json({ ok: false, hang: true, error: e.message });
      return c.json({ error: 'The track check is busy. Try again in a moment.', code: 'check_unavailable' }, 503);
    }
  });

  /**
   * One model turn that changes `code` as `ask` says, on the visitors' model and bounds, each round a `visitor` cost
   * taken off the `hold` (set by the caller, cleared here). The changed code, or '' when the turn failed, was cut, or
   * wrote code that does not play. Shared by the home page's free change and a shared track's (demo/shareChange.ts).
   */
  const changeTurn = async (t: { client: StreamClient; vid: string; code: string; ask: string; preface: string; hold: string; holdUsd: number }): Promise<{ code: string; spent: number }> => {
    const { client } = t;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), TURN_TIMEOUT_MS);
    let spent = 0;
    let code = '';
    try {
      await runAgent(
        { code: t.code, selection: null, message: t.ask, history: [], deep: false, inspectReport: null, preface: t.preface },
        {
          client,
          model: TRY_MODEL.model, effort: TRY_MODEL.effort, maxRounds: TRY_MODEL.maxRounds, maxTokens: TRY_MODEL.maxTokens,
          checkUser: key(t.vid),
          signal: ac.signal,
          usage: {
            record: async (model, u) => {
              const cost = await deps.ledger.record(null, null, model, u, { audience: 'visitor', visitorId: t.vid });
              spent += cost;
              deps.reservations.set(t.hold, Math.max(0, t.holdUsd - spent), 'visitor');
              return cost;
            },
            spentToday: async () => spent,
            // bounded by the rounds and tokens above, inside the hold taken for this change
            assertUnderCap: async () => {},
          },
          requestAnalysis: async () => { throw new Error('listening is not available here'); },
          // only a finished change whose code plays (no failed check, not a part of a cut reply) replaces the track
          emit: (e) => { if (e.type === 'proposal') code = e.partial || e.check || !e.code.trim() ? '' : e.code; },
        },
      );
    } catch (e) {
      code = '';
      log.warn('visitor change failed', { err: e });
    } finally {
      clearTimeout(timer);
      deps.reservations.clear(t.hold);
    }
    return { code, spent };
  };

  // The track's one free change, with no account. Only the phone that made the track (its signed cookie and the
  // track's id together), one change per track, on the visitors' model and budget. See the notes at the top.
  const changeIpKey = (ip: string) => `tryChangeIp:${ip}`;
  const changeIpRule = { limit: CHANGE_PER_IP, windowSec: 24 * 3600 };
  const changing = new Set<string>();
  const takeIpTurn = async (ip: string) => (await hitRate(deps.db, changeIpKey(ip), changeIpRule, deps.now())).ok;
  const giveBackIpTurn = async (ip: string) => {
    await deps.db.query('update rate_limits set count = greatest(count - 1, 0) where key = $1 and window_start = $2',
      [changeIpKey(ip), new Date(Math.floor(deps.now().getTime() / 864e5) * 864e5)]).catch(() => {});
  };
  app.post('/api/try/:id/change', byIp, async (c) => {
    const vid = await visitor(c);
    const id = c.req.param('id');
    const parsed = changeBody.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) return c.json({ error: 'Say what to change, in a few words.', code: 'invalid' }, 400);
    const chip = 'chip' in parsed.data ? parsed.data.chip : null;
    const ask = 'chip' in parsed.data ? CHANGE_CHIPS[parsed.data.chip] : parsed.data.change;
    const mine = async () => (await deps.db.query<SongRow>(`select ${SONG_COLUMNS} from visitor_songs where id = $1 and visitor_id = $2`, [id, vid])).rows[0] ?? null;
    const row = await mine();
    // another phone's track (or none): the same answer as a track that is gone
    if (!row) return c.json({ error: 'That track is gone.', code: 'not_found' }, 404);
    // used already (another tab, a reload, a second tap): the changed track again, and no model call
    if (row.changed_code !== null) { const { song, change } = present(row); return c.json({ song, change, used: true, ...packs }); }
    if (row.kept) return c.json({ error: 'This track is in an account now. Change it there.', code: 'kept' }, 409);
    if (changing.has(id)) return c.json({ error: 'Your track is still being changed.', code: 'busy' }, 409);
    changing.add(id);
    try { return await makeChange(c, vid, row, ask, chip); } finally { changing.delete(id); }
  });
  const makeChange = async (c: Context<AppEnv>, vid: string, row: SongRow, ask: string, chip: ChangeChip | null, preface = FREE_CHANGE_PREFACE) => {
    const hold = `${key(vid)}:change:${++requests}`;
    const holdUsd = changeHoldUsd(row.code.length);
    /** `left`: whether the track's free change can still be asked (false once its tries are used). */
    const fallback = async (why: string, left: boolean) => {
      deps.reservations.clear(hold);
      await count('change-fallback').catch(() => {});
      log.info('visitor change fallback', { why });
      return c.json({ fallback: true, left });
    };
    if (row.change_tries >= CHANGE_TRIES) return fallback('tries used', false);
    const client = await deps.client({ thread: {} });
    if (!client) return fallback('no key', true);
    const refused = await visitorRefusal(deps.db, deps.limits, hold, deps.now(), { estimateUsd: holdUsd, reservations: deps.reservations });
    if (refused) return fallback(`budget ${refused}`, true);
    // the hold from here on: two changes started at the same moment both count against the budget
    deps.reservations.set(hold, holdUsd, 'visitor');
    const ip = clientIp(c);
    if (!(await takeIpTurn(ip))) return fallback('ip limit', true);
    // this turn's place among the track's tries, taken in the database before the model is called: tabs, reloads and
    // a second server (during a release) cannot start more than CHANGE_TRIES between them
    const claimed = await deps.db.query<{ change_tries: number }>(
      `update visitor_songs set change_tries = change_tries + 1
        where id = $1 and visitor_id = $2 and changed_code is null and kept_by is null and change_tries < $3
        returning change_tries`, [row.id, vid, CHANGE_TRIES]);
    if (!claimed.rows[0]) {
      // not counted against the IP: no model turn was started
      await giveBackIpTurn(ip);
      const now = (await deps.db.query<SongRow>(`select ${SONG_COLUMNS} from visitor_songs where id = $1 and visitor_id = $2`, [row.id, vid])).rows[0];
      if (now && now.changed_code !== null) { deps.reservations.clear(hold); const { song, change } = present(now); return c.json({ song, change, used: true, ...packs }); }
      return fallback('tries used', false);
    }
    const left = claimed.rows[0].change_tries < CHANGE_TRIES;
    const { code, spent } = await changeTurn({ client, vid, code: row.code, ask, preface, hold, holdUsd });
    // what the turn cost is the track's cost too, whether or not the change was made
    if (spent > 0) await deps.db.query('update visitor_songs set cost_usd = cost_usd + $2 where id = $1', [row.id, spent]).catch(() => {});
    if (!code || code === row.code) return fallback('no change', left);
    // written once: a change finished at the same moment by another server keeps its own, and this one is dropped.
    // Never onto a track an account took while the model worked: the account holds the first version, and so does this row
    await deps.db.query(
      `update visitor_songs set changed_code = $3, change_request = $4, change_chip = $5, changed_at = $6
        where id = $1 and visitor_id = $2 and changed_code is null and kept_by is null`, [row.id, vid, code, ask, chip, deps.now()]);
    const saved = (await deps.db.query<SongRow>(`select ${SONG_COLUMNS} from visitor_songs where id = $1 and visitor_id = $2`, [row.id, vid])).rows[0];
    if (!saved || saved.changed_code === null) return fallback('gone', false);
    await count('changed').catch(() => {});
    const { song, change } = present(saved);
    return c.json({ song, change, ...packs });
  };

  // the same one free change, of one of the Learn pages' examples (demo/exampleChange.ts)
  registerExampleChange(app, {
    byIp, examples: exampleList(deps.appDist),
    parse: (body) => { const r = changeBody.safeParse(body); return r.success ? r.data : null; },
    change: async (c, example, asked) => {
      const vid = await visitor(c);
      const mine = async () => (await deps.db.query<SongRow>(`select ${SONG_COLUMNS} from visitor_songs where visitor_id = $1 and example = $2`, [vid, example.key])).rows[0] ?? null;
      let row = await mine();
      if (row && row.changed_code !== null) { const { song, change } = present(row); return c.json({ song, change, used: true, ...packs }); }
      if (row?.kept) return c.json({ error: 'This track is in an account now. Change it there.', code: 'kept' }, 409);
      const busy = `${vid}:${example.key}`;
      if (changing.has(busy)) return c.json({ error: 'Your track is still being changed.', code: 'busy' }, 409);
      changing.add(busy);
      try {
        if (!row) {
          // no row for an ask that cannot be answered now (a script with new cookies would only fill the table)
          const start = new Date(Math.floor(deps.now().getTime() / 864e5) * 864e5);
          const used = (await deps.db.query<{ count: number }>('select count from rate_limits where key = $1 and window_start = $2', [changeIpKey(clientIp(c)), start])).rows[0]?.count ?? 0;
          if (used >= CHANGE_PER_IP || !(await deps.client()) || await visitorRefusal(deps.db, deps.limits, key(vid), deps.now(), { estimateUsd: changeHoldUsd(example.code.length), reservations: deps.reservations })) {
            await count('change-fallback').catch(() => {});
            return c.json({ fallback: true, left: false });
          }
          await deps.db.query('insert into visitor_songs (id, visitor_id, request, code, example) values ($1, $2, $3, $4, $5) on conflict (visitor_id, example) where example is not null do nothing',
            [newId(12), vid, example.name, example.code, example.key]);
          row = (await mine())!;
        }
        return await makeChange(c, vid, row, 'chip' in asked ? CHANGE_CHIPS[asked.chip] : asked.change, 'chip' in asked ? asked.chip : null, EXAMPLE_CHANGE_PREFACE);
      } finally { changing.delete(busy); }
    },
  });

  // signed in (not public): the editor opened /open?try=<id> and made the copy; the song is marked as kept, with the
  // project it became. Only the account that holds the copy can: the project must be its own and have the song's code
  // in it, or the first account to ask would take the song from the person who made it. And only for the maker
  // (below): a copy made from a shared address answers { kept: false } and marks nothing.
  app.post('/api/try/:id/kept', async (c) => {
    let projectId: string | null = null;
    try { const p = ((await c.req.json()) as { projectId?: unknown }).projectId; if (typeof p === 'string' && p.length <= 64) projectId = p; } catch { /* no body */ }
    const user = c.get('user').id;
    const copy = projectId && await deps.db.query(
      `select 1 from visitor_songs s
         join projects p on p.owner_id = $2 and p.slug = $3 and p.trashed_at is null
        where s.id = $1 and exists (select 1 from versions v where v.project_id = p.id and (v.code = s.code or v.code = s.changed_code))`,
      [c.req.param('id'), user, projectId]);
    if (!copy || !copy.rowCount) return c.json({ error: 'That track is not in this account.', code: 'not_found' }, 404);
    // Only the person who made the track takes it out of the visitors' hands: this browser made it (its signed
    // cookie), or the maker sent it to this account's address with "Send to my laptop" and that link was opened.
    // Anyone else who opened its address (the card's "Share link") has their own copy, and the track stays the
    // maker's: its free change and its place in the maker's first account are not theirs to end.
    const vid = await getSignedCookie(c, deps.sessionSecret, VISITOR_COOKIE);
    const made = typeof vid === 'string'
      && Boolean((await deps.db.query('select 1 from visitor_songs where id = $1 and visitor_id = $2', [c.req.param('id'), vid])).rowCount);
    const sent = !made && Boolean((await deps.db.query(
      `select 1 from laptop_links l join users u on u.id = $2
        where l.try_id = $1 and l.used_at is not null and person_address(l.email) = person_address(u.email)`, [c.req.param('id'), user])).rowCount);
    if (!made && !sent) return c.json({ ok: true, kept: false });
    await markKept(deps.db, c.req.param('id'), user, projectId);
    return c.json({ ok: true, kept: true });
  });
  // signed in: the project this account already made from the song (kept once on the laptop, then again on the
  // phone with the same address): the editor opens it instead of making a second copy
  app.get('/api/try/:id/kept', async (c) => {
    const r = await deps.db.query<{ kept_project: string | null }>('select kept_project from visitor_songs where id = $1 and kept_by = $2', [c.req.param('id'), c.get('user').id]);
    return c.json({ projectId: r.rows[0]?.kept_project ?? null });
  });

  app.post('/api/try/event', byIp, async (c) => {
    let step = '';
    try { step = String(((await c.req.json()) as { step?: unknown }).step ?? ''); } catch { /* bad body */ }
    if (!STEPS.has(step)) return c.json({ error: 'unknown step' }, 400);
    if (!fromMonitor(c)) await count(step);
    // "Keep this song" marks a later sign-up as coming from it, unless a /go link came first
    if (step === 'keep' && !cleanSource(getCookie(c, SOURCE_COOKIE))) {
      setCookie(c, SOURCE_COOKIE, 'try', { path: '/', maxAge: 30 * 24 * 3600, httpOnly: true, secure: deps.secureCookies, sameSite: 'Lax' });
    }
    return c.json({ ok: true });
  });

  // a friend's one free change to a shared track (/s/<id>), on the machinery above
  registerShareChange(app, deps, {
    byIp, packs,
    visitor: (c, create) => (create ? visitor(c) : cookieVisitor(c)),
    ipHash: (c) => createHash('sha256').update(`shawarma-visitor:${clientIp(c)}`).digest('hex').slice(0, 16),
    chips: CHANGE_CHIPS, changeBody, changeTries: CHANGE_TRIES, changeHoldUsd,
    holdKey: (vid, kind) => `${key(vid)}:${kind}:${++requests}`,
    takeIpTurn, giveBackIpTurn,
    newId: () => newId(12),
    count, changeTurn,
  }, deps.alert);
}

/** Marks a visitor song as kept by `userId` (the editor's /open?try=<id> made the copy). */
export async function markKept(db: Queryable, id: string, userId: string, projectId: string | null = null): Promise<void> {
  await db.query('update visitor_songs set kept_by = $2, kept_at = now(), kept_project = $3 where id = $1 and kept_by is null', [id, userId, projectId]);
}

/** How long a song made before signing up is kept (kept songs live on as the account's project). */
export const VISITOR_SONG_DAYS = 90;

/** Drops songs made before signing up that are older than VISITOR_SONG_DAYS (the daily purge_auth job). */
export async function purgeVisitorSongs(db: Queryable, now = new Date()): Promise<number> {
  const r = await db.query('delete from visitor_songs where created_at < $1', [new Date(now.getTime() - VISITOR_SONG_DAYS * 864e5)]);
  return r.rowCount ?? 0;
}
