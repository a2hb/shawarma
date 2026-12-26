// Sign-in for connectors (Claude.ai, ChatGPT and other MCP clients): Shawarma is its own OAuth 2.1 authorization
// server, following the MCP authorization spec.
//
//   GET  /.well-known/oauth-protected-resource[/mcp|/v1]  RFC 9728: which server issues tokens for /mcp and /v1
//   GET  /.well-known/oauth-authorization-server          RFC 8414: the endpoints and what they support
//   POST /oauth/register                                  RFC 7591 dynamic registration (https or loopback redirects)
//   GET  /consent?request=<id>                            the app's "Allow <app> to use your Shawarma?" screen
//   GET/POST /api/oauth/requests/:id                      what it shows, and the person's answer (session and Origin: /api)
//   POST /oauth/token                                     authorization_code and refresh_token (rotating, but not for Google)
//   POST /oauth/revoke                                    RFC 7009
//
// Clients are registered ones or client ID metadata documents (an https client_id, fetched and cached). Codes
// live minutes and work once; access tokens an hour; refresh tokens 30 days and are swapped on every use, and
// a used one presented again revokes the whole connection (it was copied). Only hashes are stored. Every
// token names its resource (RFC 8707): /mcp, /v1 or the whole site, and is only accepted there.
//
// Google's Connected Apps (Gemini, AI Mode in Search) want "persistent linking": a client
// whose every redirect is one of Google's (googleClient) keeps its refresh token, whose expiry moves 30 days on at
// each use, and a revocation of any of its tokens ends the whole connection (that is how Google unlinks).
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Context, Hono } from 'hono';
import { cors } from 'hono/cors';
import type { AppEnv } from '../../auth/context';
import { clientIp, hitRate } from '../../auth/limits';
import { tx, type Db, type Queryable } from '../../db';
import { isScope, randomToken, SCOPE_WORDS, SCOPES, sha256, usageOf, type Caller, type Scope, type Usage } from '../credentials';
import type { AgentLimits, ClientDocument } from '../options';

export interface OAuthDeps {
  db: Db;
  publicUrl: string;
  sessionSecret: string;
  limits: AgentLimits;
  /** Rate limits on (hosted mode, unless tests switch them off). */
  limitsOn: boolean;
  fetchClientDocument: (url: string) => Promise<ClientDocument>;
}

/** The resources tokens can be for: the MCP server, the web API, or both (the site). */
export function resources(publicUrl: string) {
  return { site: publicUrl, mcp: `${publicUrl}/mcp`, v1: `${publicUrl}/v1` };
}
export const metadataUrl = (publicUrl: string, path: '/mcp' | '/v1' | '') => `${publicUrl}/.well-known/oauth-protected-resource${path}`;

/** A resource indicator as compared: scheme and host lower-case, no trailing slash. */
function canonical(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.hash || raw.includes('#')) return null;
    return `${u.protocol}//${u.host}${u.pathname}`.replace(/\/+$/, '');
  } catch { return null; }
}

interface Client {
  client_id: string; kind: 'registered' | 'metadata'; client_name: string; client_uri: string | null; redirect_uris: string[];
  auth_method: 'none' | 'client_secret_post' | 'client_secret_basic'; secret_hash: Buffer | null; expires_at: Date | null;
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
/** The longest `state` a client may send (it is stored with the request until the person answers). */
const MAX_STATE = 1024;
/** Google's redirect hosts for Connected Apps (Gemini): the live one, sandbox and test. */
export const GOOGLE_REDIRECT_HOSTS: ReadonlySet<string> = new Set(['oauth-redirect.googleusercontent.com', 'oauth-redirect-sandbox.googleusercontent.com', 'oauth-redirect-test.googleusercontent.com']);
/**
 * The connectors the consent screen names and marks verified. Anyone can register a client (or publish a
 * document) that redirects to claude.ai or chatgpt.com (a custom GPT's callback is on chatgpt.com), so the
 * redirect alone proves nothing: the client must be a client ID metadata document served from the connector's
 * own host (`docHosts`, or a subdomain of one), and the redirect must be one of its hosts too.
 */
export const KNOWN_CONNECTORS: readonly { name: string; docHosts: readonly string[]; redirectHosts: ReadonlySet<string> }[] = [
  { name: 'Claude', docHosts: ['claude.ai', 'anthropic.com'], redirectHosts: new Set(['claude.ai']) },
  { name: 'ChatGPT', docHosts: ['chatgpt.com', 'openai.com'], redirectHosts: new Set(['chatgpt.com']) },
  { name: 'Google Gemini', docHosts: ['google.com'], redirectHosts: GOOGLE_REDIRECT_HOSTS },
];
const underHost = (host: string, base: string) => host === base || host.endsWith(`.${base}`);
/** The known connector a client is, or null: by its document's host and the redirect, never by what it calls itself. */
export function knownConnector(client: { kind: string; client_id: string }, redirectUri: string): string | null {
  if (client.kind !== 'metadata') return null;
  let doc: string; let to: string;
  try { doc = new URL(client.client_id).hostname; to = new URL(redirectUri).host; } catch { return null; }
  return KNOWN_CONNECTORS.find((k) => k.docHosts.some((h) => underHost(doc, h)) && k.redirectHosts.has(to))?.name ?? null;
}

/** One of Google's redirects: https, a Google redirect host (no port), a path under /r/ or /a/. A registered `/r/*` counts. */
export function isGoogleRedirect(raw: string): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  return u.protocol === 'https:' && !u.port && !u.username && !u.password && GOOGLE_REDIRECT_HOSTS.has(u.hostname) && /^\/[ra]\/[^/]/.test(u.pathname);
}
/** A client of Google's Connected Apps: every redirect it registered is Google's (so only Google ever gets its codes). */
export const googleClient = (c: { redirect_uris: string[] }) => c.redirect_uris.length > 0 && c.redirect_uris.every(isGoogleRedirect);

