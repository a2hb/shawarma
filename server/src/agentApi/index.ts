// Shawarma for agents (docs/API.md): API keys, the web API (/v1), the MCP server (/mcp) and the OAuth
// sign-in for connectors, wired into the hosted app. The Development page (signed in, from the avatar menu)
// uses the session routes here:
//   GET    /api/developer                   keys, connections, the addresses, the plan's limits
//   GET    /api/developer/keys              the keys (never the key itself), with their use
//   POST   /api/developer/keys {name, scopes?}  a new key: { key, secret } (the secret is shown this once)
//   DELETE /api/developer/keys/:id          revoke
//   GET    /api/developer/connections       apps signed in with OAuth (Claude.ai, ChatGPT…), with their use
//   DELETE /api/developer/connections/:id   disconnect (its tokens stop at once)
// Keys and OAuth tokens are never read by these (or any /api) routes: they need the session.
import { stat } from 'node:fs/promises';
import type { Context, Hono } from 'hono';
import type { AppEnv } from '../auth/context';
import { checkAllowance } from '../billing/allowance';
import type { Db } from '../db';
import { planOf } from '../http/hosted';
import { PLANS } from '../billing/plans';
import type { JobHandlers } from '../jobs/queue';
import type { ProjectStore } from '../projects/store';
import { createKey, KeyError, listKeys, revokeKey, SCOPE_WORDS, SCOPES } from './credentials';
import { registerMcp, registerV1 } from './doors';
import { fetchClientDocument } from './oauth/clientDocument';
import { listConnections, registerOAuth, revokeConnectionOf } from './oauth/server';
import { openApi } from './openapi';
import { SKILL_PATH, skillFile } from './skill';
import { hostAllowed } from '../http/guard';
import { limitsWith, type AgentApiOptions } from './options';
import { createService, type ChatBridge } from './service';
import { getRender, requestRender } from '../render';

export interface AgentApiDeps {
  db: Db;
  store: ProjectStore;
  publicUrl: string;
  sessionSecret: string;
  bridge: ChatBridge;
  /** Rate limits on (off when the hosted tests switch them off). */
  limitsOn: boolean;
  options?: Partial<AgentApiOptions>;
}

export interface AgentApi {
  /** For the API's own job worker (index.ts runs several, apart from the main queue). */
  jobHandlers: JobHandlers;
  /** Shutting down: running compositions stop and go back to the queue. */
  drain(): void;
}

