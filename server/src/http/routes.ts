import path from 'node:path';
import type { Audience } from '../billing/budgets';
import { randomUUID } from 'node:crypto';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import { arabicHint, friendlyApiError, LEADS, MAQAMAT, RHYTHMS, type AnalysisReport, type ArabicCard, type ArabicPicks, type ChatEvent, type FriendlyError } from '@shawarma/shared';
import { ANALYSIS_TIMEOUT_MS, APP_PORTS, HOSTED_MAX_OUTPUT_TOKENS, MODEL, PORT, REPLY_LIMIT_MS, resolveExportConcurrency, UPLOADS_DIR } from '../config';
import { CheckHangError, CheckSupersededError, CheckUnavailableError, inspect, knownSounds, precheck, queryEvents, type CheckCaller } from '../check/client';
import { registerClips } from '../clips/routes';
import { forgetProject, queueProposalIndex, queueSongIndex, searchFor, type SearchSetup } from '../search/wire';
import { forgetDecision, forgetDecisions, learnedPreface, learningEnabled, listDecisions, rememberedDecisions, setLearning } from '../search/learning';
import { pickStarter } from '../ai/starter';
import { runAgent, type ClientOptions, type StreamClient } from '../ai/agent';
import { BOARD_NOTE } from '../ai/prompt';
import { nextHistory, PREVIOUS_TURN_STOPPED_NOTE, SHORT_REPLY_NOTE, type StoredHistory } from '../ai/history';
import { SpendStopError, turnReserveUsd, type UsageLedger, type UsageMeter } from '../ai/usage';
import { TIER_MODELS } from '../ai/router';
import { localOwner, type AppEnv } from '../auth/context';
import type { Db } from '../db';
import type { LocalFileStore } from '../files';
import { KEY_PATTERN, keyHint, type KeyStore } from '../ai/keystore';
import { KeyRejectedError } from '../ai/anthropic';
import type { SettingsFile } from '../settings';
import { ConflictError, InvalidIdError, NotFoundError, ProjectLimitError, ProjectStore, StaleVersionError } from '../projects/store';
import { createGroup, deleteGroup, listGroups, projectNote, readPalette, savePalette, setSongGroup, updateGroup } from '../projects/groups';
import { applyEdits, catalogue, PALETTE_LIMITS, PALETTE_MODEL, suggestPalette, suggestRole, type Catalogue } from '../projects/palette';
import { decisionPreface } from '../ai/decisions';
import { arabicCard, arabicFallback } from '../ai/arabicCheck';
import { alwaysBestSetting, pickModel, recordTurn, setAlwaysBest } from '../ai/routing';
import { queueEmail, SEND_EMAIL_JOB } from '../email/jobs';
import { registerExportRoutes, type UploadOptions } from './exports';
import { registerPartsRoutes } from './parts';
import { registerProjectRoutes } from './projectRoutes';
import { authBodyLimit, localOnly, sizeLimits } from './guard';
import { registerAppStatic } from './appStatic';
import { registerPushWorker } from './pushWorker';
import { pushConfig, pushOn } from '../push/config';
import { registerPush } from '../push/routes';
import { PushService } from '../push/service';
import { onOwnerNotified } from '../shares/pass';
import { registerAiFiles } from './aiFiles';
import { registerKits } from './kits';
import { registerSampleRoutes } from './samples';
import { createLimiter, hitRate, LIMITS, type RateRule } from '../auth/limits';
import { registerGoogleAuth } from '../auth/google';
import { registerEmailCodeAuth } from '../auth/emailCode';
import { registerLaptopLink } from '../auth/laptopLink';
import { Mailer } from '../email/mailer';
import { hasSession, requireUser } from '../auth/requireUser';
import { readSession, sampleTokens, sessionToken } from '../auth/sessions';
import { checkAllowance, countTasteReply } from '../billing/allowance';
import { chargeTopUps } from '../billing/topups';
import { passCards } from '../billing/passes';
import { TRACK_PRICE_USD, trackOfferStopped } from '../billing/trackPurchase';
import { SpendReservations, spendRefusal, type SpendPool } from '../billing/spend';
import { changesFor, FREE_TASTE, PLAN_PRICES, PLANS, PRICES, TRIAL } from '../billing/plans';
import { legalUpdates, registerAccountRoutes } from './account';
import { registerTrashRoutes } from './trash';
import { billingStatus, registerBilling, WEBHOOK_PATH } from '../billing/routes';
import { createSarGuard, sarSwitchOn, switchedSarGuard, visitorCountry } from '../billing/localPrice';
import { adminSet, live, liveSet, setting } from '../appSettings/store';
import { alertSender, type AlertSender } from '../alerts';
import { planGate, takeMp3 } from '../billing/entitlements';
import { deepLimit, exportRoom, type HostedDeps, planOf, planRoom, projectLimit, type Refusal, sampleQuota, songExportLimit, storageLimit } from './hosted';
import { nicknameOf } from '../shares/shares';
import { requestLog, routeOf } from './requestLog';
import { log } from '../log';
import { reportError } from '../monitoring';
import { isAdmin } from '../operator/admin';
import { onSignIn, registerAdmin, registerFunnelHooks, soundLibrary } from '../operator/routes';
import { registerErrorIntake, registerReportIntake } from '../operator/errors';
import { CSP_REPORT_PATH, registerCspReports } from './cspReports';
import { registerForms } from './forms';
import { registerSourceLinks } from '../operator/sources';
import { appAction, commandList, expandChat } from '../commands/registry';
import { isPublicShareApi, registerShares } from '../shares/routes';
import { dailyConfig, listenWith, trackMaker } from '../daily/machine';
import { registerFeeds } from '../feeds/routes';
import { isPublicTrackMailApi, isTrackMailHook, registerTrackMail, type TrackMail } from '../trackMail/routes';
import { trackMailConfig } from '../trackMail/trackMail';
import { isPublicDailyApi, registerDaily, type DailyTrackMachine } from '../daily/routes';
import { LIBRARY_PREFACE, LIBRARY_VISITOR_ID, libraryConfig, loopConfig, loopRenderer, LOOP_PREFACE, LOOP_VISITOR_ID } from '../library/machine';
import { isPublicCertificateApi, registerCertificates } from '../certificates/routes';
import { isPublicTableApi, registerTable } from '../table/routes';
import { isPublicLibraryApi, registerLibrary, type LibraryMachines } from '../library/routes';
import { registerMachinesRoom } from '../machines/room';
import { cachedMachinePages, filterLlms, filterMachineLinks, filterRobots, registerMachinePages, type MachinePages } from '../machines/presence';
import type { RenderFn } from '../render';
import { isPublicTryApi, registerTry } from '../demo/tryRoutes';
import { comebackConfig, markComebackOpened, versionMaker } from '../email/comeback';
import { isMailHook, MAIL_EVENTS_PATH, registerComebackMail, type ComebackMail } from '../email/comebackRoutes';
import { weeklyConfig } from '../email/weekly';
import { registerWeek, registerWeekAdmin } from '../week/routes';
import { houseEmails } from '../operator/funnel';
import { registerAgentApi, type AgentApi } from '../agentApi';
import type { AgentApiOptions } from '../agentApi/options';
import { CACHE_DIR } from '../config';
import { AGENT_LIMITS } from '../agentApi/options';
import { headerLang, rememberLang, requestLang, translateAnswers, translateMessage } from '../i18n';

class BadRequestError extends Error {}

/** The global cap raises one alert per UTC day it is hit (logged, and posted to Discord when SHAWARMA_DISCORD_ALERTS_WEBHOOK is set). */
let capWarnedDay = '';
function warnGlobalCap(capUsd: number, at: Date, alert: AlertSender) {
  const day = at.toISOString().slice(0, 10);
  if (day === capWarnedDay) return;
  capWarnedDay = day;
  void alert(`AI budget for everyone not paying is spent for ${day}; their chat is paused until midnight UTC, paying Pro is not affected. Add extra money in Admin, AI spending: /admin/ai-spending`);
}

/** The trial pool's cap, likewise once per UTC day it is hit. */
let trialCapWarnedDay = '';
function warnTrialCap(capUsd: number, at: Date, alert: AlertSender) {
  const day = at.toISOString().slice(0, 10);
  if (day === trialCapWarnedDay) return;
  trialCapWarnedDay = day;
  void alert(`AI budget for the trial is spent for ${day}; trial chat is paused until midnight UTC, paying Pro is not affected. Add extra money in Admin, AI spending: /admin/ai-spending`);
}

/** The free replies' pool cap, likewise once per UTC day it is hit. */
let tasteCapWarnedDay = '';
function warnTasteCap(capUsd: number, at: Date, alert: AlertSender) {
  const day = at.toISOString().slice(0, 10);
  if (day === tasteCapWarnedDay) return;
  tasteCapWarnedDay = day;
  void alert(`AI budget for Free's free replies is spent for ${day}; free replies are paused until midnight UTC, trials and Pro are not affected. Add extra money in Admin, AI spending: /admin/ai-spending`);
}

/** Problems with the company's Anthropic key or account: one alert per kind per hour (logged, and posted to Discord). */
const OPERATOR_ALERT_EVERY_MS = 60 * 60 * 1000;
const operatorWarnedAt = new Map<string, number>();
function warnOperator(kind: NonNullable<FriendlyError['operator']>, raw: string, at: Date, alert: AlertSender) {
  const last = operatorWarnedAt.get(kind) ?? -Infinity;
  if (at.getTime() - last < OPERATOR_ALERT_EVERY_MS) return;
  operatorWarnedAt.set(kind, at.getTime());
  // the API's own error type and message (never the key); the person only saw "unavailable"
  const m = /^(\d{3})\b\s*(.*)$/s.exec(raw.trim());
  let detail = raw.trim().slice(0, 300);
  try { const b = JSON.parse(m?.[2] ?? ''); detail = `${m![1]} ${b.error?.type ?? ''}: ${b.error?.message ?? ''}`.slice(0, 300); } catch { /* keep the raw text */ }
  const what = kind === 'auth' ? 'Anthropic refused the company API key' : 'the Anthropic account is out of credit or over its spend limit';
  void alert(`AI unavailable: ${what} (${detail}); chat fails for everyone until it is fixed`);
}

/** The server is shutting down: refused with 503 (the app says to try again). */
const RESTARTING = 'Shawarma is restarting. Try again in a minute.';
/** A reply a restart had to cut (fix 7): it is not counted against the person, and they send it again. */
const RESTARTED_REPLY = 'Shawarma restarted while writing this reply, so it stopped. It was not counted: send it again.';
/** A 500 the code did not expect: the details stay in the log and the error report, never in the answer. */
export const SERVER_ERROR_MESSAGE = 'Something went wrong on our side. Try again in a moment.';
/** An album palette suggestion asked while a reply (or another suggestion) of the same person runs. */
export const PALETTE_BUSY_MESSAGE = 'Shawarma is still working on your last request. Try again when it finishes.';
/** What the person's running reply says it works on, while album sounds are being chosen. */
const PALETTE_WORK = "your album's sounds";

/** Rate rules of the routes in this file (auth/limits.ts keeps the shared ones), per signed-in user. */
export const HTTP_RATES = {
  /** "Send to my laptop" (POST /api/desktop-link): each request may queue an email. */
  desktopLink: { limit: 10, windowSec: 24 * 60 * 60 },
  /** Listening results from the browser (POST /api/analysis/:id): a reply asks for a few at a time. */
  analysis: { limit: 300, windowSec: 10 * 60 },
} as const satisfies Record<string, RateRule>;
const HTTP_RATE_WHAT: Record<keyof typeof HTTP_RATES, string> = { desktopLink: 'links sent to a computer', analysis: 'listening results' };
const waitText = (sec: number) => (sec < 90 ? `${sec} seconds` : sec < 90 * 60 ? `${Math.ceil(sec / 60)} minutes` : `${Math.ceil(sec / 3600)} hours`);

/** Cached model conversations kept in memory (the oldest used goes first); the database keeps them all. */
const HISTORY_CACHE_MAX = 500;