/**
 * Whether `asked` is a redirect the client registered: the same address, or, for Google's wildcard forms only
 * (https://oauth-redirect….googleusercontent.com/r/* and /a/*), a Google redirect on that host under that path.
 */
export function redirectMatches(registered: string, asked: string): boolean {
  if (registered === asked) return true;
  const m = /^https:\/\/([^/:@]+)\/([ra])\/\*$/.exec(registered);
  if (!m || !GOOGLE_REDIRECT_HOSTS.has(m[1]) || !isGoogleRedirect(asked) || asked.includes('*')) return false;
  const u = new URL(asked);
  return u.hostname === m[1] && u.pathname.startsWith(`/${m[2]}/`);
}

/** A redirect a client may register: https anywhere, http only back to this computer (loopback); no fragment. */
export function validRedirect(raw: unknown): boolean {
  if (typeof raw !== 'string' || raw.length > 2000 || raw.includes('#')) return false;
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.username || u.password) return false;
  if (u.protocol === 'https:') return Boolean(u.hostname);
  return u.protocol === 'http:' && LOOPBACK.has(u.hostname);
}
const isLoopback = (raw: string) => { try { return LOOPBACK.has(new URL(raw).hostname); } catch { return false; } };
const hostOf = (raw: string) => { try { return new URL(raw).host; } catch { return ''; } };
const clean = (s: unknown, max: number) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));

/** Space-separated scopes: all of them when none are asked for; null when one is unknown. */
function parseScopes(raw: unknown): Scope[] | null {
  if (raw === undefined || raw === null || (typeof raw === 'string' && !raw.trim())) return [...SCOPES];
  if (typeof raw !== 'string') return null;
  const asked = raw.trim().split(/\s+/);
  if (!asked.every(isScope)) return null;
  return SCOPES.filter((s) => asked.includes(s));
}

