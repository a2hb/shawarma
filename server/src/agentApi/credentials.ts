// API keys and what a key or OAuth connection may do. A key is `shk_` + 32 random bytes (base64url); only its
// SHA-256 is stored, with its last four characters to tell keys apart. Keys and OAuth tokens work only on
// /v1 and /mcp (bearer.ts): the session routes (billing, the account, key management) never read them.
import { createHash, randomBytes } from 'node:crypto';
import { tx, type Db, type Queryable } from '../db';
import type { SessionUser } from '../auth/context';

export const SCOPES = ['songs:read', 'songs:write', 'songs:compose', 'audio:export'] as const;
export type Scope = (typeof SCOPES)[number];
export const isScope = (s: unknown): s is Scope => typeof s === 'string' && (SCOPES as readonly string[]).includes(s);

/** What each scope allows, in the words the consent page and the Development page use. */
export const SCOPE_WORDS: Record<Scope, string> = {
  'songs:read': 'See your tracks and their versions',
  'songs:write': 'Make, change, restore and share tracks from music code',
  'songs:compose': 'Have Shawarma make and change tracks (counts toward your monthly chat use)',
  'audio:export': 'Download tracks as MP3 or WAV files',
};

export const KEY_PREFIX = 'shk_';
export const sha256 = (s: string) => createHash('sha256').update(s).digest();
export const randomToken = (prefix: string) => `${prefix}${randomBytes(32).toString('base64url')}`;

/** Who is calling /v1 or /mcp: the person, and the key or connection the call came through. */
export interface Credential { kind: 'key' | 'oauth'; id: string; name: string; scopes: Scope[] }
export interface Caller { user: SessionUser; credential: Credential }

export class KeyError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409) { super(message); }
}

export interface Usage { requests: number; composes: number; writes: number; exports: number; costUsd: number }
export interface KeyView { id: string; name: string; last4: string; scopes: Scope[]; createdAt: string; lastUsedAt: string | null; usage: Usage }

/** Use in the last 30 days, per key or connection id. */
export async function usageOf(db: Queryable, ids: string[]): Promise<Map<string, Usage>> {
  const out = new Map<string, Usage>(ids.map((id) => [id, { requests: 0, composes: 0, writes: 0, exports: 0, costUsd: 0 }]));
  if (!ids.length) return out;
  const days = await db.query<{ id: string; requests: number; composes: number; writes: number; exports: number }>(
    `select credential_id as id, sum(requests)::int as requests, sum(composes)::int as composes, sum(writes)::int as writes, sum(exports)::int as exports
     from api_usage_days where credential_id = any($1::uuid[]) and day > (now() at time zone 'utc')::date - 30 group by credential_id`,
    [ids],
  );
  for (const d of days.rows) Object.assign(out.get(d.id)!, { requests: d.requests, composes: d.composes, writes: d.writes, exports: d.exports });
  const money = await db.query<{ id: string; usd: number }>(
    `select coalesce(api_key_id, oauth_connection_id) as id, sum(cost_usd)::float8 as usd from usage_events
     where (api_key_id = any($1::uuid[]) or oauth_connection_id = any($1::uuid[])) and created_at > now() - interval '30 days'
     group by 1`,
    [ids],
  );
  for (const m of money.rows) out.get(m.id)!.costUsd = Math.round(m.usd * 1e6) / 1e6;
  return out;
}

/** Counts one request (and what it did) for a key or connection, today (UTC). */
export async function countUse(db: Queryable, c: Caller, what: 'requests' | 'composes' | 'writes' | 'exports'): Promise<void> {
  await db.query(
    `insert into api_usage_days (credential_id, day, user_id, ${what}) values ($1, (now() at time zone 'utc')::date, $2, 1)
     on conflict (credential_id, day) do update set ${what} = api_usage_days.${what} + 1`,
    [c.credential.id, c.user.id],
  );
}

