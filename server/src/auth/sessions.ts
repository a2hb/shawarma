// Sessions: a random 32-byte cookie value; only its SHA-256 is stored (`sessions.id_hash`), so
// a database leak does not hand out working sessions. 30 days, sliding: a session used again after more
// than a day gets a fresh 30 days (and the cookie is set again), at most once a day.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Queryable } from '../db';
import type { SessionUser } from './context';

export const SESSION_COOKIE = 'shawarma_session';
export const SESSION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
export const SESSION_MS = SESSION_DAYS * DAY_MS;
/** A session is refreshed (expiry moved, cookie re-sent) at most this often. */
export const REFRESH_MS = DAY_MS;

export const hashToken = (token: string) => createHash('sha256').update(token).digest();

export interface SessionMeta { userAgent?: string | null; ip?: string | null }

/** Creates a session for `userId`; returns the cookie value (never stored as is). */
export async function createSession(db: Queryable, userId: string, meta: SessionMeta = {}, now = new Date()): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await db.query(
    `insert into sessions (id_hash, user_id, created_at, last_seen_at, expires_at, user_agent, ip)
     values ($1, $2, $3, $3, $4, $5, $6)`,
    [hashToken(token), userId, now, new Date(now.getTime() + SESSION_MS), meta.userAgent?.slice(0, 400) ?? null, validIp(meta.ip)],
  );
  return token;
}

const validIp = (ip: string | null | undefined) => {
  if (!ip) return null;
  const v = ip.replace(/^::ffff:/, '');
  return /^[0-9a-f:.]+$/i.test(v) && v.length <= 45 ? v : null;
};

export interface ReadSession { user: SessionUser; refreshed: boolean }

/**
 * The signed-in user for a cookie value, or null (unknown, expired, or a deleted or suspended account). Slides the
 * expiry when the session was last refreshed more than a day ago (`refreshed`: re-send the cookie).
 */
export async function readSession(db: Queryable, token: string | undefined, now = new Date()): Promise<ReadSession | null> {
  if (!token || token.length > 200) return null;
  const r = await db.query<{ id: string; email: string; name: string | null; avatar_url: string | null; last_seen_at: Date }>(
    `select u.id, u.email, u.name, u.avatar_url, s.last_seen_at
     from sessions s join users u on u.id = s.user_id
     where s.id_hash = $1 and s.expires_at > $2 and u.deleted_at is null and u.suspended_at is null`,
    [hashToken(token), now],
  );
  const row = r.rows[0];
  if (!row) return null;
  let refreshed = false;
  if (now.getTime() - row.last_seen_at.getTime() >= REFRESH_MS) {
    await db.query('update sessions set last_seen_at = $2, expires_at = $3 where id_hash = $1', [hashToken(token), now, new Date(now.getTime() + SESSION_MS)]);
    refreshed = true;
  }
  return { user: { id: row.id, email: row.email, name: row.name, avatarUrl: row.avatar_url }, refreshed };
}

export async function deleteSession(db: Queryable, token: string | undefined): Promise<void> {
  if (!token) return;
  await db.query('delete from sessions where id_hash = $1', [hashToken(token)]);
  // this device's push subscriptions (push/service.ts): a signed-out device gets no messages about the account
  await db.query('delete from push_subscriptions where session_hash = $1', [hashToken(token)]);
}

/**
 * Ends every session of one person ("Sign out everywhere"); returns how many. The sample links handed out to their
 * song runtime stop working too (their token epoch moves on: sampleTokens).
 */
export async function deleteUserSessions(db: Queryable, userId: string): Promise<number> {
  const n = (await db.query('delete from sessions where user_id = $1', [userId])).rowCount ?? 0;
  await db.query('delete from push_subscriptions where user_id = $1', [userId]);
  await db.query('update users set sample_epoch = sample_epoch + 1 where id = $1', [userId]);
  return n;
}

/** Removes expired sessions (run now and then). */
export async function purgeExpiredSessions(db: Queryable, now = new Date()): Promise<number> {
  return (await db.query('delete from sessions where expires_at <= $1', [now])).rowCount ?? 0;
}

