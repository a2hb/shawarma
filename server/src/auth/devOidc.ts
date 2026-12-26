// A local fake Google for end-to-end runs and tests on this machine (never talks to Google).
//
//   pnpm --filter @shawarma/server dev:oidc
//
// A minimal OpenID Connect provider: discovery, JWKS, an authorize page with a "Sign in as" form (email, name,
// whether the email is verified; Cancel returns access_denied), and a token endpoint that checks the client, the
// redirect URI and PKCE, then issues an RS256-signed ID token with the nonce. The server talks to it with the same
// openid-client code it uses for Google (GOOGLE_ISSUER=<this URL>).
//
// Settings (all optional): DEV_OIDC_PORT (8791), DEV_OIDC_CLIENT_ID / DEV_OIDC_CLIENT_SECRET (default
// DEV_OIDC_CLIENT below; the server's GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET must match),
// DEV_OIDC_EMAIL / DEV_OIDC_NAME (what the form is pre-filled with).
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

/** Only for local runs; not real credentials. */
export const DEV_OIDC_CLIENT = { id: 'shawarma-dev-client', secret: 'shawarma-dev-client-secret' };

export interface DevOidcOptions {
  /** 0 picks a free port. */
  port?: number;
  clientId?: string;
  clientSecret?: string;
  /** Pre-filled in the form. */
  email?: string;
  name?: string;
  log?: (line: string) => void;
}

export interface DevOidc {
  /** The issuer (http://127.0.0.1:<port>). */
  url: string;
  close(): Promise<void>;
}

interface Pending { clientId: string; redirectUri: string; state: string | null; nonce: string | null; challenge: string | null; scope: string; at: number }
interface Code extends Pending { sub: string; email: string; name: string; verified: boolean }

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
/** A stable, Google-looking numeric subject per email. */
export const devSub = (email: string) => BigInt('0x' + createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 15)).toString();
const TTL_MS = 10 * 60 * 1000;

export async function startDevOidc(opts: DevOidcOptions = {}): Promise<DevOidc> {
  const clientId = opts.clientId ?? DEV_OIDC_CLIENT.id;
  const clientSecret = opts.clientSecret ?? DEV_OIDC_CLIENT.secret;
  const log = opts.log ?? ((l: string) => console.log(l));
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'dev-1', alg: 'RS256', use: 'sig' };
  const pending = new Map<string, Pending>();
  const codes = new Map<string, Code>();
  let issuer = '';

  const app = new Hono();
  const page = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>
