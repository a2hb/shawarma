// Hosted mode's extra rules on top of the routes: plan limits (projects, Think deeper),
// storage limits, the allowance and global cap before a chat, and what /api/me says.
import type { TrackMailConfig } from '../trackMail/trackMail';
import type { DailyConfig } from '../daily/machine';
import type { MachineConfig } from '../library/machine';
import type { Queryable } from '../db';
import type { GoogleConfig } from '../auth/mode';
import { LIMITS, type RateName, type RateRule } from '../auth/limits';
import { effectivePlan, onTrial, readSubscription, tasteRepliesUsed } from '../billing/allowance';
import type { ProProducts } from '../billing/config';
import { fileRefusal, planGate } from '../billing/entitlements';
import { gamePasses, PASSES } from '../billing/passes';
import { FREE_TASTE, PLANS, TRIAL, type PlanId } from '../billing/plans';
import type { PolarApi } from '../billing/polar';
import type { RevenueSink } from '../billing/revenue';
import type { ComebackConfig } from '../email/comeback';
import type { Mailer } from '../email/mailer';
import type { PushConfig } from '../push/config';
import type { PushDeps } from '../push/service';
import { trialUsed } from '../operator/emailHistory';

export interface HostedDeps {
  /** PUBLIC_URL (origin, no trailing slash). */
  publicUrl: string;
  sessionSecret: string;
  secureCookies: boolean;
  google: GoogleConfig;
  polar: PolarApi;
  webhookSecret: string;
  products: ProProducts;
  /** GLOBAL_DAILY_CAP_USD: AI spend across everyone per UTC day. */
  globalCapUsd: number;
  /** TRIAL_DAILY_CAP_USD: AI spend per UTC day by everyone on a trial together. */
  trialCapUsd: number;
  /** FREE_TASTE_DAILY_CAP_USD: AI spend per UTC day on Free's free replies, everyone's together. */
  tasteCapUsd: number;
  /** Where the song runtime fetches sample files (default PUBLIC_URL). */
  samplesOrigin?: string;
  /** SHAWARMA_ADMIN_EMAILS: who may use /admin (default nobody). */
  adminEmails?: string[];
  /** SHAWARMA_PACKS_URL: where the sound packs are served (deploy/fetch-samples.mts); absent: Strudel's CDNs. */
  packsUrl?: string;
  /** Sends sign-in codes (auth/emailCode.ts); absent: email is off, and email sign-in says it isn't available. */
  mailer?: Mailer;
  /** The come-back mail machine's switch and bounds (default: the environment, email/comeback.ts comebackConfig). */
  comebackMail?: ComebackConfig;
  /** The daily track machine's switch and bounds (default: the environment, daily/machine.ts dailyConfig). */
  dailyTrack?: DailyConfig;
  /** The library machine's and the loop pack machine's switches and bounds (default: the environment, library/machine.ts). */
  library?: MachineConfig;
  loopPack?: MachineConfig;
  /** The weekly mail's own switch (default: the environment, email/weekly.ts weeklyConfig). It needs the come-back switch too. */
  weeklyMail?: { on: boolean };
  /** One track a week by email (default: Settings, trackMail/trackMail.ts trackMailConfig). It needs the mail events secret. */
  trackMail?: TrackMailConfig;
  /** Push messages' keys and switches (default: the environment, push/config.ts pushConfig). */
  push?: PushConfig;
  /** Tests: the push request (default: fetch). */
  pushFetch?: PushDeps['fetch'];
  /** The secret the mail provider signs its reports with (default: RESEND_WEBHOOK_SECRET). */
  mailEventsSecret?: string | null;
  /** Paid orders to Umami's Revenue report (billing/revenue.ts); absent: not sent. */
  revenue?: RevenueSink;
  /** SHAWARMA_PRICE_SAR=on: visitors in Saudi Arabia are offered the riyal prices (billing/localPrice.ts). */
  priceSar?: boolean;
  /** Tests: other rate limits (null switches rate limits off). */
  rateRules?: Partial<Record<RateName, RateRule>> | null;
  now?: () => Date;
}

/** A refusal the app shows as is; `canUpgrade` adds an Upgrade button. */
export interface Refusal { error: string; code: string; canUpgrade?: boolean }

export async function planOf(db: Queryable, userId: string, now = new Date()): Promise<PlanId> {
  return effectivePlan(await readSubscription(db, userId), now);
}

export async function projectCount(db: Queryable, userId: string): Promise<number> {
  // a week's track (week_tracks: the one track a person made from a week's idea, week/idea.ts) is not counted:
  // the plan's number is for tracks of the person's own, plus one per weekly idea
  const r = await db.query<{ n: number }>(
    `select count(*)::int as n from projects p where p.owner_id = $1 and p.trashed_at is null
       and not exists (select 1 from week_tracks w where w.project_id = p.id)`, [userId]);
  return r.rows[0].n;
}

