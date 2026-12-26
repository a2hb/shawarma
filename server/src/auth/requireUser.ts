// Hosted mode: every /api request needs a session (replaces localOwner). Without one: 401 JSON, which the
// app turns into the landing page.
import type { Context, MiddlewareHandler } from 'hono';
import type { Db } from '../db';
import type { AppEnv } from './context';
import { readSession, sessionToken, setSessionCookie } from './sessions';

export const SIGNED_OUT_MESSAGE = 'You are signed out. Sign in again to continue.';

/** `now`: the app's clock (hosted deps), so a session's refresh is stamped on the same clock as everything else. */
export function requireUser(db: Db, opts: { secureCookies: boolean; now?: () => Date }): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const token = sessionToken(c);
    const s = await readSession(db, token, opts.now?.() ?? new Date());
    if (!s) return c.json({ error: SIGNED_OUT_MESSAGE, code: 'signed_out' }, 401);
    if (s.refreshed && token) setSessionCookie(c, token, { secure: opts.secureCookies });
    c.set('user', s.user);
    await next();
  };
}

/** For registerAppStatic: whether `/` should be the app (signed in) or the landing page. */
export const hasSession = (db: Db) => async (c: Context) => Boolean(await readSession(db, sessionToken(c)));