/** Longest track code the app's routes take (save, accept, chat, checks): the agent API's limit too. */
export const MAX_CODE_CHARS = AGENT_LIMITS.maxCodeChars;
/** What the assistant is told when it asks to listen and the page is not there to render the audio. */
const PAGE_GONE = 'The page is closed, so listening is not possible now. Carry on without it.';
/** Longest chat message, in characters. */
export const MAX_MESSAGE_CHARS = 20_000;
/** Longest project name (rename and duplicate have the same rule). */
export const MAX_NAME_CHARS = 100;
const codeText = z.string().max(MAX_CODE_CHARS, `The track code is longer than ${MAX_CODE_CHARS} characters. Make it shorter first.`);
const nameBody = z.object({ name: z.string().trim().min(1).max(MAX_NAME_CHARS), code: codeText.optional() });
const nameOnlyBody = z.object({ name: z.string().trim().min(1).max(MAX_NAME_CHARS) }).strict();
// baseVersionId: the version the client's code is based on; a save is refused (409) once it is not the newest
const saveBody = z.object({ code: codeText, message: z.string().max(10_000).optional(), baseVersionId: z.string().max(100).nullable().optional() });
const acceptBody = saveBody.extend({
  // the proposal this accept decides, recorded in chat.jsonl (with how many of its changes were taken)
  proposalId: z.string().max(200).optional(),
  accepted: z.number().int().min(0).optional(),
  total: z.number().int().min(0).optional(),
});
const decisionBody = z.object({
  proposalId: z.string().min(1).max(200),
  status: z.enum(['rejected', 'reverted']),
  reason: z.string().max(2000).optional(),
  versionId: z.string().max(100).optional(),
}).strict();
const learningBody = z.object({ enabled: z.boolean() }).strict();
/** `typing`: an editor check made while typing; a newer one from the same person replaces it while it waits. */
const inspectBody = z.object({ code: codeText, projectId: z.string().max(200).optional(), typing: z.boolean().optional() });
const chatBody = z.object({
  code: codeText,
  message: z.string().max(MAX_MESSAGE_CHARS),
  selection: z.object({ from: z.number(), to: z.number() }).nullable().optional(),
  deep: z.boolean().optional(),
  // how the selection reads to the user ("Lines 3–7 · Drums"), kept with the message for the chat view
  scope: z.string().max(200).optional(),
  // stop the reply still working in another song and run this one (the app offers it after a long wait)
  takeover: z.boolean().optional(),
  // Settings > Replies: 'short' asks for Simplified Technical English with few words ('explain', the default, as before)
  style: z.enum(['explain', 'short']).optional(),
  // the app says what the request is for: 'board' = a set of looping scenes (ai/prompt.ts BOARD_NOTE goes with the
  // request). Only what the app sends: the person's words are never read for it. One ordinary reply.
  intent: z.enum(['board']).optional(),
  // first sound fast, asked for by a page that can play them: `starter`, a shipped groove to play at once (only a
  // track's first request gets one); `steps`, the reply's edits as they are ready ('step' events)
  starter: z.boolean().optional(),
  steps: z.boolean().optional(),
  // Arabic mode's picks (shared/arabic.ts): an instruction for the model with the exact notes, and a check of the notes after
  arabic: z.object({
    maqam: z.enum(MAQAMAT.map((m) => m.id) as [string, ...string[]]).optional(),
    rhythm: z.enum(RHYTHMS.map((r) => r.id) as [string, ...string[]]).optional(),
    lead: z.enum(LEADS.map((l) => l.id) as [string, ...string[]]).optional(),
  }).optional(),
});
const keyBody = z.object({ key: z.string() });
// a message added while a reply runs: the app's id for it (to mark it read) and the words
const steerBody = z.object({ id: z.string().regex(/^[\w-]{1,64}$/), text: z.string().trim().min(1).max(4000) });
/** Most messages waiting in one reply's inbox (more go next, as their own message). */
const MAX_STEERS = 10;
const settingsBody = z.object({ dailyCapUsd: z.number().finite().min(0).max(10_000) }).strict();
const num = z.number().finite();
// how a stretch sounds (ToneLevels), measured in the browser for the assistant's listening
const share = z.number().finite().min(0).max(1);
const tone = z.object({
  lufs: num, bands: z.object({ bass: share, lowMid: share, mid: share, high: share }), width: share, onsetsPerSec: num, crestDb: num,
});
// shape of AnalysisReport (@shawarma/shared) or an error from the browser
/** Most sections one analysis report carries (the browser sends one per section of the track). */
export const MAX_ANALYSIS_SECTIONS = 256;
const analysisReport = z.object({
  fromSec: num,
  toSec: num,
  peakDb: num,
  clipped: num,
  sections: z.array(z.object({ label: z.string().max(200), peakDb: num, rmsDb: num, clipped: num, startSec: num.optional(), endSec: num.optional(), tone: tone.optional() })).max(MAX_ANALYSIS_SECTIONS),
  tone: tone.optional(),
});
const analysisBody = z.union([z.object({ error: z.string().max(2000) }), analysisReport]);