/** Bytes of all of one person's sample and export files (from the tables that mirror the file store). */
export async function storageBytes(db: Queryable, userId: string): Promise<number> {
  const r = await db.query<{ n: number }>(
    `select (coalesce((select sum(s.bytes) from samples s join projects p on p.id = s.project_id where p.owner_id = $1), 0)
           + coalesce((select sum(e.bytes) from exports e join projects p on p.id = e.project_id where p.owner_id = $1), 0))::float8 as n`,
    [userId],
  );
  return r.rows[0].n;
}

const mb = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;
const gb = (bytes: number) => `${(bytes / 1024 / 1024 / 1024).toFixed(bytes % (1024 ** 3) === 0 ? 0 : 1)} GB`;
/** "180 MB" under a gigabyte, else "1.4 GB". */
export const size = (bytes: number) => (bytes < 1024 ** 3 ? mb(bytes) : gb(bytes));
const START_TRIAL = `start a ${TRIAL.days}-day free trial of Pro`;
const UPGRADE = 'upgrade to Pro';

/** How a refusal on Free offers Pro: its free trial, or Pro itself to someone who has had the trial (emailHistory.ts). */
export async function proOffer(db: Queryable, userId: string): Promise<string> {
  return (await trialUsed(db, userId)) ? UPGRADE : START_TRIAL;
}

/**
 * Every song download, uncounted (WAV and MP3): a paid plan or its trial, an account from before downloads moved to
 * Pro, and, with `slug` (the track's id in the app), a track this account paid for once. Free's 3 MP3s a month are
 * not this: billing/entitlements.ts planGate says both.
 */
export async function canExportSong(db: Queryable, userId: string, now = new Date(), slug?: string): Promise<boolean> {
  return (await planGate(db, userId, { slug, now })).files.wav;
}

/** Refuses a song download the person may not have: a WAV on Free, or an MP3 when this month's free ones are used. */
export const songExportLimit = (db: Queryable, userId: string, now = new Date(), slug?: string, kind: 'mp3' | 'wav' = 'mp3'): Promise<Refusal | null> =>
  fileRefusal(db, userId, kind, { slug, now });

/** Refuses the parts pack (render/partsPack.ts) on Free: it is part of the paid plans, their trial included, and of a game pass for its tracks. */
export const partsPackLimit = (db: Queryable, userId: string, now = new Date(), projectId?: string): Promise<Refusal | null> => fileRefusal(db, userId, 'parts', { now, projectId });

/** What the plan has room for. On Free, a game pass (billing/passes.ts) brings room for its tracks and Pro's for their files. */
export async function planRoom(db: Queryable, userId: string, plan: PlanId): Promise<{ maxProjects: number; storageBytes: number; maxExportBytes: number }> {
  const { maxProjects, storageBytes, maxExportBytes } = PLANS[plan];
  const passes = plan === 'free' ? await gamePasses(db, userId) : 0;
  return passes ? { maxProjects: maxProjects + passes * PASSES.game.tracks, storageBytes: PLANS.pro.storageBytes, maxExportBytes: PLANS.pro.maxExportBytes } : { maxProjects, storageBytes, maxExportBytes };
}

/**
 * Refuses a new project (create, duplicate) once the plan's project count is reached. Someone already
 * over it (Free used to keep more) keeps every project; they just can't make another.
 */
export async function projectLimit(db: Queryable, userId: string, now = new Date(), restoring?: string): Promise<Refusal | null> {
  // a week's track coming back from the trash: it never counted, so it needs no room
  if (restoring && /^[0-9a-f-]{36}$/i.test(restoring) && (await db.query('select 1 from week_tracks w join projects p on p.id = w.project_id where w.project_id = $1 and p.owner_id = $2', [restoring, userId])).rowCount) return null;
  const plan = await planOf(db, userId, now);
  const max = (await planRoom(db, userId, plan)).maxProjects;
  const n = await projectCount(db, userId);
  if (n < max) return null;
  if (plan === 'pro') return { error: `You have ${n} projects, the most on Pro. Delete one to make room, or change to Studio (Manage billing) for up to ${PLANS.studio.maxProjects.toLocaleString('en-US')}.`, code: 'project_limit' };
  if (plan !== 'free') return { error: `You have ${n} projects, the most Shawarma keeps for one person. Delete one to make room.`, code: 'project_limit' };
  const more = `or ${await proOffer(db, userId)} for up to ${PLANS.pro.maxProjects}`;
  return n === max
    ? { error: `You have ${max} projects, the most on the Free plan. Delete one to make room, ${more}.`, code: 'project_limit', canUpgrade: true }
    : { error: `You have ${n} projects and the Free plan keeps ${max}, so you can't make a new one. Delete some, ${more}.`, code: 'project_limit', canUpgrade: true };
}