export interface CookieOptions { secure: boolean }

export function setSessionCookie(c: Context, token: string, o: CookieOptions): void {
  setCookie(c, SESSION_COOKIE, token, { httpOnly: true, secure: o.secure, sameSite: 'Lax', path: '/', maxAge: SESSION_MS / 1000 });
}
export function clearSessionCookie(c: Context, o: CookieOptions): void {
  deleteCookie(c, SESSION_COOKIE, { path: '/', secure: o.secure, httpOnly: true, sameSite: 'Lax' });
}
export const sessionToken = (c: Context) => getCookie(c, SESSION_COOKIE);

// ---- small signed values (HMAC-SHA256 with SESSION_SECRET) ----

const mac = (secret: string, purpose: string, data: string) => createHmac('sha256', secret).update(`${purpose}\n${data}`).digest('base64url');

/** `data.signature`, bound to a purpose so a value signed for one use is refused for another. */
export function sign(secret: string, purpose: string, data: string): string {
  return `${data}.${mac(secret, purpose, data)}`;
}

/** The data of a value made by `sign` with the same secret and purpose, else null. */
export function unsign(secret: string, purpose: string, signed: string | undefined): string | null {
  if (!signed) return null;
  const i = signed.lastIndexOf('.');
  if (i <= 0) return null;
  const data = signed.slice(0, i);
  const a = Buffer.from(signed.slice(i + 1));
  const b = Buffer.from(mac(secret, purpose, data));
  return a.length === b.length && timingSafeEqual(a, b) ? data : null;
}

/** What a sample token says: whose files, and (newer tokens) for which project and token epoch. */
export interface SampleTokenClaims { userId: string; project: string | null; epoch: number | null; /** ms since 1970 */ expiresAt?: number }

/**
 * Links for the song runtime's sample files (GET /samples/<token>/...). The runtime is an opaque-origin
 * sandboxed iframe, so its fetches carry no cookies; the token in the URL says whose files these are.
 * It is signed, names one user, and expires (`ttlMs`, default 12 h); the app gets a fresh one each time
 * it lists a project's samples. A token may also name one project (its uuid: the token opens that project's
 * samples only) and the person's token epoch (users.sample_epoch, moved on by "Sign out everywhere", so old
 * tokens stop working). `db` (hosted): where `epoch` reads the person's current one.
 */
export function sampleTokens(secret: string, ttlMs = 12 * 60 * 60 * 1000, now: () => number = Date.now, o: { db?: Queryable } = {}) {
  const claims = (token: string): SampleTokenClaims | null => {
    const data = unsign(secret, 'samples', token);
    if (!data) return null;
    const [userId, exp, project, epoch] = data.split('~');
    if (!userId || !exp || parseInt(exp, 36) * 1000 <= now()) return null;
    const n = epoch ? parseInt(epoch, 36) : NaN;
    return { userId, project: project || null, epoch: Number.isFinite(n) ? n : null, expiresAt: parseInt(exp, 36) * 1000 };
  };
  return {
    /** A token for `userId`; `scope.project` (a project uuid) and `scope.epoch` narrow it (see above). */
    issue(userId: string, scope: { project?: string; epoch?: number } = {}): string {
      const parts = [userId, Math.floor((now() + ttlMs) / 1000).toString(36)];
      if (scope.project || scope.epoch !== undefined) parts.push(scope.project ?? '', scope.epoch !== undefined ? scope.epoch.toString(36) : '');
      return sign(secret, 'samples', parts.join('~'));
    },
    /** The user id the token was issued for, or null (forged, malformed or expired). */
    verify(token: string): string | null {
      return claims(token)?.userId ?? null;
    },
    /** Everything the token says, or null (forged, malformed or expired). */
    claims,
    /** The person's current token epoch (0 without a database, or for an unknown person). */
    async epoch(userId: string): Promise<number> {
      if (!o.db) return 0;
      return (await o.db.query<{ sample_epoch: number }>('select sample_epoch from users where id = $1', [userId])).rows[0]?.sample_epoch ?? 0;
    },
  };
}
export type SampleTokens = ReturnType<typeof sampleTokens>;