async function body<T extends z.ZodTypeAny>(c: { req: { json(): Promise<unknown> } }, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try { raw = await c.req.json(); } catch { throw new BadRequestError('invalid JSON body'); }
  const r = schema.safeParse(raw);
  if (!r.success) throw new BadRequestError(r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  return r.data;
}

/** A fixed client (tests), or a factory called per chat with the stored API key (and, for a chat's rounds, a thread). */
type ClientSource = StreamClient | ((apiKey: string, opts?: ClientOptions) => StreamClient);

export const NO_KEY_MESSAGE = 'Add your Anthropic API key in Settings';

export interface AppDeps {
  db: Db;
  /** Where samples and exports live (SHAWARMA_DATA_DIR). */
  files: LocalFileStore;
  /** AI spend per user (usage_events) and the daily cap. */
  ledger: UsageLedger;
  /** Default: a ProjectStore on `db` and `files`. */
  store?: ProjectStore;
  /** Signs each request in (sets `c.get('user')`); default: the local-mode owner (localOwner). */
  auth?: MiddlewareHandler<AppEnv>;
  client: ClientSource;
  keys: KeyStore;
  /** Checks a key against the API before it is stored; throws KeyRejectedError if the API refuses it. */
  verifyKey(key: string): Promise<void>;
  /** SHAWARMA_FAKE_AI: scripted model, no key needed, keys are not verified. */
  fakeAi?: boolean;
  /** The longest one reply may run before the server ends it (default REPLY_LIMIT_MS, config.ts). */
  replyLimitMs?: number;
  /** Persists settings changed in the app (daily cap). */
  settings?: SettingsFile;
  /** Ports whose localhost origins may call the API: the app's (default APP_PORTS) and this server's (default PORT). */
  appPorts?: number[];
  serverPort?: number;
  /** Export upload temp dir and limits (default CACHE_DIR/uploads). */
  uploads?: Partial<UploadOptions>;
  /** Song pre-flight (tests inject one; default: the evaluation sandbox). */
  precheck?: (code: string, who: CheckCaller) => Promise<object>;
  /** The sounds a track plays, for its certificate (tests pass a fake). */
  inspectTrack?: (code: string, who: CheckCaller) => Promise<{ sounds: string[] }>;
  /** Built app (app/dist) to serve next to the API (production); omitted: API only. */
  appDist?: string;
  /** Hosted: the render worker, for the daily track machine's render and loudness checks (daily/machine.ts); omitted: they do not run. */
  render?: RenderFn;
  /** IndexNow's key (SHAWARMA_INDEXNOW_KEY, http/aiFiles.ts): its key file is served only when it is set. */
  indexNowKey?: string | null;
  /** Google Connected Console's domain proof tokens (http/aiFiles.ts), or null: off. */
  googleConnectedAppsTokens?: string[] | null;
  /** Hosted: where old builds' /assets/* files are kept (assetArchive.ts); set together with appDist. */
  assetArchive?: string;
  /**
   * Hosted mode (SHAWARMA_MODE=hosted): Google sign-in and sessions (requireUser unless `auth` is
   * given), the CSRF/Origin check on PUBLIC_URL, billing, plan and storage limits, rate limits, and the
   * company key (passed as `keys`). Omitted: local mode.
   */
  hosted?: HostedDeps;
  /** Example search for the assistant and the indexing of saved songs (omitted: no search tool). */
  search?: SearchSetup;
  /** Operator alerts (default: the alert email, else log only). */
  alert?: AlertSender;
  /** Picks the model per chat request (ai/router.ts); omitted or false: every request uses MODEL. */
  routing?: boolean;
  /** The sound names that play (album palettes pick from them); default: the check service's list. */
  soundNames?: () => Promise<Iterable<string> | null>;
  /** Hosted: the agent API's render worker, metadata fetcher and limits (agentApi/options.ts); tests give fakes. */
  agentApi?: Partial<AgentApiOptions>;
}

const warnIndex = (e: Error) => log.warn('example search indexing failed', { err: e });

/** The signed-in user's id (set by the auth middleware on every /api request). */
export const userId = (c: Context<AppEnv>) => c.get('user').id;

export interface AppLifecycle {
  /**
   * Graceful shutdown: refuse new chats and exports (503), let the running chats finish for up to `finishMs` (default
   * two thirds of `timeoutMs`), then stop the ones still running (their usage so far is recorded, but not counted
   * against the person: fix 7) and wait up to `timeoutMs` in all for them and for exports being finished.
   */
  drain(timeoutMs: number, finishMs?: number): Promise<{ chats: number; exports: number }>;
}

/** How long a new message waits for the reply it takes over from to let go (it stops within a moment). */
const TAKEOVER_WAIT_MS = 10_000;

export function createApp(deps: AppDeps): Hono<AppEnv> & { lifecycle: AppLifecycle; agentApi: AgentApi | null; comebackMail: ComebackMail | null; trackMail: TrackMail | null; push: PushService | null; dailyTrack: DailyTrackMachine | null; library: LibraryMachines | null } {
  const app = new Hono<AppEnv>();
  const store = deps.store ?? new ProjectStore(deps.db, deps.files);
  const pending = new Map<string, { resolve: (r: AnalysisReport) => void; reject: (e: Error) => void }>();
  // per-project model conversation: kept in model_histories, cached here (keyed by owner and project name, with
  // the project's uuid: a new project that takes a deleted one's name never gets its conversation)
  const histories = new Map<string, { uuid: string; history: StoredHistory<any> }>();
  const key = (owner: string, id: string) => `${owner}\u0000${id}`;
  const loadHistory = async (owner: string, id: string, uuid: string): Promise<StoredHistory<any>> => {
    const cached = histories.get(key(owner, id));
    if (cached?.uuid === uuid) {
      // most recently used last, so the cap below drops the oldest
      histories.delete(key(owner, id));
      histories.set(key(owner, id), cached);
      return cached.history;
    }
    if (cached) histories.delete(key(owner, id));
    const stored = await store.readModelHistory(owner, id);
    return stored ?? { messages: [], requests: [] };
  };
  const cacheHistory = (owner: string, id: string, uuid: string, history: StoredHistory<any>) => {
    histories.delete(key(owner, id));
    histories.set(key(owner, id), { uuid, history });
    while (histories.size > HISTORY_CACHE_MAX) histories.delete(histories.keys().next().value!);
  };
  // replies in flight: by project (owner + id) and, hosted, by person (one at a time, across projects);
  // `released` settles when the reply has let go, so a new message can take over from it
  // `inbox`: messages the person added while it runs (POST .../chat/steer), read by the agent at its next step;
  // `reading` turns false once the agent is done, so a later message is refused (the app sends it next instead)
  type Held = { ac: AbortController; released: Promise<void>; inbox: { id: string; text: string }[]; reading: boolean; song: string };
  const held = new Map<string, Held>();
  const heldByUser = new Map<string, Held>();
  const running = new Map<string, AbortController>(); // their stop switches (POST .../chat/stop)
  // replies not yet in the stored chat (running, or being written to it), by project: a page that lost its
  // connection, slept or reloaded asks here and picks the finished reply up (GET .../chat/status)
  const replying = new Map<string, { startedAt: number }>();
  const replyOf = (run: string) => { const r = replying.get(run); return r ? { elapsedMs: Math.max(0, Date.now() - r.startedAt) } : null; };
  const turns = new Set<Promise<unknown>>(); // chats streaming now (graceful shutdown waits for them)
  let draining = false;
  const reservations = new SpendReservations();
  let agentApi: AgentApi | null = null;
  let comebackMail: ComebackMail | null = null;
  let trackMail: TrackMail | null = null;
  let push: PushService | null = null;
  let machinePagesNow: (() => Promise<MachinePages>) | null = null;
  let dailyTrack: DailyTrackMachine | null = null;
  let library: LibraryMachines | null = null;
  const getClient = (apiKey: string, opts?: ClientOptions) => (typeof deps.client === 'function' ? deps.client(apiKey, opts) : deps.client);

  // request id and one access-log line per request
  app.use('*', requestLog());
  // answers to Arabic requests: their error messages in Arabic (i18n/index.ts)
  app.use('*', translateAnswers());
  app.onError((err, c) => {
    if (err instanceof InvalidIdError || err instanceof BadRequestError) return c.json({ error: err.message }, 400);
    if (err instanceof NotFoundError) return c.json({ error: err.message }, 404);
    if (err instanceof ConflictError) return c.json({ error: err.message }, 409);
    if (err instanceof ProjectLimitError) return c.json(err.refusal, 402);
    if (err instanceof CheckUnavailableError) return c.json({ error: err.message, code: 'check_unavailable' }, 503);
    if (err instanceof SpendStopError) return c.json({ error: err.message, code: err.code, ...(err.canUpgrade ? { canUpgrade: true } : {}) }, 402);
    if (err instanceof StaleVersionError) return c.json({ error: err.message, stale: true, headVersionId: err.headVersionId }, 409);
    const ctx = { requestId: c.get('requestId'), route: routeOf(c), method: c.req.method, userId: (c.get('user') as { id?: string } | undefined)?.id };
    log.error('request failed', { requestId: ctx.requestId, route: ctx.route, err });
    reportError(err, ctx);
    // never the raw message: it can carry SQL, addresses or file paths
    return c.json({ error: SERVER_ERROR_MESSAGE, requestId: ctx.requestId }, 500);
  });

  const hosted = deps.hosted;
  const now = () => hosted?.now?.() ?? new Date();
  // who is an admin: the list a test gives, else the Settings page's Admins and the root admin, as they stand now
  const adminEmails: ReadonlySet<string> | null = !hosted ? null
    : hosted.adminEmails ? new Set(hosted.adminEmails.map((e) => e.trim().toLowerCase())) : liveSet(() => adminSet());
  const alert = deps.alert ?? alertSender();

  /** Errors from the Anthropic API as the person sees them; hosted mode alerts the operator about the company key or credit. */
  const explainError = (raw: string): FriendlyError => {
    if (!hosted) return friendlyApiError(raw);
    const f = friendlyApiError(raw, { hosted: true });
    if (f.operator) warnOperator(f.operator, raw, now(), alert);
    return f;
  };
  const warnCap = (r: { cap?: 'global' | 'trial' | 'taste' }) => {
    if (r.cap === 'global') warnGlobalCap(hosted!.globalCapUsd, now(), alert);
    if (r.cap === 'trial') warnTrialCap(hosted!.trialCapUsd, now(), alert);
    if (r.cap === 'taste') warnTasteCap(hosted!.tasteCapUsd, now(), alert);
  };
  /**
   * Hosted: the usage meter of one chat. Before every model round it re-checks the global cap, the
   * person's allowance (or free replies) and the daily pools (the round's expected cost reserved against
   * the shared caps until it is recorded), and stops the turn with the refusal's message when one is
   * reached. `tasted`: a round of this turn on the free replies cost money (the turn counts as one).
   */
  const hostedMeter = (owner: string, projectId: string | null, via: { apiKeyId?: string; oauthConnectionId?: string } = {}): UsageMeter & { tasted(): boolean } => {
    let pool: SpendPool = null;
    let audience: Audience | undefined;
    let tasted = false;
    let bought = false;
    return {
      record: async (model, u) => {
        try {
          const cost = await deps.ledger.record(owner, projectId, model, u, { freeTaste: pool === 'taste', audience, ...via });
          if (pool === 'taste' && cost > 0) tasted = true;
          // what went past the monthly allowance comes out of the person's top-ups
          if (pool !== 'taste') await chargeTopUps(deps.db, owner, cost, now(), { bought }).catch((e) => log.warn('could not charge a top-up', { err: e }));
          return cost;
        } finally { reservations.clear(owner); }
      },
      spentToday: () => deps.ledger.spentToday(owner),
      assertUnderCap: async (estimateUsd = 0) => {
        const r = await spendRefusal(deps.db, hosted!, owner, now(), { estimateUsd, reservations });
        if (r.refusal) {
          warnCap(r.refusal);
          throw new SpendStopError(r.refusal.body.error, r.refusal.body.code, Boolean(r.refusal.body.canUpgrade));
        }
        pool = r.pool;
        audience = r.audience;
        bought = Boolean(r.bought);
        reservations.set(owner, estimateUsd, pool);
      },
      tasted: () => tasted,
    };
  };

  // liveness for Docker, the deploy smoke check and uptime monitors: no session, no Origin rules; says
  // only whether the database answers
  app.get('/health', async (c) => {
    try {
      await deps.db.query('select 1');
      return c.json({ ok: true });
    } catch {
      return c.json({ ok: false }, 503);
    }
  });
  const isWebhook = (method: string, path: string) => method === 'POST' && path === WEBHOOK_PATH;
  /** Requests with no session: Pro's prices, for the public pricing page. */
  // the pricing page and the chat commands page read these signed out
  const isPublic = (method: string, path: string) => ((method === 'GET' || method === 'HEAD') && (path === '/api/pricing' || path === '/api/commands'))
    // the game table plays with no account (table/routes.ts)
    || isPublicTableApi(method, path)
    || (Boolean(hosted) && (isPublicShareApi(method, path) || isPublicTryApi(method, path) || isPublicDailyApi(method, path) || isPublicTrackMailApi(method, path) || isPublicLibraryApi(method, path) || isPublicCertificateApi(method, path) || (method === 'GET' && path === '/api/site/machines')))
    // the browser's error reports (operator/errors.ts), from signed-out pages too
    || (Boolean(hosted) && method === 'POST' && path === '/api/errors')
    // the browsers' Trusted Types reports (http/cspReports.ts), from signed-out pages too
    || (Boolean(hosted) && method === 'POST' && path === CSP_REPORT_PATH)
    // the mail provider's reports about the come-back mails, checked by their signature (email/comebackRoutes.ts)
    || (Boolean(hosted) && method === 'POST' && path === MAIL_EVENTS_PATH);
  const prices = PRICES;
  // riyal prices for visitors in Saudi Arabia: off unless the switch is on (hosted.priceSar when a test gives it, else
  // Admin, Settings as it stands now), and then only what Polar's products agree with
  const makeSar = () => createSarGuard({ on: true, polar: hosted!.polar, products: hosted!.products, alert: (m) => { void alert(m); } });
  const sar = !hosted ? undefined : hosted.priceSar !== undefined ? (hosted.priceSar ? makeSar() : undefined) : switchedSarGuard(() => sarSwitchOn(), makeSar);
  if (sar) void sar.refresh();
  const guard = localOnly([...(deps.appPorts ?? APP_PORTS), deps.serverPort ?? PORT],
    hosted ? { publicOrigin: hosted.publicUrl, exempt: (m, p) => isWebhook(m, p) || isMailHook(m, p) || isTrackMailHook(m, p) || (m === 'POST' && p === CSP_REPORT_PATH) } : undefined);
  app.use('/api/*', guard, sizeLimits);
  const auth = deps.auth ?? (hosted ? requireUser(deps.db, { secureCookies: hosted.secureCookies, now }) : localOwner(deps.db));
  // the Polar webhook has no user: it is checked by its signature
  app.use('/api/*', (c, next) => ((hosted && isWebhook(c.req.method, c.req.path)) || isPublic(c.req.method, c.req.path) ? next() : auth(c, next)));
  registerTable(app, { db: deps.db, now, signedIn: hosted ? hasSession(deps.db) : async () => true, packsUrl: hosted?.packsUrl, limitsOn: Boolean(hosted) && hosted?.rateRules !== null,
    ...(hosted ? { boards: {
      userId: async (c) => (await readSession(deps.db, sessionToken(c)))?.user.id ?? null, adminEmails: adminEmails!, alert, publicUrl: hosted.publicUrl, appDist: deps.appDist, publicHost: new URL(hosted.publicUrl).host,
      security: { publicOrigin: new URL(hosted.publicUrl).origin, samplesOrigin: hosted.samplesOrigin ?? hosted.publicUrl, packsUrl: hosted.packsUrl },
    } } : {}) });
  // our own drum kits, public (the song runtime loads them like a CDN's files)
  registerKits(app);
  // each plan's prices (plans.ts PLAN_PRICES; `prices` is Pro's) and limits, and the trial length: the pricing page and the app
  const paidPlan = (id: 'pro' | 'studio') => ({ prices: PLAN_PRICES[id], changesPerMonth: changesFor(PLANS[id].monthlyAllowanceUsd), maxProjects: PLANS[id].maxProjects, storageBytes: PLANS[id].storageBytes });
  app.get('/api/pricing', async (c) => { c.header('Cache-Control', 'private, no-store'); const local = sar?.offerFor(visitorCountry(c));
    // one track paid for once: only while it is on sale (billing/trackPurchase.ts), with the price that is charged
    const track = hosted?.products.track && setting('buyTrack') && !await trackOfferStopped(deps.db) ? { priceUsd: TRACK_PRICE_USD } : null;
    const offers = await passCards(deps.db, hosted?.products, requestLang(c));
    return c.json({ ...(track ? { track } : {}), ...(offers.length ? { offers } : {}), signedIn: hosted ? await hasSession(deps.db)(c) : false, ...(local ? { local } : {}), prices, trialDays: TRIAL.days, pro: paidPlan('pro'), studio: paidPlan('studio'), free: { maxProjects: PLANS.free.maxProjects, storageBytes: PLANS.free.storageBytes, freeReplies: FREE_TASTE.replies, exportRetentionDays: PLANS.free.exportRetentionDays } }); });
  // hosted: the song runtime's sample links carry a signed per-user token instead (no cookies there)
  if (!hosted) app.use('/samples/*', auth);
  const limiter = createLimiter(deps.db, { enabled: Boolean(hosted) && hosted?.rateRules !== null, rules: hosted?.rateRules ?? undefined });
  /** Middleware on one method + path only. */
  const on = (method: string, path: string, ...mw: MiddlewareHandler<AppEnv>[]) => {
    for (const m of mw) app.use(path, (c, next) => (c.req.method === method ? m(c, next) : next()));
  };
  /** Turns a refusal from the plan/limit checks into its JSON response, or continues. */
  const refuse = (check: (c: Context<AppEnv>) => Promise<Refusal | null>, status: 402 | 403 | 413 = 402): MiddlewareHandler<AppEnv> =>
    async (c, next) => {
      const r = await check(c);
      if (r) return c.json(r, status);
      return next();
    };
  /** A rate rule of this file (HTTP_RATES), per signed-in user; off when the hosted rate limits are off. */
  const rate = (name: keyof typeof HTTP_RATES): MiddlewareHandler<AppEnv> => async (c, next) => {
    if (!hosted || hosted.rateRules === null) return next();
    const r = await hitRate(deps.db, `${name}:user:${userId(c)}`, HTTP_RATES[name]);
    if (r.ok) return next();
    c.header('Retry-After', String(r.retryAfterSec));
    return c.json({ error: `Too many ${HTTP_RATE_WHAT[name]} in a short time. Wait ${waitText(r.retryAfterSec)} and try again.`, code: 'rate_limited' }, 429);
  };
  // A share checks the day's count and then adds to it: one at a time per person, so parallel shares can't all pass
  // the check before any adds. New projects are checked inside the store's own transaction (limitNewProjects).
  const ownerTurns = new Map<string, Promise<void>>();
  const oneAtATime: MiddlewareHandler<AppEnv> = async (c, next) => {
    const owner = (c.get('user') as { id?: string } | undefined)?.id;
    if (!owner) return next();
    const before = ownerTurns.get(owner) ?? Promise.resolve();
    let done!: () => void;
    const tail = before.then(() => new Promise<void>((r) => { done = r; }));
    ownerTurns.set(owner, tail);
    await before;
    try {
      await next();
    } finally {
      done();
      if (ownerTurns.get(owner) === tail) ownerTurns.delete(owner);
    }
  };

  if (hosted) {
    // sign-in reads its body before any rate limit: a size cap, so no request can fill the memory
    app.use('/auth/*', guard, authBodyLimit);
    // the OAuth sign-in for agents (agentApi/oauth) has no Origin to check, only the size cap
    app.use('/oauth/*', authBodyLimit);
    registerGoogleAuth(app, {
      db: deps.db, google: hosted.google, publicUrl: hosted.publicUrl, sessionSecret: hosted.sessionSecret,
      secureCookies: hosted.secureCookies, ...(hosted.rateRules === null ? { rate: null } : hosted.rateRules?.signIn ? { rate: hosted.rateRules.signIn } : {}), now,
      onSignIn: onSignIn(deps.db, now),
    });
    // sign-in with a code by email (in-app browsers, where Google refuses, and anyone without Google)
    registerEmailCodeAuth(app, {
      db: deps.db, mailer: hosted.mailer ?? new Mailer({ db: deps.db, client: null, publicUrl: hosted.publicUrl }),
      sessionSecret: hosted.sessionSecret, secureCookies: hosted.secureCookies,
      ...(hosted.rateRules === null ? { rate: null } : hosted.rateRules ? { rate: hosted.rateRules } : {}), now,
      onSignIn: onSignIn(deps.db, now),
    });
    // "Send to my laptop": a one-time sign-in link by email that opens the song on a laptop (auth/laptopLink.ts)
    registerLaptopLink(app, {
      db: deps.db, mailer: hosted.mailer ?? new Mailer({ db: deps.db, client: null, publicUrl: hosted.publicUrl }), store,
      publicUrl: hosted.publicUrl, sessionSecret: hosted.sessionSecret, secureCookies: hosted.secureCookies,
      ...(hosted.rateRules === null ? { rate: null } : hosted.rateRules ? { rate: hosted.rateRules } : {}), now,
      onSignIn: onSignIn(deps.db, now),
      // a come-back mail's link was used: that mail counts as opened (email/comeback.ts)
      onUsed: (linkId) => markComebackOpened(deps.db, linkId, now()),
    });
    // /go/<source> links (a TikTok bio): count the visit, remember the source for the sign-up
    registerSourceLinks(app, { db: deps.db, secureCookies: hosted.secureCookies, now });
    // operator tools: funnel steps and cap hits (before the routes they watch), the admin API
    const operator = { db: deps.db, adminEmails: adminEmails!, limiter, now, limits: hosted, soundNames: deps.soundNames ?? knownSounds };
    // the moments the app sends (registered in registerFunnelHooks): a few per page load, so a script can't fill the table
    on('POST', '/api/me/moments', limiter.rate('moments'));
    // a named test's member at its ask: three taps at most, stored once each (same room as the moments)
    on('POST', '/api/me/test', limiter.rate('moments'));
    // first sound fast's two times: a room of their own (they must not use up the moments' or the test taps')
    on('POST', '/api/me/sound-times', limiter.rate('soundTimes'));
    registerFunnelHooks(app, operator);
    registerAdmin(app, operator);
    // this week's idea: the owner's field (week/routes.ts), behind the admin check above
    registerWeekAdmin(app, { db: deps.db, now, house: () => new Set([...adminEmails!, ...houseEmails()]) });
    // the daily track (daily/): the machine (off unless SHAWARMA_DAILY_TRACK=on), the admin's view behind the admin
    // check above, and the public pages /daily and /daily/<date> (before the static files). The machine takes the
    // visitors' cheap path, booked as `machine`, inside its own day's money and the backstop
    // the daily track's feeds and their MP3s (feeds/), before the daily pages: their /daily/:rest would take them
    registerFeeds(app, { db: deps.db, dir: path.join(CACHE_DIR, 'feed-audio'), publicUrl: hosted.publicUrl, publicHost: new URL(hosted.publicUrl).host, now, limiter });
    dailyTrack = registerDaily(app, {
      db: deps.db, config: hosted.dailyTrack ?? live(() => dailyConfig()), limiter, publicUrl: hosted.publicUrl, packsUrl: hosted.packsUrl,
      precheck: deps.precheck ?? precheck, alert, now, appDist: deps.appDist, limitsOn: hosted.rateRules !== null,
      security: { publicOrigin: new URL(hosted.publicUrl).origin, samplesOrigin: hosted.samplesOrigin ?? hosted.publicUrl, packsUrl: hosted.packsUrl },
      publicHost: new URL(hosted.publicUrl).host,
      listen: deps.render ? listenWith(deps.render) : null,
      make: trackMaker({
        db: deps.db, ledger: deps.ledger, reservations, limits: hosted, now,
        client: async (opts?: ClientOptions) => {
          const apiKey = await deps.keys.get();
          return apiKey || deps.fakeAi ? getClient(apiKey ?? '', opts) : null;
        },
      }),
    });
    // the library pages and the monthly loop pack (library/): two more machines on the daily track's path and checks
    // (off unless SHAWARMA_LIBRARY=on / SHAWARMA_LOOP_PACK=on), the admin's view and undo behind the admin check
    // above, and the public pages /library, /library/<id>, /loops/<month> (only what is published)
    const machineClient = async (opts?: ClientOptions) => {
      const apiKey = await deps.keys.get();
      return apiKey || deps.fakeAi ? getClient(apiKey ?? '', opts) : null;
    };
    library = registerLibrary(app, {
      db: deps.db, files: deps.files, library: hosted.library ?? live(() => libraryConfig()), loops: hosted.loopPack ?? live(() => loopConfig()), limiter, publicUrl: hosted.publicUrl,
      packsUrl: hosted.packsUrl, precheck: deps.precheck ?? precheck, now, alert, appDist: deps.appDist, limitsOn: hosted.rateRules !== null,
      security: { publicOrigin: new URL(hosted.publicUrl).origin, samplesOrigin: hosted.samplesOrigin ?? hosted.publicUrl, packsUrl: hosted.packsUrl },
      publicHost: new URL(hosted.publicUrl).host,
      listen: deps.render ? listenWith(deps.render) : null,
      renderLoop: deps.render ? loopRenderer(deps.render) : null,
      makeLibrary: trackMaker({ db: deps.db, ledger: deps.ledger, reservations, limits: hosted, now, client: machineClient, visitorId: LIBRARY_VISITOR_ID, preface: LIBRARY_PREFACE }),
      makeLoop: trackMaker({ db: deps.db, ledger: deps.ledger, reservations, limits: hosted, now, client: machineClient, visitorId: LOOP_VISITOR_ID, preface: LOOP_PREFACE }),
    });
    // the rights certificates: the public page and its JSON, and the owner's card in Downloads
    registerCertificates(app, {
      db: deps.db, store, limiter, now, publicUrl: hosted.publicUrl, inspect: deps.inspectTrack ?? inspect, appDist: deps.appDist,
      security: { publicOrigin: new URL(hosted.publicUrl).origin, samplesOrigin: hosted.samplesOrigin ?? hosted.publicUrl, packsUrl: hosted.packsUrl },
    });
    registerErrorIntake(app, { db: deps.db, limiter });
    registerCspReports(app);
    registerReportIntake(app, { db: deps.db, limiter });
    registerForms(app, { limiter, publicUrl: hosted.publicUrl });
    on('POST', '/api/billing/checkout', limiter.rate('billing'));
    on('POST', '/api/billing/portal', limiter.rate('billing'));
    // a top-up pack opens a Polar checkout too
    on('POST', '/api/billing/topup', limiter.rate('billing'));
    on('POST', '/api/billing/track', limiter.rate('billing'));
    on('PUT', '/api/projects/:id', limiter.rate('saves'));
    on('POST', '/api/projects/:id/accept', limiter.rate('saves'));
    // a decision is stored in the chat like a save
    on('POST', '/api/projects/:id/decisions', limiter.rate('saves'));
    on('POST', '/api/desktop-link', rate('desktopLink'));
    on('POST', '/api/analysis/:requestId', rate('analysis'));
    // the plan's project limit, counted under the owner's database lock in the same transaction as every new project:
    // the app's create, duplicate, restore and remix, and the agent API
    store.limitNewProjects((q, owner, restoring) => projectLimit(q, owner, now(), restoring));
    // the day's share count (see oneAtATime); share is registered just below
    on('POST', '/api/projects/:id/share', oneAtATime);
    registerBilling(app, {
      db: deps.db, polar: hosted.polar, webhookSecret: hosted.webhookSecret, products: hosted.products, publicUrl: hosted.publicUrl, prices, limits: hosted, now,
      ...(hosted.revenue ? { revenue: hosted.revenue } : {}),
      ...(sar ? { sar } : {}),
      alert: (m) => { void alert(m); },
    });
    registerAccountRoutes(app, { db: deps.db, files: deps.files, polar: hosted.polar, secureCookies: hosted.secureCookies, exportRate: limiter.rate('accountExport'), now });
    // push messages about the person's track (push/service.ts): off without the VAPID keys; a friend's version sent
    // back is told by push too (shares/pass.ts notifyOwnerOfVersion), the free changes by the hourly scan (index.ts)
    const pushNow = new PushService({ db: deps.db, config: hosted.push ?? pushConfig(process.env, hosted.publicUrl), now, ...(hosted.pushFetch ? { fetch: hosted.pushFetch } : {}) });
    push = pushNow;
    for (const m of ['POST', 'PUT', 'DELETE']) on(m, '/api/push/*', limiter.rate('push'));
    registerPush(app, pushNow);
    // (with the keys set: the Settings switch is read when a message would go, push/service.ts `on`)
    onOwnerNotified(pushOn(hosted.push ?? pushConfig(process.env, hosted.publicUrl)) ? (v) => pushNow.friendChanged(v) : null);
    // a song before signing up, under the visitors' daily budget (demo/tryRoutes.ts)
    registerTry(app, {
      db: deps.db, ledger: deps.ledger, reservations, limiter, limits: hosted, sessionSecret: hosted.sessionSecret,
      secureCookies: hosted.secureCookies, now, precheck: deps.precheck ?? precheck, packsUrl: hosted.packsUrl,
      limitsOn: hosted.rateRules !== null, publicUrl: hosted.publicUrl, alert, appDist: deps.appDist,
      client: async (opts?: ClientOptions) => {
        const apiKey = await deps.keys.get();
        return apiKey || deps.fakeAi ? getClient(apiKey ?? '', opts) : null;
      },
    });
    // the come-back mails (email/comeback.ts): the unsubscribe link, the mail provider's reports, the admin's numbers,
    // and the machine the hourly scan runs. Off unless SHAWARMA_COMEBACK_MAIL=on. Its day-3 version takes the
    // visitors' cheap path, with the same holds as a visitor's free change
    comebackMail = registerComebackMail(app, {
      db: deps.db, mailer: hosted.mailer ?? new Mailer({ db: deps.db, client: null, publicUrl: hosted.publicUrl }), store,
      publicUrl: hosted.publicUrl, sessionSecret: hosted.sessionSecret, config: hosted.comebackMail ?? live(() => comebackConfig()), now, alert,
      // the weekly mail (email/weekly.ts): off unless SHAWARMA_WEEKLY_MAIL=on too; its news line asks the sound library
      weekly: hosted.weeklyMail ?? live(() => weeklyConfig()), library: () => soundLibrary(deps.soundNames ?? knownSounds),
      webhookSecret: hosted.mailEventsSecret ?? process.env.RESEND_WEBHOOK_SECRET?.trim() ?? null,
      makeVersion: versionMaker({
        db: deps.db, ledger: deps.ledger, reservations, limits: hosted, now,
        client: async (opts?: ClientOptions) => {
          const apiKey = await deps.keys.get();
          return apiKey || deps.fakeAi ? getClient(apiKey ?? '', opts) : null;
        },
      }),
    });
    // one track a week by email, for people without an account (trackMail/): the ask on /daily and /library, its links
    trackMail = registerTrackMail(app, {
      db: deps.db, mailer: hosted.mailer ?? new Mailer({ db: deps.db, client: null, publicUrl: hosted.publicUrl }), config: hosted.trackMail ?? live(() => trackMailConfig()),
      publicUrl: hosted.publicUrl, sessionSecret: hosted.sessionSecret, webhookSecret: hosted.mailEventsSecret ?? process.env.RESEND_WEBHOOK_SECRET?.trim() ?? null,
      now, alert, limiter, limitsOn: hosted.rateRules !== null,
    });
    // what the machines have on the public site, for its links (machines/presence.ts)
    machinePagesNow = cachedMachinePages(deps.db, now);
    registerMachinePages(app, machinePagesNow);
    // the machines room (machines/room.ts): every machine's switch, week, cost, stop rule and what waits, read-only,
    // behind the admin check
    {
      // every switch as it stands when the room is opened (Admin, Settings changes show at once)
      const cbConfig = hosted.comebackMail ?? live(() => comebackConfig());
      const hook = hosted.mailEventsSecret ?? process.env.RESEND_WEBHOOK_SECRET?.trim() ?? null;
      const mailOn = (hosted.mailer ?? null)?.enabled ?? false;
      const weekly = hosted.weeklyMail ?? live(() => weeklyConfig());
      const pushCfg = hosted.push ?? pushConfig(process.env, hosted.publicUrl);
      const loops = library!.loops;
      registerMachinesRoom(app, {
        db: deps.db, now,
        comeback: { config: cbConfig, get blocked() { return cbConfig.on && !hook; }, mailOn, get weeklyOn() { return weekly.on; } },
        push: { get on() { return Boolean(push?.on); }, workerOff: pushCfg.workerOff, get switchOff() { return pushOn(pushCfg) && !push?.on; } },
        daily: hosted.dailyTrack ?? live(() => dailyConfig()), library: library!.library.config, loops: live(() => ({ ...loops.config, held: loops.held })),
      });
    }
    // shared songs: the owner's Share box, the public song page (/s/<id>) and its API, Remix, take-downs
    registerShares(app, {
      db: deps.db, store, limiter, adminEmails: adminEmails!, publicUrl: hosted.publicUrl, packsUrl: hosted.packsUrl, cacheDir: CACHE_DIR,
      secureCookies: hosted.secureCookies, alert, precheck: deps.precheck ?? precheck, now, appDist: deps.appDist,
      security: { publicOrigin: new URL(hosted.publicUrl).origin, samplesOrigin: hosted.samplesOrigin ?? hosted.publicUrl, packsUrl: hosted.packsUrl },
      publicHost: new URL(hosted.publicUrl).host,
      onSaved: async (owner, slug, code) => { if (deps.search) await queueSongIndex(deps.db, store, owner, slug, code).catch(warnIndex); },
    });
    // Shawarma for agents: API keys, /v1, /mcp and the OAuth sign-in (agentApi/), sharing this chat's meter and reply lock
    agentApi = registerAgentApi(app, {
      db: deps.db, store, publicUrl: hosted.publicUrl, sessionSecret: hosted.sessionSecret, limitsOn: hosted.rateRules !== null, options: deps.agentApi,
      bridge: {
        meter: (owner, projectUuid, via) => hostedMeter(owner, projectUuid, via),
        client: async (opts?: ClientOptions) => {
          const apiKey = await deps.keys.get();
          return apiKey || deps.fakeAi ? getClient(apiKey ?? '', opts) : null;
        },
        // the same thread key as the app's chat: a song's conversation is one, whichever way it is asked
        threadKey: (owner: string, slug: string) => key(owner, slug),
        explainError: (raw) => explainError(raw),
        refusal: async (owner, request) => {
          // a reply's request: the first round's worst-case reserve, as every round checks it
          const estimateUsd = request === undefined ? 0 : turnReserveUsd(deps.routing ? TIER_MODELS.small.model : MODEL, HOSTED_MAX_OUTPUT_TOKENS, request);
          const { refusal } = await spendRefusal(deps.db, hosted, owner, now(), { estimateUsd, reservations });
          if (refusal) warnCap(refusal);
          return refusal;
        },
        busy: (owner) => heldByUser.get(owner)?.song ?? null,
        claim: (owner, song, ac) => {
          if (heldByUser.has(owner)) return null;
          let letGo!: () => void;
          const mine: Held = { ac, released: new Promise<void>((r) => { letGo = r; }), inbox: [], reading: false, song };
          heldByUser.set(owner, mine);
          return () => {
            if (heldByUser.get(owner) === mine) { heldByUser.delete(owner); reservations.clear(owner); }
            letGo();
          };
        },
        forgetHistory: (owner, slug) => { histories.delete(key(owner, slug)); },
        rule: (name) => (hosted.rateRules === null ? null : hosted.rateRules?.[name] ?? LIMITS.rate[name]),
        precheck: (code, who) => (deps.precheck ?? precheck)(code, who),
        routing: Boolean(deps.routing),
        ...(deps.search ? { search: deps.search } : {}),
        now,
      },
    });
    on('POST', '/api/projects', refuse((c) => projectLimit(deps.db, userId(c), now())));
    on('POST', '/api/projects/:id/duplicate', refuse((c) => projectLimit(deps.db, userId(c), now())));
    on('POST', '/api/projects/:id/chat', limiter.rate('chat'));
    on('POST', '/api/projects/:id/chat/steer', limiter.rate('chat'));
    // album palette suggestions are AI calls too: the chat's rate limit
    on('POST', '/api/groups/:gid/palette', limiter.rate('chat'));
    on('POST', '/api/groups/:gid/palette/roles', limiter.rate('chat'));
    on('POST', '/api/groups/:gid/palette/roles/:rid/again', limiter.rate('chat'));
    on('POST', '/api/inspect', limiter.rate('inspect'));
    on('POST', '/api/precheck', limiter.rate('inspect'));
    app.use('/api/projects/:id/samples/:folder/:file', (c, next) => (c.req.method === 'PUT' ? limiter.rate('uploads')(c, next) : next()));
    on('POST', '/api/projects/:id/exports/start', limiter.rate('exports'), async (c, next) => {
      // the export's size is unknown until it is rendered: refuse once the storage is full
      const refused = await storageLimit(deps.db, userId(c), 1, 0, now());
      if (refused) return c.json(refused, 413);
      return next();
    });
    // Finder is on the server's machine, not the person's
    on('POST', '/api/projects/:id/reveal', async (c) => c.json({ error: 'Reveal in Finder is only available when Shawarma runs on your own computer.' }, 404));
  }

  // this week's idea and the track made from it (week/routes.ts); the mark is limited like a save
  registerWeek(app, { db: deps.db, store, now, maxCodeChars: MAX_CODE_CHARS, maxNameChars: MAX_NAME_CHARS, ...(hosted ? { rate: limiter.rate('saves') } : {}) });

  // Who is signed in, the mode, and in hosted mode their plan and allowance.
  // `lang`: the person's language (null: never chosen, English); the app's page language (x-ui-lang) is stored when
  // it differs, so emails sent later (welcome, billing) are in the language they use (i18n/index.ts)
  app.get('/api/me', async (c) => {
    const user = c.get('user');
    const prefs = (await deps.db.query<{ show_code: boolean | null; lang: string | null }>('select show_code, lang from users where id = $1', [user.id])).rows[0];
    const showCode = prefs?.show_code ?? null;
    const said = headerLang(c);
    if (said && said !== prefs?.lang) await rememberLang(deps.db, user.id, said);
    const lang = said ?? (prefs?.lang === 'en' || prefs?.lang === 'ar' ? prefs.lang : null);
    if (!hosted) return c.json({ user, mode: 'local' as const, showCode: showCode ?? true, lang });
    const [gate, billing, legalUpdated] = await Promise.all([planGate(deps.db, user.id, { now: now() }), billingStatus(deps.db, user.id, now(), prices, hosted, hosted.products, sar ? { guard: sar, country: visitorCountry(c) } : undefined), legalUpdates(deps.db, user.id)]);
    const plan = PLANS[billing.plan];
    const room = await planRoom(deps.db, user.id, billing.plan);
    const thinkDeeper = billing.trial ? TRIAL.thinkDeeper : plan.thinkDeeper;
    return c.json({
      user, mode: 'hosted' as const, plan: billing.plan, billing, limits: { maxProjects: room.maxProjects, thinkDeeper, thinkDeeperByDefault: thinkDeeper && plan.thinkDeeperByDefault, storageBytes: room.storageBytes, exportRetentionDays: plan.exportRetentionDays, canExport: gate.files.wav, freeMp3: gate.mp3 && { total: gate.mp3.total, left: gate.mp3.left, renewsAt: gate.mp3.renewsAt } },
      legalUpdated,
      // Show code (the editor) or the player; null: not chosen yet, the app asks once
      showCode,
      lang,
      ...(isAdmin(adminEmails!, user.email) ? { admin: true } : {}),
      // self-hosted sound packs (SHAWARMA_PACKS_URL); absent: Strudel's CDNs
      ...(hosted.packsUrl ? { packsUrl: hosted.packsUrl } : {}),
    });
  });

  // Settings. Responses never contain the key, only its last four characters. Hosted mode uses the
  // company key: nothing about it is shown, and it cannot be changed from the app.
  const settingsView = async (owner: string) => {
    if (hosted) return { hasKey: true, keyHint: null, dailyCapUsd: 0, spentTodayUsd: 0, fakeAi: Boolean(deps.fakeAi), mode: 'hosted' as const };
    const apiKey = await deps.keys.get();
    return {
      hasKey: apiKey !== null,
      keyHint: apiKey ? keyHint(apiKey) : null,
      dailyCapUsd: deps.ledger.cap,
      spentTodayUsd: await deps.ledger.spentToday(owner),
      fakeAi: Boolean(deps.fakeAi),
      mode: 'local' as const,
    };
  };
  app.get('/api/settings', async (c) => c.json(await settingsView(userId(c))));
  if (hosted) {
    const notHere = (c: Context) => c.json({ error: "There's nothing to set here. On the web, Shawarma uses its own key." }, 403);
    app.put('/api/settings', notHere);
    app.put('/api/settings/key', notHere);
    app.delete('/api/settings/key', notHere);
  }
  app.put('/api/settings', async (c) => {
    const { dailyCapUsd } = await body(c, settingsBody);
    await deps.settings?.update({ dailyCapUsd });
    deps.ledger.setCap(dailyCapUsd);
    return c.json(await settingsView(userId(c)));
  });
  app.put('/api/settings/key', async (c) => {
    const newKey = (await body(c, keyBody)).key.trim();
    if (!newKey.startsWith('sk-ant-')) throw new BadRequestError('That is not an Anthropic API key (it should start with sk-ant-)');
    if (!KEY_PATTERN.test(newKey)) throw new BadRequestError('That API key has the wrong length or characters. Copy it again from your Anthropic account.');
    if (!deps.fakeAi) {
      try {
        await deps.verifyKey(newKey);
      } catch (e) {
        if (e instanceof KeyRejectedError) throw new BadRequestError(`That key doesn't work with Anthropic: ${e.message}`);
        return c.json({ error: (e as Error).message }, 502);
      }
    }
    await deps.keys.set(newKey);
    return c.json(await settingsView(userId(c)));
  });
  app.delete('/api/settings/key', async (c) => {
    await deps.keys.clear();
    return c.json(await settingsView(userId(c)));
  });

  app.get('/api/projects', async (c) => c.json(await store.list(userId(c))));
  app.post('/api/projects', async (c) => {
    const { name, code } = await body(c, nameBody);
    return c.json(await store.create(userId(c), name, code));
  });
  app.get('/api/projects/:id', async (c) => {
    const id = c.req.param('id');
    const owner = userId(c);
    // read before the chat: a reply that ends in between is then in the chat that goes out
    const reply = replyOf(key(owner, id));
    return c.json({ code: await store.readCode(owner, id), versions: await store.listVersions(owner, id), chat: await store.readChat(owner, id), ...(reply ? { replying: reply } : {}) });
  });
  app.patch('/api/projects/:id', async (c) => {
    const { name } = await body(c, nameOnlyBody);
    return c.json(await store.rename(userId(c), c.req.param('id'), name));
  });
  app.put('/api/projects/:id', async (c) => {
    const id = c.req.param('id');
    const { code, message, baseVersionId } = await body(c, saveBody);
    const { previousVersionId: _, ...meta } = await store.saveVersionChecked(userId(c), id, code, 'manual', message ?? 'manual save', baseVersionId);
    if (deps.search) await queueSongIndex(deps.db, store, userId(c), id, code).catch(warnIndex);
    return c.json(meta);
  });
  app.post('/api/projects/:id/accept', async (c) => {
    const id = c.req.param('id');
    const owner = userId(c);
    const { code, message, baseVersionId, proposalId, accepted, total } = await body(c, acceptBody);
    const { previousVersionId, ...meta } = await store.saveVersionChecked(owner, id, code, 'ai', message ?? 'AI change', baseVersionId);
    // the decision goes next to the proposal, so a reload shows it and the next turn tells the model
    if (proposalId) {
      await store.appendChat(owner, id, { role: 'decision', proposalId, status: 'accepted', accepted, total, versionId: meta.id, previousVersionId });
    }
    if (deps.search) {
      await queueSongIndex(deps.db, store, owner, id, code).catch(warnIndex);
      // remembered with what was taken: all of it, or part (the code as accepted)
      const outcome = accepted !== undefined && total !== undefined && accepted < total ? 'partial' : 'accepted';
      if (proposalId) await queueProposalIndex(deps.db, store, owner, id, proposalId, { outcome, code }).catch(warnIndex);
    }
    return c.json({ ...meta, previousVersionId });
  });
  // a rejected proposal, or an accepted one reverted later
  app.post('/api/projects/:id/decisions', async (c) => {
    const id = c.req.param('id');
    const d = await body(c, decisionBody);
    const entry = { role: 'decision', ...d };
    await store.appendChat(userId(c), id, entry);
    // remembered across projects, so a similar request later doesn't get the same thing again
    if (deps.search) await queueProposalIndex(deps.db, store, userId(c), id, d.proposalId, { outcome: d.status, reason: d.reason }).catch(warnIndex);
    return c.json(entry);
  });
  // Learning from accept/reject (Settings): on or off, how much is remembered, and forgetting it all
  app.get('/api/learning', async (c) => c.json({
    enabled: await learningEnabled(deps.db, userId(c)),
    remembered: await rememberedDecisions(deps.db, userId(c)),
    available: Boolean(deps.search),
  }));
  app.put('/api/learning', async (c) => {
    const { enabled } = await body(c, learningBody);
    await setLearning(deps.db, userId(c), enabled);
    return c.json({ enabled });
  });
  app.delete('/api/learning', async (c) => c.json({ forgotten: await forgetDecisions(deps.db, userId(c)) }));
  app.get('/api/learning/decisions', async (c) => c.json({ decisions: await listDecisions(deps.db, userId(c)) }));
  app.delete('/api/learning/decisions/:id', async (c) => c.json({ forgotten: await forgetDecision(deps.db, userId(c), c.req.param('id')) }));
  // A phone visitor's own address gets a link to open Shawarma on a computer (once a day at most)
  app.post('/api/desktop-link', async (c) => {
    if (!hosted) return c.json({ error: 'Not available here.' }, 404);
    const day = now().toISOString().slice(0, 10);
    // already sent (or on its way) today: answered the same, and nothing more goes into the job queue
    const already = await deps.db.query(
      `select 1 from email_log where user_id = $1::uuid and kind = 'desktop_link' and period_key = $2 and status in ('sending', 'sent', 'skipped')
       union all
       select 1 from jobs where kind = $3 and done_at is null and payload->>'userId' = $1::text and payload->>'kind' = 'desktop_link' and payload->>'key' = $2
       limit 1`,
      [userId(c), day, SEND_EMAIL_JOB],
    );
    if (!already.rowCount) await queueEmail(deps.db, { userId: userId(c), kind: 'desktop_link', key: day });
    return c.json({ sent: true });
  });
  // "Always use the best model" (Settings): paid Pro only; the setting is kept but ignored on any other plan
  app.get('/api/ai-model', async (c) => {
    if (!hosted) return c.json({ alwaysBest: false, available: false });
    const s = await alwaysBestSetting(deps.db, userId(c), now());
    return c.json({ alwaysBest: s.on && s.available, available: s.available });
  });
  // Projects: folders of songs with a shared memory and sound palette (projects/groups.ts)
  const groupBody = z.object({ name: z.string().max(200).optional(), memory: z.string().max(8000).optional(), sounds: z.array(z.string().max(200)).max(100).optional(), color: z.number().int().min(1).max(6).nullable().optional() });
  app.get('/api/groups', async (c) => c.json({ groups: await listGroups(deps.db, userId(c)) }));
  app.post('/api/groups', async (c) => {
    const b = await body(c, groupBody.extend({ name: z.string().max(200) }));
    return c.json(await createGroup(deps.db, userId(c), b), 201);
  });
  app.patch('/api/groups/:gid', async (c) => {
    const b = await body(c, groupBody);
    await updateGroup(deps.db, userId(c), c.req.param('gid'), b);
    return c.json({ groups: await listGroups(deps.db, userId(c)) });
  });
  app.delete('/api/groups/:gid', async (c) => {
    await deleteGroup(deps.db, userId(c), c.req.param('gid'));
    return c.json({ groups: await listGroups(deps.db, userId(c)) });
  });
  // Album palettes (projects/palette.ts): suggestions are a small Haiku call, charged like a chat reply
  let catalogueCache: { at: number; value: Catalogue } | null = null;
  const soundCatalogue = async (): Promise<Catalogue> => {
    if (catalogueCache && Date.now() - catalogueCache.at < 10 * 60_000) return catalogueCache.value;
    const names = await (deps.soundNames ?? knownSounds)();
    if (!names) throw new CheckUnavailableError('The list of sounds is not available right now. Try again in a minute.');
    catalogueCache = { at: Date.now(), value: catalogue(names) };
    return catalogueCache.value;
  };
  /**
   * Runs one palette suggestion: checks the allowance first, records the cost after. Hosted, it holds the person's
   * reply lock like a chat reply (refused while one runs): its spend check and record() reserve and clear the
   * person's one reservation, which must never be a running chat round's.
   */
  const paletteCall = async <T,>(owner: string, signal: AbortSignal, run: (client: StreamClient, signal: AbortSignal) => Promise<{ value: T; usage: any | null }>): Promise<T> => {
    if (!hosted) return paletteRun(owner, signal, run);
    if (heldByUser.has(owner)) throw new ConflictError(PALETTE_BUSY_MESSAGE);
    const ac = new AbortController();
    let letGo!: () => void;
    const mine: Held = { ac, released: new Promise<void>((r) => { letGo = r; }), inbox: [], reading: false, song: PALETTE_WORK };
    heldByUser.set(owner, mine);
    try {
      return await paletteRun(owner, AbortSignal.any([signal, ac.signal]), run);
    } finally {
      if (heldByUser.get(owner) === mine) { heldByUser.delete(owner); reservations.clear(owner); }
      letGo();
    }
  };
  const paletteRun = async <T,>(owner: string, signal: AbortSignal, run: (client: StreamClient, signal: AbortSignal) => Promise<{ value: T; usage: any | null }>): Promise<T> => {
    // hosted mode runs on the company's key, local mode on the person's own (both live in deps.keys)
    const apiKey = await deps.keys.get();
    if (!apiKey && !deps.fakeAi) throw new BadRequestError(hosted ? 'Album sounds are not available right now. Try again later.' : 'Add your Anthropic API key in Settings first.');
    const usage = hosted ? hostedMeter(owner, null) : deps.ledger.meter(owner, null);
    // album sounds come with the assistant (Pro or its trial): Free's free replies are for the chat, and
    // their shared daily pool must not be spent on suggestions
    if (hosted && (await checkAllowance(deps.db, owner, now())).plan === 'free') {
      throw new SpendStopError('Choosing an album\'s sounds comes with Pro. Start the free trial to use it.', 'pro_required', true);
    }
    await usage.assertUnderCap();
    const r = await run(getClient(apiKey ?? ''), signal);
    if (r.usage) await usage.record(PALETTE_MODEL, r.usage).catch(() => 0);
    return r.value;
  };
  const groupsOf = (c: Context<AppEnv>) => listGroups(deps.db, userId(c)).then((groups) => c.json({ groups }));
  app.post('/api/groups/:gid/palette', async (c) => {
    const { description } = await body(c, z.object({ description: z.string().min(1).max(PALETTE_LIMITS.description) }));
    const owner = userId(c), gid = c.req.param('gid');
    const current = await readPalette(deps.db, owner, gid);
    const cat = await soundCatalogue();
    const next = await paletteCall(owner, c.req.raw.signal, (client, signal) => suggestPalette(client, description, current, cat, signal));
    await savePalette(deps.db, owner, gid, next);
    return groupsOf(c);
  });
  app.post('/api/groups/:gid/palette/roles', async (c) => {
    const { name, kind } = await body(c, z.object({ name: z.string().min(1).max(PALETTE_LIMITS.name), kind: z.enum(['kit', 'sound']).optional() }));
    const owner = userId(c), gid = c.req.param('gid');
    const palette = await readPalette(deps.db, owner, gid);
    if (palette.roles.length >= PALETTE_LIMITS.roles) throw new BadRequestError(`An album has at most ${PALETTE_LIMITS.roles} roles.`);
    const cat = await soundCatalogue();
    const options = await paletteCall(owner, c.req.raw.signal, (client, signal) => suggestRole(client, palette, { name, kind }, cat, signal));
    if (!options.length) throw new BadRequestError(`No sound fits "${name}" yet. Try other words.`);
    const role = { id: crypto.randomUUID(), name: name.trim(), kind: kind ?? (options[0].kit ? 'kit' as const : 'sound' as const), options, chosen: 0, kept: false };
    await savePalette(deps.db, owner, gid, { ...palette, roles: [...palette.roles, role] });
    return groupsOf(c);
  });
  app.post('/api/groups/:gid/palette/roles/:rid/again', async (c) => {
    const { steer } = await body(c, z.object({ steer: z.string().max(PALETTE_LIMITS.steer).optional() }));
    const owner = userId(c), gid = c.req.param('gid');
    const palette = await readPalette(deps.db, owner, gid);
    const role = palette.roles.find((r) => r.id === c.req.param('rid'));
    if (!role) throw new NotFoundError('That role was not found.');
    const cat = await soundCatalogue();
    const tried = role.options.map((o) => o.kit ?? o.sound ?? '').filter(Boolean);
    const options = await paletteCall(owner, c.req.raw.signal, (client, signal) => suggestRole(client, palette, { name: role.name, kind: role.kind, steer, tried }, cat, signal));
    if (!options.length) throw new BadRequestError('Nothing new fits that. Try other words.');
    const roles = palette.roles.map((r) => (r.id === role.id ? { ...r, options, chosen: 0, kept: false, swaps: undefined } : r));
    await savePalette(deps.db, owner, gid, { ...palette, roles });
    return groupsOf(c);
  });
  app.put('/api/groups/:gid/palette', async (c) => {
    const edits = await body(c, z.object({ roles: z.array(z.object({
      id: z.string().max(64), chosen: z.number().int(), kept: z.boolean(), swaps: z.record(z.string().max(32), z.string().max(120)).optional(),
    })).max(PALETTE_LIMITS.roles) }));
    const owner = userId(c), gid = c.req.param('gid');
    const stored = await readPalette(deps.db, owner, gid);
    await savePalette(deps.db, owner, gid, applyEdits(stored, edits, await soundCatalogue()));
    return groupsOf(c);
  });
  app.put('/api/projects/:id/pin', async (c) => {
    const { pinned } = await body(c, z.object({ pinned: z.boolean() }));
    await store.setPinned(userId(c), c.req.param('id'), pinned);
    return c.json({ projects: await store.list(userId(c)) });
  });
  app.put('/api/projects/:id/group', async (c) => {
    const { groupId } = await body(c, z.object({ groupId: z.string().nullable() }));
    await setSongGroup(deps.db, userId(c), c.req.param('id'), groupId);
    return c.json({ projects: await store.list(userId(c)) });
  });
  app.put('/api/view', async (c) => {
    const { showCode } = await body(c, z.object({ showCode: z.boolean() }));
    await deps.db.query('update users set show_code = $2 where id = $1', [userId(c), showCode]);
    return c.json({ showCode });
  });
  app.put('/api/ai-model', async (c) => {
    const { alwaysBest } = await body(c, z.object({ alwaysBest: z.boolean() }));
    if (!hosted) return c.json({ error: 'There is nothing to change here: this app uses your own key.' }, 403);
    const s = await alwaysBestSetting(deps.db, userId(c), now());
    if (alwaysBest && !s.available) return c.json({ error: 'Always using the best model is part of paid Pro. It opens when your trial ends and the first payment goes through.', code: 'pro_required' }, 402);
    await setAlwaysBest(deps.db, userId(c), alwaysBest);
    return c.json({ alwaysBest, available: s.available });
  });
  app.patch('/api/projects/:id/versions/:vid', async (c) => {
    const { name } = await body(c, z.object({ name: z.string().max(200) }));
    await store.renameVersion(userId(c), c.req.param('id'), c.req.param('vid'), name);
    return c.json({ versions: await store.listVersions(userId(c), c.req.param('id')) });
  });
  app.get('/api/projects/:id/versions/:vid', async (c) =>
    c.json({ code: await store.readVersion(userId(c), c.req.param('id'), c.req.param('vid')) }));
  // A check that could not run (busy, superseded, service down) says nothing about the song: it is an
  // error status, never a report or a pass.
  const checkUnavailable = (c: Context<AppEnv>, e: unknown) => {
    if (e instanceof CheckSupersededError) return c.json({ error: e.message, code: 'superseded' }, 409);
    if (e instanceof CheckUnavailableError) return c.json({ error: e.message, code: 'check_unavailable' }, 503);
    return null;
  };
  app.post('/api/inspect', async (c) => {
    const { code, projectId, typing } = await body(c, inspectBody);
    // a project's own samples (samples/<name>/) are known sounds too
    const extraSounds = projectId ? await store.sampleNames(userId(c), projectId).catch(() => []) : [];
    try {
      return c.json(await inspect(code, { extraSounds, user: userId(c), ...(typing ? { supersede: 'typing' } : {}) }));
    } catch (e) {
      const r = checkUnavailable(c, e);
      if (r) return r;
      throw e;
    }
  });
  // Before the browser runs a song: does it hang (or eat memory) while evaluating or in its first cycles
  // and section starts? Such code is refused before it ever runs in the page. Other errors of the song are
  // left to the browser, which reports them itself. Not checked (busy, service down): 503, so a browser
  // that needs the check (Safari) does not run the song.
  app.post('/api/precheck', async (c) => {
    const { code } = await body(c, inspectBody);
    try {
      return c.json({ ok: true, ...(await (deps.precheck ?? precheck)(code, { user: userId(c) })) });
    } catch (e) {
      if (e instanceof CheckHangError) return c.json({ ok: false, hang: true, error: e.message });
      const r = checkUnavailable(c, e);
      if (r) return r;
      return c.json({ ok: true, error: (e as Error).message });
    }
  });

  // Slash commands (commands/registry.ts): the list the editor shows, and app commands as editor actions.
  app.get('/api/commands', async (c) => {
    // public (the docs page): signed out, plan-gated commands show their plan; signed in, the plan decides.
    // isPublic skips the sign-in check, so the session is read here when there is one
    const session = hosted ? await readSession(deps.db, sessionToken(c)).catch(() => null) : null;
    const deepAllowed = hosted ? Boolean(session) && (await deepLimit(deps.db, session!.user.id, now())) === null : true;
    return c.json(commandList({ deepAllowed, lang: requestLang(c) }));
  });
  app.post('/api/commands/app', async (c) => {
    const { text } = await body(c, z.object({ text: z.string().max(500) }));
    const r = appAction(text);
    return 'error' in r ? c.json(r, 400) : c.json(r);
  });

  app.post('/api/analysis/:requestId', async (c) => {
    const data = await body(c, analysisBody);
    const p = pending.get(c.req.param('requestId'));
    if (p) ('error' in data ? p.reject(new Error(data.error)) : p.resolve(data satisfies AnalysisReport));
    return c.json({ ok: Boolean(p) });
  });

  app.post('/api/projects/:id/chat', async (c) => {
    const id = c.req.param('id');
    const owner = userId(c);
    const run = key(owner, id);
    const { code, selection, message, deep: deepToggle, scope, takeover, style, intent, starter: wantsStarter, steps: wantsSteps, arabic: arabicPicks } = await body(c, chatBody);
    const project = await store.info(owner, id); // 404/400 before streaming
    // a slash command ("/review drop") becomes the request the model gets; the chat keeps what was typed
    const command = expandChat(message, { hasSelection: Boolean(selection) });
    if (command && 'error' in command) return c.json({ error: command.error, code: 'command' }, 400);
    const request = command ? command.request : message;
    // Arabic mode: only for a request that may change the track
    const arabic = arabicPicks && !command?.noEdits ? arabicPicks as ArabicPicks : null;
    const deep = Boolean(deepToggle || command?.deep);
    // the client is built per request from the stored key, so a key change applies immediately
    const apiKey = await deps.keys.get();
    if (!apiKey && !deps.fakeAi) return c.json({ error: NO_KEY_MESSAGE, code: 'no_key' }, 400);
    if (draining) return c.json({ error: RESTARTING, code: 'restarting' }, 503);
    // One reply at a time per person (hosted: across projects, since the limits below are checked between rounds and
    // parallel turns would each pass them). A new message takes over from a reply still in flight: a page that left
    // mid-reply (its reply would otherwise hold the chat with nobody watching), a second tab, or Stop then send at once.
    // That reply stops, keeping what it had, and this one starts once it has let go. a reply still working in ANOTHER
    // song is never cut off: this message waits its turn (the app shows "Waiting for <song> to finish" and sends it
    // again)
    const other = hosted && !held.has(run) && !takeover ? heldByUser.get(owner) : undefined;
    if (other) {
      return c.json({ error: `Shawarma is still working on ${other.song}. This message goes as soon as it finishes.`, code: 'other_song_busy', song: other.song }, 409);
    }
    const before = held.get(run) ?? (hosted ? heldByUser.get(owner) : undefined);
    if (before) {
      before.ac.abort();
      await Promise.race([before.released, new Promise((r) => setTimeout(r, TAKEOVER_WAIT_MS).unref())]);
    }
    if (held.has(run) || (hosted && heldByUser.has(owner))) {
      return c.json({ error: 'Shawarma is still stopping your last reply. Send this again in a moment.', code: 'busy' }, 409);
    }
    // claimed before the checks below (they wait on the database), so two messages at once can't both pass
    const ac = new AbortController();
    let letGo!: () => void;
    const mine: Held = { ac, released: new Promise<void>((r) => { letGo = r; }), inbox: [], reading: true, song: project.name };
    held.set(run, mine);
    if (hosted) heldByUser.set(owner, mine);
    running.set(run, ac);
    const release = () => {
      if (held.get(run) === mine) held.delete(run);
      if (hosted && heldByUser.get(owner) === mine) { heldByUser.delete(owner); reservations.clear(owner); }
      if (running.get(run) === ac) running.delete(run);
      letGo();
    };
    if (hosted) {
      // the company's daily kill switch (not for paying Pro), then this person's allowance and plan (Free: its free
      // replies, then start the trial), then the daily pools all trials and all free replies share with the first round's
      // worst-case reserve, as every round checks it: a turn that cannot run one round is refused here, before it starts,
      // not stopped in its first round
      const estimateUsd = turnReserveUsd(deep || !deps.routing ? MODEL : TIER_MODELS.small.model, HOSTED_MAX_OUTPUT_TOKENS, request);
      const { refusal } = await spendRefusal(deps.db, hosted, owner, now(), { estimateUsd, reservations });
      if (refusal) {
        release();
        warnCap(refusal);
        return c.json(refusal.body, refusal.status);
      }
      if (deep) {
        const r = await deepLimit(deps.db, owner, now());
        if (r) {
          release();
          return c.json(command?.deep ? { ...r, error: r.error.replace('Careful mode is part of Pro. Turn it off to send this message', '/deep is part of Pro. Send it without /deep').replace('Turn it off to send this message.', 'Send it without /deep.') } : r, 402);
        }
      }
    }
    const meter = hosted ? hostedMeter(owner, project.id) : null;
    const usage = meter ?? deps.ledger.meter(owner, project.id);
    let preface: string | null = null;
    let learned: string | null = null;
    let learn = true;
    let groupNote: string | null = null;
    let chatBefore: { role?: unknown; [k: string]: unknown }[] = [];
    try {
      if (deps.search) {
        learn = await learningEnabled(deps.db, owner);
        if (learn) learned = await learnedPreface(deps.db, deps.search.embedder, owner, request);
      }
      // what the user did with earlier proposals, read before this request joins the chat
      chatBefore = (await store.readChat(owner, id)) as { role?: unknown; [k: string]: unknown }[];
      preface = decisionPreface(chatBefore);
      groupNote = await projectNote(deps.db, owner, id);
      await store.appendChat(owner, id, { role: 'user', text: message, selection, ...(scope ? { scope } : {}) });
    } catch (e) {
      release();
      throw e;
    }
    const reply = { startedAt: Date.now() };
    replying.set(run, reply);
    let turnDone!: () => void;
    const turn = new Promise<void>((r) => { turnDone = r; });
    turns.add(turn);
    void turn.then(() => turns.delete(turn));
    const lang = requestLang(c);
    return streamSSE(c, async (sse) => {
      try {
        const myRequests = new Set<string>();
        const stop = () => {
          ac.abort();
          for (const rid of myRequests) pending.get(rid)?.reject(new Error('chat aborted'));
        };
        // The page went away (the phone sleeps, the tab closes, the connection drops): the reply is finished all the
        // same and kept in the chat, where the page finds it on return (on phones 8 of 14 replies did not land).
        // Only what needs the page stops: its listening (the browser renders the audio).
        let pageGone = false;
        sse.onAbort(() => {
          pageGone = true;
          for (const rid of myRequests) pending.get(rid)?.reject(new Error(PAGE_GONE));
        });
        ac.signal.addEventListener('abort', stop, { once: true });   // the Stop button (POST .../chat/stop), a new message, a restart, the limit below
        // an error's words in the page's language (the stored chat keeps the English)
        const send = (e: ChatEvent) => sse.writeSSE({ event: 'chat', data: JSON.stringify(e.type === 'error' ? { ...e, message: translateMessage(lang, e.message) } : e) });
        let reply = '';
        let lastError = '';
        let proposal: Extract<ChatEvent, { type: 'proposal' }> | null = null;
        let chain: Promise<unknown> = Promise.resolve();
        // how the turn ended, for the free changes: it failed (an error that is not a plan limit), or it was stopped
        let failed = false;
        let aborted = false;
        let arabicCardMade: ArabicCard | null = null;
        const emit = (e: ChatEvent) => {
          if (e.type === 'text') reply += e.delta;
          if (e.type === 'error') lastError = e.message;
          if (e.type === 'error' && (!e.code || e.code === 'auth')) failed = true;
          if (e.type === 'proposal') proposal = e;
          // a picture is kept with the chat when it arrives (above the reply, which is stored at the end)
          if (e.type === 'card') chain = chain.then(() => store.appendChat(owner, id, { role: 'card', svg: e.svg, alt: e.alt })).catch((err) => log.warn('could not store a chat card', { requestId: c.get('requestId'), err }));
          // "The feel" is kept the same way, as a card with `feel` and no picture: a page from before this release skips a
          // card with no picture, so the stored chat still opens there
          if (e.type === 'feel') { const { type: _type, ...feel } = e; chain = chain.then(() => store.appendChat(owner, id, { role: 'card', feel })).catch((err) => log.warn('could not store the feel card', { requestId: c.get('requestId'), err })); }
          chain = chain.then(() => send(e)).catch(() => {});
        };
        // A reply that runs too long is ended here, watched or not (config.ts REPLY_LIMIT_MS): it ends as a failed
        // reply does (the same sentence, kept in the chat), the turn stops and hands over the edits it had, and the
        // person's one reply and the reserve against the shared pools are free again.
        let timedOut = false;
        const limit = setTimeout(() => {
          if (ac.signal.aborted) return;
          timedOut = true;
          log.warn('a reply ran past the limit and was ended', { requestId: c.get('requestId'), limitMs: deps.replyLimitMs ?? REPLY_LIMIT_MS, pageGone });
          emit({ type: 'error', message: explainError('Request timed out.').message });
          ac.abort();
        }, deps.replyLimitMs ?? REPLY_LIMIT_MS);
        limit.unref();
        // First sound fast: the first request of a track's chat gets a shipped groove to play at once, picked from
        // the request's words (ai/starter.ts; no AI call). The reply's first event, before the model is asked.
        // In Arabic mode it is the picked rhythm at the tempo of the request's mood, as the hint tells the model.
        const starter = wantsStarter && !command && !chatBefore.some((e) => e.role === 'user') ? pickStarter(request, arabic ?? undefined) : null;
        if (starter) emit({ type: 'starter', ...starter });
        // the person's usage before this turn: a turn a restart cuts has its rows (after this one) taken off their
        // allowance (fix 7). One reply runs per person at a time, and the rows are this project's.
        const usageFloor = hosted
          ? await deps.db.query<{ id: string }>('select coalesce(max(id), 0)::text as id from usage_events where user_id = $1', [owner]).then((q) => q.rows[0].id, () => null)
          : null;
        try {
          if (!hosted) await usage.assertUnderCap();   // hosted: checked before the request and before every round
          const prior = await loadHistory(owner, id, project.id);
          const notes = [prior.abortedTail ? PREVIOUS_TURN_STOPPED_NOTE : null, groupNote, learned, style === 'short' ? SHORT_REPLY_NOTE : null, intent === 'board' && !command ? BOARD_NOTE : null, preface].filter((x): x is string => Boolean(x));
          // the model for this request: sized by a small Haiku call, moved up to Opus when the chat goes badly
          const route = deps.routing
            ? await pickModel({
              db: deps.db, client: getClient(apiKey ?? ''), embedder: deps.search?.embedder, usage, userId: owner, projectId: project.id,
              request, code, chat: chatBefore, deep, hosted: Boolean(hosted), now: now(), signal: ac.signal,
            })
            : null;
          const r = await runAgent(
            {
              code, selection: selection ?? null, message: request, deep, history: prior.messages, inspectReport: null,
              ...(command?.noEdits ? { noEdits: true } : {}),
              ...(intent === 'board' || command?.name === 'board' ? { noGroove: true } : {}),
              ...(starter && intent !== 'board' ? { starter } : {}),
              ...(notes.length ? { preface: notes.join('\n\n') } : {}),
              ...(arabic ? { hint: arabicHint(arabic, request) } : {}),
            },
            {
              ...(wantsSteps ? { steps: true } : {}),
              // the rounds go as a message thread, carried to this chat's next message (ai/threads.ts)
              client: getClient(apiKey ?? '', { thread: { key: run } }),
              usage,
              explainError,
              // the assistant answers in the page's language (ai/prompt.ts languageNote)
              lang,
              ...(route ? { model: route.model, effort: route.effort } : {}),
              // a request about one part changes only so much of the track (ai/scope.ts); a selection bounds it already
              ...(route?.budget && !selection ? { editBudget: route.budget } : {}),
              // what the person asked for that the library lacks: the admin view reads it (counts, no text)
              ...(hosted ? {
                noteSoundGap: async (g: { sound: string; kind: 'sound' | 'effect'; usedInstead: string }) => {
                  await deps.db.query('insert into sound_gaps (user_id, project_id, sound, kind, used_instead) values ($1, $2, $3, $4, $5)',
                    [owner, project.id, g.sound, g.kind, g.usedInstead]).catch((err) => log.warn('could not log a sound gap', { err }));
                },
              } : {}),
              ...(hosted ? { maxTokens: HOSTED_MAX_OUTPUT_TOKENS } : {}),
              extraSounds: await store.sampleNames(owner, id).catch(() => []),
              checkUser: owner,
              ...(deps.search ? { search: searchFor(deps.db, deps.search, owner, { decisions: learn }) } : {}),
              emit,
              signal: ac.signal,
              // what the person added meanwhile, kept in the chat where it was read (before this reply's words)
              takeSteers: () => {
                const s = mine.inbox.splice(0);
                for (const m of s) chain = chain.then(() => store.appendChat(owner, id, { role: 'user', text: m.text, steered: true })).catch((err) => log.warn('could not store an added message', { requestId: c.get('requestId'), err }));
                return s;
              },
              requestAnalysis: (fromSec, toSec, working) =>
                new Promise<AnalysisReport>((resolve, reject) => {
                  if (ac.signal.aborted) return reject(new Error('chat aborted'));
                  if (pageGone) return reject(new Error(PAGE_GONE));
                  const requestId = randomUUID();
                  myRequests.add(requestId);
                  const done = () => { clearTimeout(timer); pending.delete(requestId); myRequests.delete(requestId); };
                  const timer = setTimeout(() => {
                    done();
                    reject(new Error(`analysis timed out after ${ANALYSIS_TIMEOUT_MS / 1000} s`));
                  }, ANALYSIS_TIMEOUT_MS);
                  pending.set(requestId, {
                    resolve: (v) => { done(); resolve(v); },
                    reject: (e) => { done(); reject(e); },
                  });
                  emit({ type: 'analysis_request', requestId, fromSec, toSec, code: working });
                }),
            },
          );
          mine.reading = false;
          aborted = r.aborted;
          // cut by a deploy's restart: say so, with what to do (the request stays in the chat to send again)
          if (r.aborted && draining) emit({ type: 'error', message: RESTARTED_REPLY });
          // Arabic mode: what the change uses and whether its notes are inside the maqam, read from the returned code by
          // the check service (ai/arabicCheck.ts; no AI call, so no cost)
          const made = proposal as Extract<ChatEvent, { type: 'proposal' }> | null;   // set inside emit
          if (arabic && made && !r.aborted && !made.partial) {
            arabicCardMade = await arabicCard(made.code, arabic, { user: owner, extraSounds: await store.sampleNames(owner, id).catch(() => []) });
            emit({ type: 'arabic', card: arabicCardMade });
          }
          // how the turn went, next to its model choice (measurement only)
          if (route) await recordTurn(deps.db, route.eventId, r.stats).catch((err) => log.warn('could not record a turn', { err }));
          // an aborted turn keeps its completed tool rounds; an over-long history continues as a recap
          const next = await nextHistory(r.history, {
            // the agent appends this turn's composed request right after the prior history
            requests: [...prior.requests, { at: prior.messages.length, text: message }],
            aborted: r.aborted,
            acceptedEdits: async () => (await store.listVersions(owner, id)).filter((v) => v.source === 'ai').map((v) => v.message),
          });
          cacheHistory(owner, id, project.id, next);
          // stored too, so the model remembers the conversation after a server restart
          await store.writeModelHistory(owner, id, next).catch((e) => log.warn('could not store the chat history', { requestId: c.get('requestId'), err: e }));
        } catch (e) {
          if (e instanceof SpendStopError) emit({ type: 'error', message: e.message, code: e.code, ...(e.canUpgrade ? { canUpgrade: true } : {}) });
          else {
            const f = explainError((e as Error).message);
            emit({ type: 'error', message: f.message, ...(f.auth ? { code: 'auth' as const } : {}) });
          }
          emit({ type: 'done', costUsd: 0, spentTodayUsd: await usage.spentToday().catch(() => 0) });
        } finally {
          // A turn on the free replies that cost money uses one of them: one the person got (finished, or stopped by the
          // person or by a plan limit part-way). Free, though its rounds are still paid for:
          //  - a reply cut by a restart, always, with or without the edits it had made: the person cannot cause a
          //    restart, and a partial change found on return is not kept by itself ("Not kept.");
          //  - a reply that failed, only when it handed no change over. One that errors late after its edits still
          //    hands them over and the app keeps them: a change the person got is one change, or a free account
          //    would get them without end.
          clearTimeout(limit);
          const handedOver = proposal !== null;   // set inside emit, before the turn ends
          const restarted = draining && (aborted || ac.signal.aborted);
          const cut = (aborted && draining) || (failed && !handedOver);
          // a turn the restart cut is not the person's: its rounds stay recorded, but their allowance leaves them out
          if (restarted && usageFloor !== null) {
            await deps.db.query('update usage_events set forgiven = true where user_id = $1 and project_id = $2 and id > $3::bigint', [owner, project.id, usageFloor])
              .catch((e) => log.warn('could not forgive a cut reply', { requestId: c.get('requestId'), err: e }));
          }
          if (meter?.tasted() && !cut) await countTasteReply(deps.db, owner, now()).catch((e) => log.warn('could not count a free reply', { requestId: c.get('requestId'), err: e }));
          release();
        }
        await chain;
        const text = reply || (lastError ? `[error] ${lastError}` : '');
        if (text) await store.appendChat(owner, id, { role: 'assistant', text });
        // ended by the limit after it had said something: the page that comes back still reads why it stopped
        // (the same after a restart cut it: the page reads to send it again)
        if ((timedOut || draining) && reply && lastError) await store.appendChat(owner, id, { role: 'assistant', text: `[error] ${lastError}` });
        // the proposed edit is kept with the chat, so a reload still offers it for review
        const proposed = proposal as Extract<ChatEvent, { type: 'proposal' }> | null;   // set inside emit
        if (proposed) {
          const { type: _, ...entry } = proposed;
          // `lands`: made by a server whose changes the app keeps by itself. A page that finds an undecided change in the
          // stored chat keeps it only with this mark, so nothing made before that release (made to be reviewed) is ever kept
          // by itself (studio/app/src/chat/land.ts)
          await store.appendChat(owner, id, { role: 'proposal', ...entry, lands: true });
        }
        if (arabicCardMade) await store.appendChat(owner, id, { role: 'assistant', text: arabicFallback(arabicCardMade, lang), arabic: arabicCardMade });
      } finally {
        release();
        if (replying.get(run) === reply) replying.delete(run);
        turnDone();
      }
    });
  });
  // Whether a reply for this project is still on its way into the chat, and for how long it has run: a page that
  // lost the stream waits on this, then reads the chat (GET /api/projects/:id)
  app.get('/api/projects/:id/chat/status', async (c) => {
    const reply = replyOf(key(userId(c), c.req.param('id')));
    return c.json(reply ? { running: true, ...reply } : { running: false });
  });
  // Stop: the turn ends after its current step and still hands over its edits so far (a partial proposal)
  // A message the person adds while a reply runs: read by that reply at its next step (`steered` names it then).
  // Refused when no reply is reading (none running, or it is finishing): the app sends it as the next message.
  app.post('/api/projects/:id/chat/steer', async (c) => {
    const { id: steerId, text } = await body(c, steerBody);
    const h = held.get(key(userId(c), c.req.param('id')));
    if (!h || !h.reading || h.ac.signal.aborted) return c.json({ accepted: false });
    if (h.inbox.length >= MAX_STEERS) return c.json({ accepted: false });
    h.inbox.push({ id: steerId, text });
    return c.json({ accepted: true });
  });

  // Taking an added message back before the reply read it (the app's Edit and Remove)
  app.post('/api/projects/:id/chat/unsteer', async (c) => {
    const { id: steerId } = await body(c, z.object({ id: steerBody.shape.id }));
    const h = held.get(key(userId(c), c.req.param('id')));
    const at = h ? h.inbox.findIndex((m) => m.id === steerId) : -1;
    if (at >= 0) h!.inbox.splice(at, 1);
    return c.json({ removed: at >= 0 });
  });

  app.post('/api/projects/:id/chat/stop', async (c) => {
    const ac = running.get(key(userId(c), c.req.param('id')));
    ac?.abort();
    return c.json({ stopped: Boolean(ac) });
  });

  // a deleted project's songs and changes leave the example search too
  if (deps.search) {
    app.delete('/api/projects/:id', async (c, next) => {
      const p = await store.info(userId(c), c.req.param('id')).catch(() => null);
      await next();
      if (p && c.res.ok) await forgetProject(deps.db, userId(c), p.id).catch(warnIndex);
    });
  }
  registerProjectRoutes(app, { ...deps, store });
  registerTrashRoutes(app, {
    store,
    hosted: Boolean(hosted),
    restoreLimit: hosted ? (owner, uuid) => projectLimit(deps.db, owner, now(), uuid) : undefined,
    onDeleted: deps.search ? (owner, uuid) => forgetProject(deps.db, owner, uuid).catch(warnIndex) : undefined,
    now,
  });
  // Video for TikTok: the clip's window, notes and mark (the export routes then make the MP4)
  if (hosted) on('POST', '/api/projects/:id/clip/plan', limiter.rate('inspect'));
  registerClips(app, {
    db: deps.db, store, hosted: Boolean(hosted), publicUrl: hosted?.publicUrl ?? 'https://shawarma.example', now,
    inspect: (code, who) => inspect(code, who), queryEvents: (code, from, to, who) => queryEvents(code, from, to, undefined, who),
  });
  const exportRoutes = registerExportRoutes(app, store, body, {
    dir: UPLOADS_DIR,
    // hosted: one export per person at a time, a global limit by CPU (ffmpeg), and the plan's storage
    ...(hosted ? {
      maxConcurrent: resolveExportConcurrency(),
      maxPerUser: 1,
      room: (owner: string, replacing: number) => exportRoom(deps.db, owner, replacing, now()),
      songExport: (owner: string, projectId: string) => songExportLimit(deps.db, owner, now(), projectId),
      // Free: MP3 only, counted as its file lands; WAV with a plan or a track paid for
      songFiles: async (owner: string, slug: string) => ({
        wav: (await planGate(deps.db, owner, { slug, now: now() })).files.wav,
        take: () => takeMp3(deps.db, owner, { slug, now: now() }),
      }),
      // the credit line names the maker by nickname; only a paid plan, or a payment for this track, may turn it off
      credit: async (owner: string, slug: string) => ({ artist: await nicknameOf(deps.db, owner), canHide: (await planGate(deps.db, owner, { slug, now: now() })).credit === 'optional' }),
    } : {}),
    ...deps.uploads,
    isDraining: () => draining,
  });
  // the parts pack (render/partsPack.ts): asking for one counts as an export
  if (hosted) { on('POST', '/api/projects/:id/parts', limiter.rate('exports')); on('POST', '/api/projects/:id/game', limiter.rate('exports')); }
  registerPartsRoutes(app, { isDraining: () => draining });
  const publicHost = hosted ? new URL(hosted.publicUrl).host : undefined;
  registerSampleRoutes(app, store, {
    serverPort: deps.serverPort ?? PORT,
    ...(hosted ? {
      tokens: sampleTokens(hosted.sessionSecret),
      origin: hosted.samplesOrigin ?? hosted.publicUrl,
      publicHost,
      quota: (owner, _id, bytes, replacing, folders) =>
        sampleQuota(deps.db, owner, bytes, replacing, folders.reduce((n, f) => n + f.files.reduce((m, x) => m + x.size, 0), 0), now()),
    } : {}),
  });
  // the MCP Registry's domain proof, and IndexNow's key file when its key is set (http/aiFiles.ts)
  // hosted: robots.txt's sitemaps and llms.txt's lines of the machines' pages only when they exist (machines/presence.ts)
  registerAiFiles(app, {
    distDir: deps.appDist, indexNowKey: deps.indexNowKey ?? null, googleConnectedAppsTokens: deps.googleConnectedAppsTokens ?? null, publicHost,
    ...(machinePagesNow ? { machineFilter: async (f: 'robots' | 'llms', text: string) => (f === 'robots' ? filterRobots : filterLlms)(text, await machinePagesNow!()) } : {}),
  });
  if (deps.appDist) {
    // the push worker with its own headers, or the kill switch's worker that removes itself (http/pushWorker.ts)
    registerPushWorker(app, deps.appDist, { off: hosted ? (hosted.push ?? pushConfig(process.env, hosted.publicUrl)).workerOff : false, publicHost });
    registerAppStatic(app, deps.appDist, hosted ? {
      isSignedIn: hasSession(deps.db), publicHost, assetArchive: deps.assetArchive,
      ...(machinePagesNow ? { machineLinks: async (html: string) => filterMachineLinks(html, await machinePagesNow!()) } : {}),
      security: { publicOrigin: new URL(hosted.publicUrl).origin, samplesOrigin: hosted.samplesOrigin ?? hosted.publicUrl, packsUrl: hosted.packsUrl },
    } : { assetArchive: deps.assetArchive });
  }

  const lifecycle: AppLifecycle = {
    async drain(timeoutMs, finishMs = Math.round((timeoutMs * 2) / 3)) {
      draining = true;
      agentApi?.drain();
      const chats = turns.size;
      const deadline = Date.now() + timeoutMs;
      const timeout = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)).unref());
      // running replies may finish first (fix 7): a cut reply is lost work for the person. What still runs then stops.
      if (turns.size && finishMs > 0) await Promise.race([Promise.allSettled([...turns]), timeout(Math.min(finishMs, timeoutMs))]);
      for (const ac of running.values()) ac.abort();
      await Promise.race([Promise.allSettled([...turns]), timeout(deadline - Date.now())]);
      const exports = await exportRoutes.drain(deadline - Date.now());
      return { chats, exports };
    },
  };
  return Object.assign(app, { lifecycle, agentApi, comebackMail, trackMail, push, dailyTrack, library });
}