/** Refuses Think deeper on plans without it, during Pro's trial, and on Free's free replies (FREE_TASTE). */
export async function deepLimit(db: Queryable, userId: string, now = new Date()): Promise<Refusal | null> {
  const row = await readSubscription(db, userId);
  const plan = effectivePlan(row, now);
  if (onTrial(row, now)) {
    if (TRIAL.thinkDeeper) return null;
    return { error: 'Careful mode starts when your trial ends and Pro begins. Turn it off to send this message.', code: 'upgrade_required' };
  }
  if (PLANS[plan].thinkDeeper) return null;
  if (plan === 'free' && FREE_TASTE.thinkDeeper && await tasteRepliesUsed(db, userId, now) < FREE_TASTE.replies) return null;
  return { error: `Careful mode is part of Pro. Turn it off to send this message, or ${await proOffer(db, userId)}.`, code: 'upgrade_required', canUpgrade: true };
}

/**
 * Storage check before writing `bytes` more (replacing `replacing` bytes of an existing file). Files over
 * the plan's storage (Free used to get more) are kept; nothing new is added until there is room.
 */
export async function storageLimit(db: Queryable, userId: string, bytes: number, replacing = 0, now = new Date()): Promise<Refusal | null> {
  const plan = await planOf(db, userId, now);
  const cap = (await planRoom(db, userId, plan)).storageBytes;
  const used = await storageBytes(db, userId);
  if (used - replacing + bytes <= cap) return null;
  if (plan === 'pro') {
    return { error: `Your files use ${size(used)} of the ${size(cap)} Pro gives each person. Delete old downloads or samples to make room, or change to Studio (Manage billing) for ${size(PLANS.studio.storageBytes)}.`, code: 'storage_limit' };
  }
  if (plan !== 'free') {
    return { error: `Your files use ${size(used)} of the ${size(cap)} each person gets. Delete old downloads or samples to make room.`, code: 'storage_limit' };
  }
  const more = `or ${await proOffer(db, userId)} for ${size(PLANS.pro.storageBytes)}`;
  return used > cap
    ? { error: `Your files use ${size(used)} and the Free plan gives each person ${size(cap)}, so nothing new fits. Delete old downloads or samples, ${more}.`, code: 'storage_limit', canUpgrade: true }
    : { error: `Your files use ${size(used)} of the ${size(cap)} the Free plan gives each person. Delete old downloads or samples to make room, ${more}.`, code: 'storage_limit', canUpgrade: true };
}

/**
 * Room for one export that replaces `replacing` bytes of files with the same name: the storage the
 * person has left, but never more than the plan's largest export. Comes with the message to show
 * when the export does not fit.
 */
export async function exportRoom(db: Queryable, userId: string, replacing = 0, now = new Date()): Promise<Refusal & { bytes: number }> {
  const plan = await planOf(db, userId, now);
  const { storageBytes: cap, maxExportBytes } = await planRoom(db, userId, plan);
  const left = Math.max(0, cap - (await storageBytes(db, userId)) + replacing);
  if (maxExportBytes < left) {
    const error = plan === 'free'
      ? `One download can be at most ${size(maxExportBytes)} on the Free plan. Download a shorter section, or ${await proOffer(db, userId)} for downloads up to ${size(PLANS.pro.maxExportBytes)}.`
      : `One download can be at most ${size(maxExportBytes)}. Download a shorter section of the track.`;
    return { bytes: maxExportBytes, error, code: 'export_too_large', ...(plan === 'free' ? { canUpgrade: true } : {}) };
  }
  // the message storageLimit gives for anything past what is left
  const r = (await storageLimit(db, userId, left + 1, replacing, now))!;
  return { bytes: left, ...r };
}

/** Sample check: the project's samples stay within LIMITS.sampleBytesPerProject, the person's files within storage. */
export async function sampleQuota(db: Queryable, userId: string, bytes: number, replacing: number, projectSampleBytes: number, now = new Date()): Promise<string | null> {
  if (projectSampleBytes - replacing + bytes > LIMITS.sampleBytesPerProject) {
    return `This project's samples would use more than ${mb(LIMITS.sampleBytesPerProject)}. Delete some samples first, or use a shorter or compressed file.`;
  }
  return (await storageLimit(db, userId, bytes, replacing, now))?.error ?? null;
}