body{font:15px/1.5 system-ui,sans-serif;background:#f1f3f4;color:#202124;display:grid;place-items:center;min-height:100vh;margin:0}
main{background:#fff;border:1px solid #dadce0;border-radius:8px;padding:28px 32px;width:min(400px,90vw)}
h1{font-size:22px;font-weight:400;margin:0 0 4px}.dim{color:#5f6368;font-size:13px}.note{background:#fef7e0;border-radius:6px;padding:8px 10px;font-size:13px;margin:14px 0}
label{display:block;margin:12px 0 0;font-size:13px;color:#3c4043}input[type=email],input[type=text]{display:block;width:100%;box-sizing:border-box;font:15px system-ui;padding:8px 10px;border:1px solid #dadce0;border-radius:4px;margin-top:4px}
.check{display:flex;gap:8px;align-items:center}.row{display:flex;gap:8px;margin-top:18px;justify-content:flex-end}
button{font:500 14px system-ui;border:0;border-radius:4px;padding:9px 16px;cursor:pointer;background:#1a73e8;color:#fff}button.alt{background:transparent;color:#1a73e8}
</style></head><body><main>${body}</main></body></html>`;

  app.get('/.well-known/openid-configuration', (c) => c.json({
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    jwks_uri: `${issuer}/jwks`,
    response_types_supported: ['code'],
    subject_types_supported: ['public'],
    id_token_signing_alg_values_supported: ['RS256'],
    scopes_supported: ['openid', 'email', 'profile'],
    token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
    code_challenge_methods_supported: ['S256'],
    claims_supported: ['sub', 'email', 'email_verified', 'name', 'picture'],
  }));
  app.get('/jwks', (c) => c.json({ keys: [jwk] }));

  app.get('/authorize', (c) => {
    const q = c.req.query();
    if (q.client_id !== clientId) return c.html(page('Unknown client', `<h1>Unknown client</h1><p class="dim">client_id does not match this fake provider's (${esc(clientId)}).</p>`), 400);
    let redirect: URL;
    try { redirect = new URL(q.redirect_uri ?? ''); } catch { return c.html(page('Bad request', '<h1>Missing redirect_uri</h1>'), 400); }
    if (q.response_type !== 'code') return c.html(page('Bad request', '<h1>Only response_type=code is supported</h1>'), 400);
    if (q.code_challenge && q.code_challenge_method !== 'S256') return c.html(page('Bad request', '<h1>Only S256 PKCE is supported</h1>'), 400);
    const id = randomUUID();
    pending.set(id, { clientId, redirectUri: redirect.href, state: q.state ?? null, nonce: q.nonce ?? null, challenge: q.code_challenge ?? null, scope: q.scope ?? '', at: Date.now() });
    return c.html(page('Sign in (test)', `<h1>Sign in</h1><p class="dim">to continue to Shawarma (${esc(redirect.host)})</p>
<p class="note">This is the local fake Google. Nothing is sent to Google.</p>
<form method="post" action="/authorize/${id}">
<label>Email<input type="email" name="email" required value="${esc(opts.email ?? 'tester@example.com')}"></label>
<label>Name<input type="text" name="name" value="${esc(opts.name ?? 'Test Person')}"></label>
<label class="check"><input type="checkbox" name="email_verified" value="1" checked>Email is verified</label>
<div class="row"><button type="submit" name="action" value="cancel" class="alt" formnovalidate>Cancel</button><button type="submit" name="action" value="allow">Sign in as this person</button></div>
</form>`));
  });

  app.post('/authorize/:id', async (c) => {
    const p = pending.get(c.req.param('id'));
    pending.delete(c.req.param('id'));
    if (!p || Date.now() - p.at > TTL_MS) return c.html(page('Expired', '<h1>This sign-in expired</h1><p class="dim">Start again from Shawarma.</p>'), 400);
    const f = await c.req.parseBody();
    const back = new URL(p.redirectUri);
    if (p.state !== null) back.searchParams.set('state', p.state);
    if (f.action === 'cancel') {
      back.searchParams.set('error', 'access_denied');
      return c.redirect(back.href, 302);
    }
    const email = String(f.email ?? '').trim();
    if (!email) return c.html(page('Bad request', '<h1>Enter an email</h1>'), 400);
    const code = randomBytes(24).toString('base64url');
    codes.set(code, { ...p, at: Date.now(), email, name: String(f.name ?? '').trim(), verified: f.email_verified === '1', sub: typeof f.sub === 'string' && f.sub ? f.sub : devSub(email) });
    log(`fake Google: signed in as ${email}`);
    back.searchParams.set('code', code);
    return c.redirect(back.href, 302);
  });

  app.post('/token', async (c) => {
    const f = await c.req.parseBody();
    // client authentication: client_secret_basic or client_secret_post
    let id = typeof f.client_id === 'string' ? f.client_id : '';
    let secret = typeof f.client_secret === 'string' ? f.client_secret : '';
    const basic = /^Basic (.+)$/i.exec(c.req.header('authorization') ?? '');
    if (basic) {
      const [u, s] = Buffer.from(basic[1], 'base64').toString().split(':');
      id = decodeURIComponent(u ?? '');
      secret = decodeURIComponent(s ?? '');
    }
    if (id !== clientId || secret !== clientSecret) return c.json({ error: 'invalid_client' }, 401);
    if (f.grant_type !== 'authorization_code') return c.json({ error: 'unsupported_grant_type' }, 400);
    const code = codes.get(String(f.code ?? ''));
    codes.delete(String(f.code ?? ''));
    if (!code || Date.now() - code.at > TTL_MS) return c.json({ error: 'invalid_grant', error_description: 'unknown or expired code' }, 400);
    if (f.redirect_uri !== code.redirectUri) return c.json({ error: 'invalid_grant', error_description: 'redirect_uri mismatch' }, 400);
    if (code.challenge) {
      const verifier = String(f.code_verifier ?? '');
      if (createHash('sha256').update(verifier).digest('base64url') !== code.challenge) return c.json({ error: 'invalid_grant', error_description: 'PKCE verification failed' }, 400);
    }
    const idToken = await new SignJWT({
      email: code.email, email_verified: code.verified, ...(code.name ? { name: code.name } : {}),
      ...(code.nonce ? { nonce: code.nonce } : {}),
    })
      .setProtectedHeader({ alg: 'RS256', kid: jwk.kid, typ: 'JWT' })
      .setIssuer(issuer).setSubject(code.sub).setAudience(clientId).setIssuedAt().setExpirationTime('1h')
      .sign(privateKey);
    return c.json({ access_token: randomBytes(24).toString('base64url'), token_type: 'Bearer', expires_in: 3600, id_token: idToken, scope: code.scope });
  });

  const server = await new Promise<ReturnType<typeof serve>>((resolve) => {
    const s = serve({ fetch: app.fetch, port: opts.port ?? 8791, hostname: '127.0.0.1' }, () => resolve(s));
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : opts.port ?? 8791;
  issuer = `http://127.0.0.1:${port}`;
  return {
    url: issuer,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const dp = await startDevOidc({
    port: Number(env.DEV_OIDC_PORT || 8791),
    clientId: env.DEV_OIDC_CLIENT_ID || DEV_OIDC_CLIENT.id,
    clientSecret: env.DEV_OIDC_CLIENT_SECRET || DEV_OIDC_CLIENT.secret,
    email: env.DEV_OIDC_EMAIL || undefined,
    name: env.DEV_OIDC_NAME || undefined,
  });
  console.log(`Fake Google sign-in is running on ${dp.url} (nothing here reaches Google).
Run the server with GOOGLE_ISSUER=${dp.url} and GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET set to this provider's client (DEV_OIDC_CLIENT in devOidc.ts unless DEV_OIDC_CLIENT_ID / DEV_OIDC_CLIENT_SECRET are set).`);
  const stop = () => { void dp.close().finally(() => process.exit(0)); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
