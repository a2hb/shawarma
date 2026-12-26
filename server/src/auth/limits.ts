// Hosted-mode limits in one place: request rates (a Postgres fixed window, table
// rate_limits) and file sizes. Project counts and storage per person depend on the plan and live in
// billing/plans.ts (PLANS).
import type { Context, MiddlewareHandler } from 'hono';
import { getConnInfo } from '@hono/node-server/conninfo';
import type { Queryable } from '../db';
import type { AppEnv } from './context';

export interface RateRule { limit: number; windowSec: number }

export const LIMITS = {
  rate: {
    /** Starting a Google sign-in (and its callback), per IP. */
    signIn: { limit: 30, windowSec: 10 * 60 },
    /** Sign-in codes sent to one email address (auth/emailCode.ts). Each is an email against Resend's daily cap. */
    emailCode: { limit: 5, windowSec: 60 * 60 },
    /** Sign-in codes asked for from one IP, whatever the address. A little above the per-address limit: phones on one carrier often share an IP. */
    emailCodeIp: { limit: 10, windowSec: 60 * 60 },
    /** Sign-in codes and laptop links asked for from one IP (an IPv6 /64) per UTC day, whatever the address: one
     * network can't use up much of emailCodeDay. */
    emailCodeIpDay: { limit: 15, windowSec: 24 * 60 * 60 },
    /** Sign-in codes and laptop links per UTC day to addresses that have no account yet, from everyone together:
     * room left in Resend's free 100 a day (shared with another product) whatever happens. People who already have
     * an account are not counted or stopped by it, so filling it can't lock anyone out; the operator is alerted at
     * half and at full (auth/emailCode.ts emailSendLimits). */
    emailCodeDay: { limit: 60, windowSec: 24 * 60 * 60 },
    /** Sign-in code entries, per IP (each code also allows only 5 wrong tries). */
    emailVerify: { limit: 30, windowSec: 10 * 60 },
    /** Tries of a live code per address per UTC day, from anywhere: with 5 tries per code, guessing a 6-digit code
     * stays near 1 in 140 a year instead of 1 in 5. Entries when the address has no live code are not counted
     * (they can't sign in), so a stranger can't use the budget up without sending the owner codes. */
    emailVerifyAddress: { limit: 20, windowSec: 24 * 60 * 60 },
    /** Chat requests, per user. */
    chat: { limit: 40, windowSec: 10 * 60 },
    /** Song checks while typing (inspect + precheck), per user. The editor checks 600 ms after typing stops and only the latest waiting check runs (check service), so 1 a second is plenty. */
    inspect: { limit: 600, windowSec: 10 * 60 },
    /** Sample uploads, per user. */
    uploads: { limit: 120, windowSec: 10 * 60 },
    /** Exports started, per user. */
    exports: { limit: 30, windowSec: 60 * 60 },
    /** Admin API requests, per admin. */
    admin: { limit: 300, windowSec: 10 * 60 },
    /** "Export my data" downloads, per user. */
    accountExport: { limit: 5, windowSec: 60 * 60 },
    /** Saved versions (Save, accepting an AI change), per user. Each one is a stored copy of the song. */
    saves: { limit: 300, windowSec: 10 * 60 },
    /** Opening a checkout or the billing portal, per user. Each one calls Polar. */
    billing: { limit: 20, windowSec: 10 * 60 },
    /** Public song pages (/s/<id>): loading, plays, checks and reports, per IP (signed out too). */
    songPage: { limit: 300, windowSec: 10 * 60 },
    /** Error reports from browsers (POST /api/errors), per IP: a page that keeps failing can't fill the table. */
    errors: { limit: 30, windowSec: 10 * 60 },
    /** The public contact and notify forms (http/forms.ts), per IP. */
    forms: { limit: 10, windowSec: 60 * 60 },
    /** "Report this problem" reports (POST /api/feedback/report), per user per day. */
    reports: { limit: 10, windowSec: 24 * 60 * 60 },
    /** Moments the app sends for the Week 2 table (POST /api/me/moments), per user: a handful per page load. */
    moments: { limit: 60, windowSec: 10 * 60 },
    /** Push messages: a device's subscription (sent on each app load), the Settings switches and the taps on a message, per user. */
    push: { limit: 60, windowSec: 10 * 60 },
    /** The two times of a kept reply (POST /api/me/sound-times), per user: a room of its own, so they never use up the
     *  moments' and the named tests' room (one per kept reply; the day's rows are capped too, operator/soundTimes.ts). */
    soundTimes: { limit: 30, windowSec: 10 * 60 },
  },
  /** Versions kept per project (hosted mode); older ones are dropped as new ones are saved. */
  versionsPerProject: 500,
  /** Samples per project, in bytes (all files together). */
  sampleBytesPerProject: 50 * 1024 * 1024,
  /** One upload (today's limit). */
  uploadBytes: 25 * 1024 * 1024,
} as const satisfies { rate: Record<string, RateRule>; [k: string]: unknown };

export type RateName = keyof typeof LIMITS.rate;

export interface RateResult { ok: boolean; count: number; retryAfterSec: number }