export async function createKey(db: Db, userId: string, rawName: unknown, rawScopes: unknown, maxKeys: number): Promise<{ key: KeyView; secret: string }> {
  const name = typeof rawName === 'string' ? rawName.replace(/\s+/g, ' ').trim() : '';
  if (!name || name.length > 60) throw new KeyError('Give the key a name of 1 to 60 characters, for example the app you use it in.', 400);
  const scopes = rawScopes === undefined ? [...SCOPES] : Array.isArray(rawScopes) && rawScopes.length && rawScopes.every(isScope) ? [...new Set(rawScopes)] : null;
  if (!scopes) throw new KeyError(`Scopes are some of: ${SCOPES.join(', ')}.`, 400);
  const secret = randomToken(KEY_PREFIX);
  // the count and the insert under one lock per person, so parallel requests cannot pass the limit
  const r = await tx(db, async (q) => {
    await q.query('select pg_advisory_xact_lock(hashtext($1))', [`apikeys:${userId}`]);
    const n = (await q.query<{ n: number }>('select count(*)::int as n from api_keys where user_id = $1 and revoked_at is null', [userId])).rows[0].n;
    if (n >= maxKeys) throw new KeyError(`You can have at most ${maxKeys} keys. Revoke one you no longer use first.`, 409);
    return q.query<{ id: string; created_at: Date }>(
      'insert into api_keys (user_id, name, key_hash, last4, scopes) values ($1, $2, $3, $4, $5) returning id, created_at',
      [userId, name, sha256(secret), secret.slice(-4), SCOPES.filter((s) => scopes.includes(s))],
    );
  });
  return {
    secret,
    key: { id: r.rows[0].id, name, last4: secret.slice(-4), scopes: SCOPES.filter((s) => scopes.includes(s)), createdAt: r.rows[0].created_at.toISOString(), lastUsedAt: null, usage: { requests: 0, composes: 0, writes: 0, exports: 0, costUsd: 0 } },
  };
}

/** The person's keys that are not revoked, newest first, with their use. */
export async function listKeys(db: Queryable, userId: string): Promise<KeyView[]> {
  const r = await db.query<{ id: string; name: string; last4: string; scopes: Scope[]; created_at: Date; last_used_at: Date | null }>(
    'select id, name, last4, scopes, created_at, last_used_at from api_keys where user_id = $1 and revoked_at is null order by created_at desc',
    [userId],
  );
  const usage = await usageOf(db, r.rows.map((k) => k.id));
  return r.rows.map((k) => ({
    id: k.id, name: k.name, last4: k.last4, scopes: k.scopes, createdAt: k.created_at.toISOString(),
    lastUsedAt: k.last_used_at?.toISOString() ?? null, usage: usage.get(k.id)!,
  }));
}

export async function revokeKey(db: Queryable, userId: string, id: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return false;
  const r = await db.query('update api_keys set revoked_at = now() where id = $1 and user_id = $2 and revoked_at is null', [id, userId]);
  return Boolean(r.rowCount);
}

/** The caller a key stands for, or null (unknown, revoked, or the account is deleted or suspended). */
export async function callerForKey(db: Queryable, secret: string): Promise<Caller | null> {
  if (!/^shk_[A-Za-z0-9_-]{43}$/.test(secret)) return null;
  const r = await db.query<{ id: string; name: string; scopes: Scope[]; user_id: string; email: string; uname: string | null; avatar_url: string | null }>(
    `select k.id, k.name, k.scopes, u.id as user_id, u.email, u.name as uname, u.avatar_url
     from api_keys k join users u on u.id = k.user_id
     where k.key_hash = $1 and k.revoked_at is null and u.deleted_at is null and u.suspended_at is null`,
    [sha256(secret)],
  );
  const k = r.rows[0];
  if (!k) return null;
  await db.query(`update api_keys set last_used_at = now() where id = $1 and (last_used_at is null or last_used_at < now() - interval '1 minute')`, [k.id]);
  return { user: { id: k.user_id, email: k.email, name: k.uname, avatarUrl: k.avatar_url }, credential: { kind: 'key', id: k.id, name: k.name, scopes: k.scopes } };
}
