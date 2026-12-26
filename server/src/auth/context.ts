// Who a request is for. Every route reads `c.get('user')` and passes its id to the store, which only
// touches that user's rows. Local mode (this file): one owner, signed in on every request. Hosted mode
// replaces `localOwner` with a session check (requireUser).
import type { MiddlewareHandler } from 'hono';
import type { Db, Queryable } from '../db';

export interface SessionUser { id: string; email: string; name: string | null; avatarUrl: string | null }
/** `requestId` is set by the request log (http/requestLog.ts) on every request. */
export type AppEnv = { Variables: { user: SessionUser; requestId: string } };

export const DEFAULT_OWNER_EMAIL = 'owner@localhost';

const toUser = (r: { id: string; email: string; name: string | null; avatar_url: string | null }): SessionUser =>
  ({ id: r.id, email: r.email, name: r.name, avatarUrl: r.avatar_url });

/** The user with this email, created when missing (idempotent, safe under concurrent calls). */
export async function ensureUser(db: Queryable, email: string, name: string | null = null): Promise<SessionUser> {
  const r = await db.query(
    `insert into users (email, name) values ($1, $2)
     on conflict (email) do update set email = users.email
     returning id, email, name, avatar_url`,
    [email.trim(), name],
  );
  return toUser(r.rows[0]);
}

/** The local-mode owner: SHAWARMA_OWNER_EMAIL, default owner@localhost. */
export function ownerEmail(env: NodeJS.ProcessEnv = process.env): string {
  return env.SHAWARMA_OWNER_EMAIL?.trim() || DEFAULT_OWNER_EMAIL;
}

/**
 * Local mode: every request is signed in as the one owner user (created on first use, then cached for
 * the life of the process).
 */
export function localOwner(db: Db, email = ownerEmail()): MiddlewareHandler<AppEnv> {
  let owner: Promise<SessionUser> | null = null;
  return async (c, next) => {
    owner ??= ensureUser(db, email).catch((e) => { owner = null; throw e; });
    c.set('user', await owner);
    await next();
  };
}
