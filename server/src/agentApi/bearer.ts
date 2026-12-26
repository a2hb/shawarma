// Who is calling /v1 or /mcp: `Authorization: Bearer <API key or OAuth access token>`, nothing else. The
// session cookie is never read here (so a page in someone's browser cannot use these routes for them, and
// the Origin check of /api is not needed); a key or token is never read by the session routes. A missing or
// bad token gets 401 with the challenge that points MCP clients at the resource metadata (RFC 9728, RFC 6750).
import type { Context, MiddlewareHandler } from 'hono';
import type { AppEnv } from '../auth/context';
import { hitRate, type RateRule } from '../auth/limits';
import type { Queryable } from '../db';
import { callerForKey, countUse, SCOPES, type Caller, type Scope } from './credentials';
import { callerForAccessToken, metadataUrl, resources } from './oauth/server';

export type AgentEnv = { Variables: AppEnv['Variables'] & { caller: Caller } };

const quote = (s: string) => s.replace(/["\\]/g, '');

export interface BearerDeps {
  db: Queryable;
  publicUrl: string;
  /** Which door: the token's resource must be this one or the whole site. */
  door: '/mcp' | '/v1';
  /** Per key or connection, any request; null: off. */
  rate: RateRule | null;
  /** Per person, any request with any of their keys and connections; null: off. */
  userRate?: RateRule | null;
}

export function challenge(publicUrl: string, door: '/mcp' | '/v1', error?: { code: 'invalid_token'; description: string }): string {
  const meta = `resource_metadata="${metadataUrl(publicUrl, door)}"`;
  return error
    ? `Bearer error="${error.code}", error_description="${quote(error.description)}", ${meta}`
    : `Bearer ${meta}, scope="${SCOPES.join(' ')}"`;
}

export function bearerAuth(deps: BearerDeps): MiddlewareHandler<AgentEnv> {
  const r = resources(deps.publicUrl);
  const allowed = [r.site, deps.door === '/mcp' ? r.mcp : r.v1];
  return async (c, next) => {
    if (c.req.method === 'OPTIONS') return next();
    const h = c.req.header('authorization') ?? '';
    const m = /^Bearer\s+(\S+)\s*$/i.exec(h);
    if (!m) {
      c.header('WWW-Authenticate', challenge(deps.publicUrl, deps.door));
      return c.json({ error: 'This needs an API key: send "Authorization: Bearer shk_..." (make one in Shawarma: your avatar menu, Development), or connect with OAuth.', code: 'unauthorized' }, 401);
    }
    const token = m[1];
    const caller = token.startsWith('shk_') ? await callerForKey(deps.db, token) : await callerForAccessToken(deps.db, token, allowed);
    if (!caller) {
      c.header('WWW-Authenticate', challenge(deps.publicUrl, deps.door, { code: 'invalid_token', description: 'The key or token is not valid: revoked, expired, mistyped, or made for another address.' }));
      return c.json({ error: 'This key or connection is not valid: it was revoked, has expired, is mistyped, or was made for another address.', code: 'invalid_token' }, 401);
    }
    if (deps.rate) {
      const hit = await hitRate(deps.db, `apiCredential:${caller.credential.id}`, deps.rate);
      if (!hit.ok) {
        c.header('Retry-After', String(hit.retryAfterSec));
        return c.json({ error: `Too many requests with this ${caller.credential.kind === 'key' ? 'key' : 'connection'}. Wait ${hit.retryAfterSec} seconds and try again.`, code: 'rate_limited', retry_after_sec: hit.retryAfterSec }, 429);
      }
    }
    // every key and connection has its own count; all of one person's together have this one too
    if (deps.userRate) {
      const hit = await hitRate(deps.db, `apiUser:${caller.user.id}`, deps.userRate);
      if (!hit.ok) {
        c.header('Retry-After', String(hit.retryAfterSec));
        return c.json({ error: `Too many requests from this account. Wait ${hit.retryAfterSec} seconds and try again.`, code: 'rate_limited', retry_after_sec: hit.retryAfterSec }, 429);
      }
    }
    await countUse(deps.db, caller, 'requests').catch(() => {});
    c.set('caller', caller);
    c.set('user', caller.user);
    await next();
  };
}

/** 403 with the scope challenge (MCP authorization, "Scope Challenge Handling"), or null when the caller has `scope`. */
export function scopeRefusal(c: Context, publicUrl: string, door: '/mcp' | '/v1', caller: Caller, scope: Scope): Response | null {
  if (caller.credential.scopes.includes(scope)) return null;
  c.header('WWW-Authenticate', `Bearer error="insufficient_scope", scope="${scope}", resource_metadata="${metadataUrl(publicUrl, door)}", error_description="This key or connection may not do that."`);
  return c.json({ error: `This ${caller.credential.kind === 'key' ? 'key' : 'connection'} may not do that: it needs the ${scope} scope.`, code: 'insufficient_scope', scope }, 403);
}