export function registerOAuth(app: Hono<AppEnv>, deps: OAuthDeps): void {
  const { db, publicUrl } = deps;
  const res = resources(publicUrl);
  const origin = new URL(publicUrl).origin;
  const L = deps.limits;

  /** The address's rate limit for one endpoint: null while within it, else how long to wait. */
  const overLimit = async (c: Context, name: 'register' | 'token' | 'authorize' | 'revoke'): Promise<number | null> => {
    if (!deps.limitsOn) return null;
    const r = await hitRate(db, `oauth${name}:ip:${clientIp(c)}`, L.rate[name === 'revoke' ? 'token' : name]);
    if (r.ok) return null;
    c.header('Retry-After', String(r.retryAfterSec));
    return r.retryAfterSec;
  };
  const limited = async (c: Context, name: 'register' | 'token' | 'revoke') => (await overLimit(c, name)) === null
    ? null
    : c.json({ error: 'slow_down', error_description: 'Too many requests. Wait and try again.' }, 429);

  // machines read these from anywhere: no cookies are involved
  const open = cors({ origin: '*', allowMethods: ['GET', 'POST', 'OPTIONS'], allowHeaders: ['Authorization', 'Content-Type', 'MCP-Protocol-Version'], exposeHeaders: ['WWW-Authenticate'], maxAge: 86400 });
  for (const p of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/*', '/.well-known/oauth-authorization-server', '/oauth/token', '/oauth/register', '/oauth/revoke']) app.use(p, open);

  // ---- metadata --------------------------------------------------------------------------------------------
  const prm = (resource: string) => ({
    resource,
    authorization_servers: [publicUrl],
    scopes_supported: [...SCOPES],
    bearer_methods_supported: ['header'],
    resource_name: 'Shawarma',
    resource_documentation: `${publicUrl}/developers`,
  });
  app.get('/.well-known/oauth-protected-resource', (c) => c.json(prm(res.site)));
  app.get('/.well-known/oauth-protected-resource/mcp', (c) => c.json(prm(res.mcp)));
  app.get('/.well-known/oauth-protected-resource/v1', (c) => c.json(prm(res.v1)));
  app.get('/.well-known/oauth-authorization-server', (c) => c.json({
    issuer: publicUrl,
    authorization_endpoint: `${publicUrl}/oauth/authorize`,
    token_endpoint: `${publicUrl}/oauth/token`,
    registration_endpoint: `${publicUrl}/oauth/register`,
    revocation_endpoint: `${publicUrl}/oauth/revoke`,
    scopes_supported: [...SCOPES],
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    revocation_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    service_documentation: `${publicUrl}/developers`,
  }));

  // ---- clients ---------------------------------------------------------------------------------------------
  const clientRow = async (q: Queryable, id: string) => (await q.query<Client>('select * from oauth_clients where client_id = $1', [id])).rows[0] ?? null;

  /** A client by its id; a metadata document is fetched (or taken from the cache) and checked. Null: unknown or invalid. */
  const loadClient = async (id: unknown): Promise<Client | null> => {
    if (typeof id !== 'string' || !id || id.length > 2000) return null;
    if (!id.startsWith('https://')) return clientRow(db, id);
    const cached = await clientRow(db, id);
    if (cached && cached.kind === 'metadata' && cached.expires_at && cached.expires_at > new Date()) return cached;
    // a document that cannot be fetched again (the app's own short outage) is still used for a while: refusing
    // it would answer invalid_client, and the app would drop a working connection
    const stale = cached?.kind === 'metadata' && cached.expires_at && cached.expires_at.getTime() > Date.now() - L.oauth.staleClientDays * 864e5 ? cached : null;
    let doc: ClientDocument;
    try { doc = await deps.fetchClientDocument(id); } catch { return stale; }
    const j = doc.json as Record<string, unknown> | null;
    if (!j || typeof j !== 'object' || j.client_id !== id) return null;
    const name = clean(j.client_name, 100);
    const uris = j.redirect_uris;
    if (!name || !Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every(validRedirect)) return null;
    if (j.token_endpoint_auth_method !== undefined && j.token_endpoint_auth_method !== 'none') return null;
    if (Array.isArray(j.grant_types) && !j.grant_types.includes('authorization_code')) return null;
    const ttl = Math.min(86400, Math.max(300, doc.maxAgeSec ?? 3600));
    const r = await db.query<Client>(
      `insert into oauth_clients (client_id, kind, client_name, client_uri, redirect_uris, auth_method, fetched_at, expires_at)
       values ($1, 'metadata', $2, $3, $4, 'none', now(), now() + make_interval(secs => $5))
       on conflict (client_id) do update set client_name = excluded.client_name, client_uri = excluded.client_uri,
         redirect_uris = excluded.redirect_uris, fetched_at = now(), expires_at = excluded.expires_at
       returning *`,
      [id, name, typeof j.client_uri === 'string' && validRedirect(j.client_uri) ? j.client_uri : null, uris, ttl],
    );
    return r.rows[0];
  };

  app.post('/oauth/register', async (c) => {
    const slow = await limited(c, 'register');
    if (slow) return slow;
    let b: Record<string, unknown>;
    try { b = await c.req.json(); } catch { return c.json({ error: 'invalid_client_metadata', error_description: 'Send the client metadata as JSON.' }, 400); }
    if (!b || typeof b !== 'object') return c.json({ error: 'invalid_client_metadata', error_description: 'Send the client metadata as JSON.' }, 400);
    const uris = b.redirect_uris;
    if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every(validRedirect)) {
      return c.json({ error: 'invalid_redirect_uri', error_description: 'Redirect URIs must be https, or http to localhost, 127.0.0.1 or [::1], without a fragment.' }, 400);
    }
    const method = b.token_endpoint_auth_method ?? 'client_secret_basic';   // RFC 7591's default
    if (method !== 'none' && method !== 'client_secret_post' && method !== 'client_secret_basic') {
      return c.json({ error: 'invalid_client_metadata', error_description: 'token_endpoint_auth_method must be none, client_secret_post or client_secret_basic.' }, 400);
    }
    const grants = b.grant_types ?? ['authorization_code'];
    if (!Array.isArray(grants) || !grants.every((g) => g === 'authorization_code' || g === 'refresh_token')) {
      return c.json({ error: 'invalid_client_metadata', error_description: 'grant_types may only be authorization_code and refresh_token.' }, 400);
    }
    const responses = b.response_types ?? ['code'];
    if (!Array.isArray(responses) || !responses.every((r) => r === 'code')) {
      return c.json({ error: 'invalid_client_metadata', error_description: 'response_types may only be code.' }, 400);
    }
    const name = clean(b.client_name, 100) || 'An app';
    const clientUri = typeof b.client_uri === 'string' && validRedirect(b.client_uri) ? b.client_uri : null;
    const id = `shc_${randomBytes(16).toString('base64url')}`;
    const secret = method === 'none' ? null : randomToken('shs_');
    const r = await db.query<{ created_at: Date }>(
      `insert into oauth_clients (client_id, kind, client_name, client_uri, redirect_uris, auth_method, secret_hash) values ($1, 'registered', $2, $3, $4, $5, $6) returning created_at`,
      [id, name, clientUri, uris, method, secret ? sha256(secret) : null],
    );
    return c.json({
      client_id: id, client_id_issued_at: Math.floor(r.rows[0].created_at.getTime() / 1000),
      ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
      client_name: name, ...(clientUri ? { client_uri: clientUri } : {}), redirect_uris: uris,
      token_endpoint_auth_method: method, grant_types: grants, response_types: responses,
    }, 201);
  });

  // ---- authorize and consent -------------------------------------------------------------------------------
  const page = (c: Context, status: 200 | 400 | 403 | 429, title: string, body: string, formTo?: string) => {
    c.header('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'${formTo ? ` ${formTo}` : ''}; frame-ancestors 'none'; base-uri 'none'`);
    c.header('X-Frame-Options', 'DENY');
    // not no-referrer: with it, browsers send `Origin: null` on the form's POST, and the answer is refused
    c.header('Referrer-Policy', 'same-origin');
    c.header('Cache-Control', 'no-store');
    c.header('X-Robots-Tag', 'noindex');
    return c.html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · Shawarma</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:30rem;margin:3rem auto;padding:0 1rem}button{font:inherit;padding:.5rem 1rem;margin-right:.5rem}.note{color:#8a5a00}</style></head>
<body><h1>${esc(title)}</h1>${body}</body></html>`, status);
  };
  const back = (redirectUri: string, params: Record<string, string | undefined>) => {
    const u = new URL(redirectUri);
    for (const [k, v] of Object.entries({ ...params, iss: publicUrl })) if (v !== undefined) u.searchParams.set(k, v);
    return u.href;
  };

  app.get('/oauth/authorize', async (c) => {
    // signed out, and it stores a request (and may fetch a client document): limited by address
    if (await overLimit(c, 'authorize') !== null) return page(c, 429, 'Too many requests', '<p>Too many requests came from your address. Wait a few minutes, then go back to the app and connect again.</p>');
    const q = c.req.query();
    if (q.state !== undefined && q.state.length > MAX_STATE) return page(c, 400, 'This link is not valid', '<p>The app sent a link that is too long. Nothing was shared.</p>');
    const client = await loadClient(q.client_id);
    if (!client) return page(c, 400, 'This app is not known', '<p>Shawarma does not know the app that sent you here. Go back to it and connect again.</p>');
    const redirect = q.redirect_uri ?? (client.redirect_uris.length === 1 && !client.redirect_uris[0].includes('*') ? client.redirect_uris[0] : undefined);
    if (!redirect || !client.redirect_uris.some((r) => redirectMatches(r, redirect))) {
      return page(c, 400, 'This link is not valid', '<p>The app asked to send you to an address it did not register. Nothing was shared.</p>');
    }
    const fail = (error: string, description: string) => c.redirect(back(redirect, { error, error_description: description, state: q.state }), 302);
    if (q.response_type !== 'code') return fail('unsupported_response_type', 'Only response_type=code is supported.');
    if (!q.code_challenge || !/^[A-Za-z0-9\-._~]{43,128}$/.test(q.code_challenge)) return fail('invalid_request', 'A PKCE code_challenge is required.');
    if (q.code_challenge_method !== 'S256') return fail('invalid_request', 'code_challenge_method must be S256.');
    const scopes = parseScopes(q.scope);
    if (!scopes) return fail('invalid_scope', `Scopes are some of: ${SCOPES.join(' ')}.`);
    const resource = q.resource === undefined ? res.mcp : canonical(q.resource);
    if (!resource || ![res.site, res.mcp, res.v1].includes(resource)) return fail('invalid_target', `The resource must be ${res.mcp}.`);
    const id = randomBytes(16).toString('base64url');
    await db.query(
      `insert into oauth_requests (id, client_id, params, expires_at) values ($1, $2, $3, now() + make_interval(secs => $4))`,
      [id, client.client_id, JSON.stringify({ redirect_uri: redirect, state: q.state ?? null, code_challenge: q.code_challenge, scopes, resource }), L.oauth.requestTtlSec],
    );
    // a little housekeeping: requests past their time and old codes go
    await db.query(`delete from oauth_requests where expires_at < now()`).catch(() => {});
    void db.query(`delete from oauth_codes where expires_at < now() - interval '1 day'`).catch(() => {});
    // the app's consent screen (studio/app/src/developer/ConsentPage.tsx), which signs in first when needed
    return c.redirect(`/consent?request=${id}`, 302);
  });

  /** The name people see: a known connector's own (knownConnector), else what the client calls itself. */
  const nameFor = (client: Client, redirectUri: string) => knownConnector(client, redirectUri) ?? client.client_name;

  interface Pending { id: string; client: Client; redirect_uri: string; state: string | null; code_challenge: string; scopes: Scope[]; resource: string }
  const pending = async (id: unknown): Promise<Pending | null> => {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{16,40}$/.test(id)) return null;
    const r = await db.query<{ client_id: string; params: Omit<Pending, 'id' | 'client'> }>('select client_id, params from oauth_requests where id = $1 and expires_at > now()', [id]);
    if (!r.rows[0]) return null;
    const client = await clientRow(db, r.rows[0].client_id);
    return client ? { id, client, ...r.rows[0].params } : null;
  };
  const describe = (p: Pending) => {
    const redirectHost = hostOf(p.redirect_uri);
    const from = p.client.kind === 'metadata' ? hostOf(p.client.client_id) : p.client.client_uri ? hostOf(p.client.client_uri) : null;
    return {
      client: { name: nameFor(p.client, p.redirect_uri), from, redirectHost, localOnly: isLoopback(p.redirect_uri), verified: knownConnector(p.client, p.redirect_uri) !== null },
      scopes: p.scopes.map((s) => ({ scope: s, says: SCOPE_WORDS[s] })),
    };
  };

  /** The person's answer: a code for the app (allow) or access_denied; returns where to send the browser. */
  const decide = async (p: Pending, userId: string, allow: boolean): Promise<string> => {
    await db.query('delete from oauth_requests where id = $1', [p.id]);
    if (!allow) return back(p.redirect_uri, { error: 'access_denied', error_description: 'The person did not allow it.', state: p.state ?? undefined });
    const code = randomBytes(32).toString('base64url');
    await db.query(
      `insert into oauth_codes (code_hash, user_id, client_id, redirect_uri, code_challenge, scopes, resource, expires_at)
       values ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(secs => $8))`,
      [sha256(code), userId, p.client.client_id, p.redirect_uri, p.code_challenge, p.scopes, p.resource, L.oauth.codeTtlSec],
    );
    return back(p.redirect_uri, { code, state: p.state ?? undefined });
  };

  // the app's own consent screen (behind the session and the /api Origin check)
  app.get('/api/oauth/requests/:id', async (c) => {
    const p = await pending(c.req.param('id'));
    if (!p) return c.json({ error: 'This link has expired. Go back to the app and connect Shawarma again.', code: 'expired' }, 404);
    return c.json(describe(p));
  });
  app.post('/api/oauth/requests/:id', async (c) => {
    const p = await pending(c.req.param('id'));
    if (!p) return c.json({ error: 'This link has expired. Go back to the app and connect Shawarma again.', code: 'expired' }, 404);
    let allow = false;
    try { allow = ((await c.req.json()) as { allow?: unknown }).allow === true; } catch { /* a refusal */ }
    return c.json({ redirect: await decide(p, c.get('user').id, allow) });
  });

  // ---- tokens ----------------------------------------------------------------------------------------------
  const tokenError = (c: Context, error: string, description: string, status: 400 | 401 = 400) => {
    c.header('Cache-Control', 'no-store');
    return c.json({ error, error_description: description }, status);
  };
  const formOf = async (c: Context): Promise<Record<string, string>> => {
    const type = (c.req.header('content-type') ?? '').split(';')[0].trim().toLowerCase();
    try {
      if (type === 'application/json') {
        const j = await c.req.json();
        return Object.fromEntries(Object.entries(j ?? {}).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
      }
      const b = await c.req.parseBody();
      return Object.fromEntries(Object.entries(b).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
    } catch { return {}; }
  };
  /** The client and whether it proved itself (public clients need no secret). */
  const authenticate = async (c: Context, f: Record<string, string>): Promise<{ client: Client | null; ok: boolean; basic: boolean }> => {
    let id = f.client_id;
    let secret = f.client_secret;
    const h = c.req.header('authorization');
    const basic = Boolean(h?.startsWith('Basic '));
    if (basic) {
      try {
        const [u, pw] = Buffer.from(h!.slice(6), 'base64').toString('utf8').split(':');
        id = decodeURIComponent(u ?? '');
        secret = decodeURIComponent(pw ?? '');
      } catch { return { client: null, ok: false, basic }; }
    }
    const client = await loadClient(id);
    if (!client) return { client: null, ok: false, basic };
    if (client.auth_method === 'none') return { client, ok: true, basic };
    if (!secret || !client.secret_hash) return { client, ok: false, basic };
    const a = sha256(secret);
    return { client, ok: a.length === client.secret_hash.length && timingSafeEqual(a, client.secret_hash), basic };
  };

  const revokeConnection = async (id: string | null) => {
    if (!id) return;
    await db.query('update oauth_connections set revoked_at = coalesce(revoked_at, now()) where id = $1', [id]);
    await db.query('delete from oauth_tokens where connection_id = $1', [id]);
  };

  /** A new access token, and a new refresh token unless `keptRefresh` (Google's, which stays) is given. */
  const issue = async (c: Context, connectionId: string, scopes: Scope[], resource: string, keptRefresh?: string) => {
    const access = randomToken('sha_');
    const refresh = keptRefresh ?? randomToken('shr_');
    if (keptRefresh) {
      await db.query(
        `insert into oauth_tokens (token_hash, connection_id, kind, scopes, resource, expires_at) values ($1, $2, 'access', $3, $4, now() + make_interval(secs => $5))`,
        [sha256(access), connectionId, scopes, resource, L.oauth.accessTtlSec],
      );
    } else {
      await db.query(
        `insert into oauth_tokens (token_hash, connection_id, kind, scopes, resource, expires_at) values
         ($1, $3, 'access', $4, $5, now() + make_interval(secs => $6)), ($2, $3, 'refresh', $4, $5, now() + make_interval(days => $7))`,
        [sha256(access), sha256(refresh), connectionId, scopes, resource, L.oauth.accessTtlSec, L.oauth.refreshTtlDays],
      );
    }
    c.header('Cache-Control', 'no-store');
    c.header('Pragma', 'no-cache');
    return c.json({ access_token: access, token_type: 'Bearer', expires_in: L.oauth.accessTtlSec, refresh_token: refresh, scope: scopes.join(' ') });
  };

  app.post('/oauth/token', async (c) => {
    const slow = await limited(c, 'token');
    if (slow) return slow;
    const f = await formOf(c);
    if (f.grant_type !== 'authorization_code' && f.grant_type !== 'refresh_token') return tokenError(c, 'unsupported_grant_type', 'grant_type must be authorization_code or refresh_token.');
    const auth = await authenticate(c, f);
    if (!auth.client || !auth.ok) {
      if (auth.basic) c.header('WWW-Authenticate', 'Basic realm="Shawarma"');
      return tokenError(c, 'invalid_client', 'The client is unknown or did not prove who it is.', 401);
    }
    const client = auth.client;
    const resource = f.resource === undefined ? undefined : canonical(f.resource);

    if (f.grant_type === 'authorization_code') {
      if (!f.code) return tokenError(c, 'invalid_request', 'code is required.');
      if (!f.code_verifier) return tokenError(c, 'invalid_request', 'code_verifier is required (PKCE).');
      const hash = sha256(f.code);
      const code = (await db.query<{ user_id: string; client_id: string; redirect_uri: string; code_challenge: string; scopes: Scope[]; resource: string; expires_at: Date; used_at: Date | null; connection_id: string | null }>(
        'select * from oauth_codes where code_hash = $1', [hash],
      )).rows[0];
      // every check before the code is used up: a request from another client, or without the verifier, changes nothing
      const verifierOk = Boolean(code) && /^[A-Za-z0-9\-._~]{43,128}$/.test(f.code_verifier) && sha256(f.code_verifier).toString('base64url') === code!.code_challenge;
      const replay = async () => {
        // a code used twice by the client it was issued to (with its verifier): whatever it gave out is revoked (RFC 6749 4.1.2)
        if (code && code.client_id === client.client_id && verifierOk) await revokeConnection(code.connection_id);
        return tokenError(c, 'invalid_grant', 'The code is not valid (used, expired or unknown).');
      };
      if (!code) return tokenError(c, 'invalid_grant', 'The code is not valid (used, expired or unknown).');
      if (code.used_at) return replay();
      if (code.expires_at <= new Date()) return tokenError(c, 'invalid_grant', 'The code has expired.');
      if (code.client_id !== client.client_id) return tokenError(c, 'invalid_grant', 'The code was issued to another client.');
      if (f.redirect_uri !== undefined && f.redirect_uri !== code.redirect_uri) return tokenError(c, 'invalid_grant', 'redirect_uri does not match the authorization request.');
      if (!verifierOk) return tokenError(c, 'invalid_grant', 'The code_verifier does not match the code_challenge.');
      if (f.resource !== undefined && resource !== code.resource) return tokenError(c, 'invalid_target', 'The resource does not match the authorization request.');
      // one connection per person and app; allowing it again updates what it may do and replaces its earlier tokens.
      // Under a lock per person, so the count of connections and the new one agree.
      const out = await tx(db, async (q) => {
        await q.query('select pg_advisory_xact_lock(hashtext($1))', [`oauthconn:${code.user_id}`]);
        const used = await q.query('update oauth_codes set used_at = now() where code_hash = $1 and used_at is null', [hash]);
        if (!used.rowCount) return 'replay' as const;
        const existing = (await q.query<{ id: string }>(
          'select id from oauth_connections where user_id = $1 and client_id = $2 and revoked_at is null order by created_at desc limit 1', [code.user_id, client.client_id],
        )).rows[0];
        if (existing) {
          await q.query('update oauth_connections set scopes = $2, resource = $3, client_name = $4, redirect_host = $5 where id = $1',
            [existing.id, code.scopes, code.resource, nameFor(client, code.redirect_uri), hostOf(code.redirect_uri)]);
          await q.query('delete from oauth_tokens where connection_id = $1', [existing.id]);
        } else {
          const n = (await q.query<{ n: number }>('select count(*)::int as n from oauth_connections where user_id = $1 and revoked_at is null', [code.user_id])).rows[0].n;
          if (n >= L.oauth.connectionsPerUser) return 'full' as const;
        }
        const connId = existing?.id ?? (await q.query<{ id: string }>('insert into oauth_connections (user_id, client_id, client_name, redirect_host, scopes, resource) values ($1, $2, $3, $4, $5, $6) returning id',
          [code.user_id, client.client_id, nameFor(client, code.redirect_uri), hostOf(code.redirect_uri), code.scopes, code.resource])).rows[0].id;
        await q.query('update oauth_codes set connection_id = $2 where code_hash = $1', [hash, connId]);
        return connId;
      });
      if (out === 'replay') return replay();
      if (out === 'full') return tokenError(c, 'access_denied', `This account already has ${L.oauth.connectionsPerUser} connected apps. Disconnect one in Shawarma (avatar menu, Development) first.`);
      return issue(c, out, code.scopes, code.resource);
    }

    // refresh_token: swapped for a new pair; a used one presented again means it was copied. Google's clients
    // (persistent linking) keep theirs: the same one comes back and lives 30 more days.
    if (!f.refresh_token) return tokenError(c, 'invalid_request', 'refresh_token is required.');
    const hash = sha256(f.refresh_token);
    const row = (await db.query<{ connection_id: string; scopes: Scope[]; resource: string; expires_at: Date; used_at: Date | null; client_id: string; revoked_at: Date | null }>(
      `select t.connection_id, t.scopes, t.resource, t.expires_at, t.used_at, k.client_id, k.revoked_at
       from oauth_tokens t join oauth_connections k on k.id = t.connection_id where t.token_hash = $1 and t.kind = 'refresh'`, [hash],
    )).rows[0];
    if (!row || row.revoked_at || row.client_id !== client.client_id) return tokenError(c, 'invalid_grant', 'The refresh token is not valid.');
    const persistent = googleClient(client);
    const reused = async () => {
      await revokeConnection(row.connection_id);
      return tokenError(c, 'invalid_grant', 'The refresh token was already used: the connection is revoked. Connect Shawarma again.');
    };
    if (!persistent && row.used_at) return reused();
    // every check that can refuse the request comes before the token is used up
    if (row.expires_at <= new Date()) return tokenError(c, 'invalid_grant', 'The refresh token has expired. Connect Shawarma again.');
    let scopes = row.scopes;
    if (f.scope !== undefined) {
      const asked = parseScopes(f.scope);
      if (!asked || !asked.every((s) => row.scopes.includes(s))) return tokenError(c, 'invalid_scope', 'A refresh can only keep or narrow the scopes.');
      scopes = asked;
    }
    if (f.resource !== undefined && resource !== row.resource) return tokenError(c, 'invalid_target', 'The resource does not match the original authorization.');
    if (!persistent) {
      const swapped = await db.query('update oauth_tokens set used_at = now() where token_hash = $1 and used_at is null', [hash]);
      if (!swapped.rowCount) return reused();
    }
    // the used refresh token stays (to notice a reuse) until the connection's other old tokens are cleaned up
    await db.query(`delete from oauth_tokens where connection_id = $1 and expires_at < now() - interval '1 day'`, [row.connection_id]);
    if (persistent) {
      const kept = await db.query(`update oauth_tokens set expires_at = now() + make_interval(days => $2) where token_hash = $1 and kind = 'refresh' and expires_at > now()`, [hash, L.oauth.refreshTtlDays]);
      if (!kept.rowCount) return tokenError(c, 'invalid_grant', 'The refresh token is not valid.');
      return issue(c, row.connection_id, scopes, row.resource, f.refresh_token);
    }
    return issue(c, row.connection_id, scopes, row.resource);
  });

  app.post('/oauth/revoke', async (c) => {
    // like the token endpoint, it can start a client document fetch: limited by address
    const slow = await limited(c, 'revoke');
    if (slow) return slow;
    const f = await formOf(c);
    const auth = await authenticate(c, f);
    if (auth.client && !auth.ok) return tokenError(c, 'invalid_client', 'The client did not prove who it is.', 401);
    if (f.token) {
      const row = (await db.query<{ connection_id: string; kind: string; client_id: string; redirect_uris: string[] }>(
        `select t.connection_id, t.kind, k.client_id, coalesce(o.redirect_uris, '{}') as redirect_uris from oauth_tokens t
         join oauth_connections k on k.id = t.connection_id left join oauth_clients o on o.client_id = k.client_id where t.token_hash = $1`, [sha256(f.token)],
      )).rows[0];
      if (row && (!auth.client || auth.client.client_id === row.client_id)) {
        // a refresh token ends the connection; so does any token of Google's (unlinking in Gemini sends either)
        if (row.kind === 'refresh' || googleClient(row)) await revokeConnection(row.connection_id);
        else await db.query('delete from oauth_tokens where token_hash = $1', [sha256(f.token)]);
      }
    }
    return c.body(null, 200);
  });
}

/** The caller an OAuth access token stands for, when it is valid for one of `allowed` resources; else null. */
export async function callerForAccessToken(db: Queryable, token: string, allowed: string[]): Promise<Caller | null> {
  if (!/^sha_[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const r = await db.query<{ scopes: Scope[]; resource: string; cid: string; client_name: string; user_id: string; email: string; uname: string | null; avatar_url: string | null }>(
    `select t.scopes, t.resource, k.id as cid, k.client_name, u.id as user_id, u.email, u.name as uname, u.avatar_url
     from oauth_tokens t join oauth_connections k on k.id = t.connection_id join users u on u.id = k.user_id
     where t.token_hash = $1 and t.kind = 'access' and t.expires_at > now() and k.revoked_at is null and u.deleted_at is null and u.suspended_at is null`,
    [sha256(token)],
  );
  const t = r.rows[0];
  if (!t || !allowed.includes(t.resource)) return null;
  await db.query(`update oauth_connections set last_used_at = now() where id = $1 and (last_used_at is null or last_used_at < now() - interval '1 minute')`, [t.cid]);
  return { user: { id: t.user_id, email: t.email, name: t.uname, avatarUrl: t.avatar_url }, credential: { kind: 'oauth', id: t.cid, name: t.client_name, scopes: t.scopes } };
}

export interface ConnectionView { id: string; clientName: string; clientId: string; redirectHost: string; scopes: Scope[]; createdAt: string; lastUsedAt: string | null; usage: Usage }

export async function listConnections(db: Queryable, userId: string): Promise<ConnectionView[]> {
  const r = await db.query<{ id: string; client_name: string; client_id: string; redirect_host: string; scopes: Scope[]; created_at: Date; last_used_at: Date | null }>(
    'select id, client_name, client_id, redirect_host, scopes, created_at, last_used_at from oauth_connections where user_id = $1 and revoked_at is null order by created_at desc',
    [userId],
  );
  const usage = await usageOf(db, r.rows.map((x) => x.id));
  return r.rows.map((x) => ({
    id: x.id, clientName: x.client_name, clientId: x.client_id, redirectHost: x.redirect_host, scopes: x.scopes,
    createdAt: x.created_at.toISOString(), lastUsedAt: x.last_used_at?.toISOString() ?? null, usage: usage.get(x.id)!,
  }));
}

export async function revokeConnectionOf(db: Queryable, userId: string, id: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return false;
  const r = await db.query('update oauth_connections set revoked_at = now() where id = $1 and user_id = $2 and revoked_at is null', [id, userId]);
  if (!r.rowCount) return false;
  await db.query('delete from oauth_tokens where connection_id = $1', [id]);
  return true;
}