export function registerAgentApi(app: Hono<AppEnv>, deps: AgentApiDeps): AgentApi {
  const limits = limitsWith(deps.options?.limits);
  const { db, publicUrl } = deps;
  const service = createService({
    db, store: deps.store, publicUrl, limits, bridge: deps.bridge, limitsOn: deps.limitsOn,
    render: deps.options?.render ?? { requestRender, getRender, file: (jobId, owner) => renderFile(db, deps.store, jobId, owner) },
  });
  registerOAuth(app, {
    db, publicUrl, sessionSecret: deps.sessionSecret, limits, limitsOn: deps.limitsOn,
    fetchClientDocument: deps.options?.fetchClientDocument ?? fetchClientDocument,
  });

  // ---- the Development page (session only) ----
  const uid = (c: Context<AppEnv>) => c.get('user').id;
  const keyFailed = (c: Context, e: unknown) => {
    if (e instanceof KeyError) return c.json({ error: e.message }, e.status);
    throw e;
  };
  app.get('/api/developer', async (c) => {
    const owner = uid(c);
    const [keys, connections, plan, allowance, canExport, freeMp3] = await Promise.all([
      listKeys(db, owner), listConnections(db, owner), planOf(db, owner, deps.bridge.now()), checkAllowance(db, owner, deps.bridge.now()), service.canExport(owner), service.freeMp3(owner),
    ]);
    const daily = limits.daily[plan];
    return c.json({
      keys, connections, plan, mcpUrl: `${publicUrl}/mcp`, apiUrl: `${publicUrl}/v1`,
      scopes: SCOPES.map((s) => ({ scope: s, says: SCOPE_WORDS[s] })),
      limits: { songsPerDay: daily.songs, writesPerDay: daily.writes, maxProjects: PLANS[plan].maxProjects, checksPerDay: daily.checks, maxKeys: limits.keysPerUser, canCompose: allowance.ok, canExport, freeMp3, freeReplies: allowance.freeReplies },
    });
  });
  app.get('/api/developer/keys', async (c) => c.json({ keys: await listKeys(db, uid(c)) }));
  app.post('/api/developer/keys', async (c) => {
    let b: { name?: unknown; scopes?: unknown } = {};
    try { b = await c.req.json(); } catch { /* checked below */ }
    try {
      return c.json(await createKey(db, uid(c), b?.name, b?.scopes, limits.keysPerUser), 201);
    } catch (e) { return keyFailed(c, e); }
  });
  app.delete('/api/developer/keys/:id', async (c) => (await revokeKey(db, uid(c), c.req.param('id'))
    ? c.json({ revoked: true })
    : c.json({ error: 'No key with that id.' }, 404)));
  app.get('/api/developer/connections', async (c) => c.json({ connections: await listConnections(db, uid(c)) }));
  app.delete('/api/developer/connections/:id', async (c) => (await revokeConnectionOf(db, uid(c), c.req.param('id'))
    ? c.json({ revoked: true })
    : c.json({ error: 'No connection with that id.' }, 404)));

  const rate = deps.limitsOn ? limits.rate.credential : null;
  const userRate = deps.limitsOn ? limits.rate.user : null;
  registerV1(app as unknown as Hono<any>, { db, publicUrl, service, rate, userRate });
  registerMcp(app as unknown as Hono<any>, { db, publicUrl, service, rate, userRate, openRates: deps.limitsOn ? limits.open : null });
  // the web API's description, for anyone (openapi.ts)
  const described = openApi(publicUrl);
  app.on(['GET', 'HEAD'], '/openapi.json', (c) => {
    if (!hostAllowed(c.req.header('host') ?? new URL(c.req.url).host, new URL(publicUrl).host)) return c.json({ error: 'forbidden host' }, 403);
    c.header('Access-Control-Allow-Origin', '*');
    c.header('Cache-Control', 'public, max-age=3600');
    return c.json(described);
  });
  // the skill file a coding agent saves, for anyone (skill.ts)
  const skill = skillFile(publicUrl);
  app.on(['GET', 'HEAD'], SKILL_PATH, (c) => {
    if (!hostAllowed(c.req.header('host') ?? new URL(c.req.url).host, new URL(publicUrl).host)) return c.json({ error: 'forbidden host' }, 403);
    c.header('Content-Type', 'text/markdown; charset=utf-8');
    c.header('Cache-Control', 'public, max-age=3600');
    c.header('X-Content-Type-Options', 'nosniff');
    return c.req.method === 'HEAD' ? c.body(null) : c.body(skill);
  });
  return { jobHandlers: service.jobHandlers, drain: service.drain };
}

/**
 * Daily cleanup (the purge_auth job): consent requests and codes past their time, tokens expired a day ago,
 * finished API jobs after 30 days, and registered apps nobody connected within 30 days.
 */
export async function purgeAgentApi(db: Db): Promise<void> {
  await db.query(`delete from oauth_requests where expires_at < now()`);
  await db.query(`delete from oauth_codes where expires_at < now() - interval '1 day'`);
  await db.query(`delete from oauth_tokens where expires_at < now() - interval '1 day'`);
  await db.query(`delete from api_jobs where status in ('done', 'failed') and created_at < now() - interval '30 days'`);
  await db.query(`delete from oauth_clients c where c.kind = 'registered' and c.created_at < now() - interval '30 days'
    and not exists (select 1 from oauth_connections k where k.client_id = c.client_id and k.revoked_at is null)`);
  await db.query(`delete from oauth_clients where kind = 'metadata' and expires_at < now() - interval '30 days'
    and not exists (select 1 from oauth_connections k where k.client_id = oauth_clients.client_id and k.revoked_at is null)`);
}

/** A finished render's file in the owner's project exports (render/index.ts writes it there), or null. */
export async function renderFile(db: Db, store: ProjectStore, jobId: string, owner: string): Promise<{ path: string; name: string; format: 'mp3' | 'wav' } | null> {
  const r = (await db.query<{ file: string | null; format: 'mp3' | 'wav'; slug: string }>(
    `select r.file, r.format, p.slug from renders r join projects p on p.id = r.project_id
     where r.id = $1 and r.owner_id = $2 and r.status = 'done' and p.trashed_at is null`, [jobId, owner],
  )).rows[0];
  if (!r?.file) return null;
  const file = await store.exportPath(owner, r.slug, r.file).catch(() => null);
  if (!file || !(await stat(file).catch(() => null))?.isFile()) return null;
  return { path: file, name: r.file, format: r.format };
}