/** Counts one hit for `key` in the current fixed window; ok while the count stays within `rule.limit`. */
export async function hitRate(db: Queryable, key: string, rule: RateRule, now = new Date()): Promise<RateResult> {
  const windowMs = rule.windowSec * 1000;
  const start = new Date(Math.floor(now.getTime() / windowMs) * windowMs);
  const r = await db.query<{ count: number }>(
    `insert into rate_limits (key, window_start, count) values ($1, $2, 1)
     on conflict (key, window_start) do update set count = rate_limits.count + 1
     returning count`,
    [key, start],
  );
  const count = r.rows[0].count;
  return { ok: count <= rule.limit, count, retryAfterSec: Math.max(1, Math.ceil((start.getTime() + windowMs - now.getTime()) / 1000)) };
}

/** Drops windows that ended more than a day ago. */
export async function purgeRateLimits(db: Queryable, now = new Date()): Promise<void> {
  await db.query(`delete from rate_limits where window_start < $1`, [new Date(now.getTime() - 24 * 60 * 60 * 1000)]);
}

const WHAT: Record<RateName, string> = {
  signIn: 'sign-in attempts',
  emailCode: 'sign-in codes for this address',
  emailCodeIp: 'sign-in codes from here',
  emailCodeIpDay: 'sign-in codes from here',
  emailCodeDay: 'sign-in codes today',
  emailVerify: 'code entries',
  emailVerifyAddress: 'code entries for this address',
  chat: 'messages to Shawarma',
  inspect: 'track checks',
  uploads: 'uploads',
  exports: 'downloads',
  admin: 'admin requests',
  accountExport: 'account data downloads',
  saves: 'saves',
  billing: 'billing requests',
  songPage: 'track page requests',
  errors: 'error reports',
  forms: 'messages',
  reports: 'problem reports',
  moments: 'requests',
  push: 'message settings',
  soundTimes: 'requests',
};

/** Limits counted per IP (the request may be signed out), not per user. */
const BY_IP: ReadonlySet<RateName> = new Set(['signIn', 'emailCodeIp', 'emailVerify', 'songPage', 'errors', 'forms']);

const wait = (sec: number) => (sec < 90 ? `${sec} seconds` : sec < 90 * 60 ? `${Math.ceil(sec / 60)} minutes` : `${Math.ceil(sec / 3600)} hours`);
export const rateMessage = (name: RateName, retryAfterSec: number) =>
  `Too many ${WHAT[name]} in a short time. Wait ${wait(retryAfterSec)} and try again.`;

/** The client's exact address: the socket peer, or the first X-Forwarded-For hop when TRUST_PROXY=1. */
export function clientAddress(c: Context, env: NodeJS.ProcessEnv = process.env): string {
  if (env.TRUST_PROXY === '1') {
    const fwd = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
    if (fwd) return fwd;
  }
  try { return getConnInfo(c).remote.address ?? 'unknown'; } catch { return 'unknown'; }
}

/** The 8 groups of an IPv6 address (a zone and an IPv4 tail allowed), or null when it is not one. */
function ipv6Groups(addr: string): number[] | null {
  let s = addr.split('%')[0].toLowerCase();
  const v4 = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (v4) {
    const b = v4.slice(1).map(Number);
    if (b.some((x) => x > 255)) return null;
    s = `${s.slice(0, v4.index)}${((b[0] << 8) | b[1]).toString(16)}:${((b[2] << 8) | b[3]).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const part = (h: string) => (h ? h.split(':') : []);
  const head = part(halves[0]);
  const tail = halves.length === 2 ? part(halves[1]) : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 2 ? fill < 1 : fill !== 0) return null;
  const all = [...head, ...Array<string>(fill).fill('0'), ...tail];
  if (!all.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
  return all.map((g) => parseInt(g, 16));
}

/**
 * The network an address counts as in rate keys: an IPv6 address by its /64 (one host or phone usually holds a
 * whole /64, so counting each address would let it change address for every request), an IPv4 address and an
 * IPv4-mapped IPv6 one as the IPv4 address. Anything else is kept as it is.
 */
export function rateNetwork(addr: string): string {
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(addr);
  if (mapped) return mapped[1];
  if (!addr.includes(':')) return addr;
  const g = ipv6Groups(addr);
  return g ? `${g.slice(0, 4).map((x) => x.toString(16)).join(':')}::/64` : addr;
}

/**
 * The client for rate limits and per-IP keys: clientAddress as its network (rateNetwork), so an IPv6 /64 is one
 * client. Sessions and logs keep the exact address (clientAddress).
 */
export function clientIp(c: Context, env: NodeJS.ProcessEnv = process.env): string {
  return rateNetwork(clientAddress(c, env));
}

export interface Limiter {
  /** Middleware: counts the request for the signed-in user (or the IP for `signIn`); 429 when over. */
  rate(name: RateName): MiddlewareHandler<AppEnv>;
}

/** Hosted mode: limits on. `enabled: false` (local mode) makes every check pass. */
export function createLimiter(db: Queryable, opts: { enabled: boolean; rules?: Partial<Record<RateName, RateRule>> }): Limiter {
  return {
    rate(name) {
      const rule = opts.rules?.[name] ?? LIMITS.rate[name];
      return async (c, next) => {
        if (!opts.enabled) return next();
        const who = BY_IP.has(name) ? `ip:${clientIp(c)}` : `user:${c.get('user').id}`;
        const r = await hitRate(db, `${name}:${who}`, rule);
        if (!r.ok) {
          c.header('Retry-After', String(r.retryAfterSec));
          return c.json({ error: rateMessage(name, r.retryAfterSec), code: 'rate_limited' }, 429);
        }
        return next();
      };
    },
  };
}
