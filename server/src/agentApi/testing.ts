// Test helpers for the agent API: a hosted app with its job worker running, a signed-in person on a plan
// with a request helper for the session routes and one for /v1 with a key, and a fake render worker.
import { serve } from '@hono/node-server';
import type { AddressInfo } from 'node:net';
import { hostedTestDeps, ORIGIN, signIn } from '../auth/testing';
import { setSubscription } from '../billing/testing';
import type { HostedDeps } from '../http/hosted';
import { createApp, type AppDeps } from '../http/routes';
import { startWorker } from '../jobs/queue';
import type { Kit } from '../testkit';
import type { AgentApiOptions, RenderRequest, RenderStatus } from './options';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { tempPath } from '../testing/tmp';

export interface FakeRender {
  requests: RenderRequest[];
  /** What getRender answers for each job (default: done, with a link). */
  status: Map<string, RenderStatus>;
  requestRender(a: RenderRequest): Promise<{ jobId: string }>;
  getRender(jobId: string, ownerId: string): Promise<RenderStatus>;
  file(jobId: string, ownerId: string): Promise<{ path: string; name: string; format: 'mp3' | 'wav' } | null>;
}

/** A render worker stand-in: every request is a job; `next` decides what its status is. */
export function fakeRenderer(next: RenderStatus['status'] = 'done'): FakeRender {
  const owners = new Map<string, string>();
  const r: FakeRender = {
    requests: [],
    status: new Map(),
    async requestRender(a) {
      r.requests.push(a);
      const jobId = `render-${r.requests.length}`;
      owners.set(jobId, a.ownerId);
      r.status.set(jobId, next === 'done' ? { status: 'done', url: `https://files.example/${jobId}.${a.format}` } : next === 'failed' ? { status: 'failed', error: 'the render failed' } : { status: next });
      return { jobId };
    },
    async getRender(jobId, ownerId) {
      if (owners.get(jobId) !== ownerId) throw new Error('render job not found');
      return r.status.get(jobId)!;
    },
    /** A done render's file: a few bytes standing in for the audio. */
    async file(jobId, ownerId) {
      if (owners.get(jobId) !== ownerId || r.status.get(jobId)?.status !== 'done') return null;
      const format = r.requests[Number(jobId.split('-')[1]) - 1].format;
      const file = tempPath(`fake-${jobId}-${process.pid}.${format}`);   // removed when the test file ends (testing/tmp.ts)
      await fs.writeFile(file, `fake ${format} audio of ${jobId}`);
      return { path: file, name: `song.${format}`, format };
    },
  };
  return r;
}

export type AgentApp = ReturnType<typeof createApp>;

/** A hosted app (rate limits off unless `hosted.rateRules` says otherwise) and its API job worker. */
export function agentTestApp(kit: Kit, oidcUrl: string, o: { hosted?: Partial<HostedDeps>; app?: Partial<AppDeps>; agent?: Partial<AgentApiOptions> } = {}) {
  const app = createApp(hostedTestDeps(kit, oidcUrl, { rateRules: null, ...o.hosted }, { ...o.app, agentApi: { render: fakeRenderer(), ...o.agent } }));
  const stop = startWorker(kit.db, app.agentApi!.jobHandlers, { pollMs: 20 });
  return { app, stop };
}

/** Serves `app` on a free loopback port (for the MCP client), with PUBLIC_URL set to that address. */
export async function listen(make: (publicUrl: string) => AgentApp): Promise<{ url: string; app: AgentApp; close(): Promise<void> }> {
  let app: AgentApp | null = null;
  const server = serve({ fetch: (req) => app!.fetch(req), port: 0, hostname: '127.0.0.1' });
  await new Promise<void>((r) => server.once('listening', () => r()));
  const url = `http://localhost:${(server.address() as AddressInfo).port}`;
  app = make(url);
  return { url, app, close: () => new Promise<void>((r) => { server.close(() => r()); (server as { closeAllConnections?: () => void }).closeAllConnections?.(); }) };
}

export type Plan = 'free' | 'trial' | 'pro';

export async function setPlan(kit: Kit, uid: string, plan: Plan) {
  if (plan === 'free') {
    await kit.db.query('delete from subscriptions where user_id = $1', [uid]);
    return;
  }
  const now = new Date();
  const end = new Date(now.getTime() + (plan === 'trial' ? 7 : 30) * 864e5);
  await setSubscription(kit.db, uid, { plan: 'pro', status: plan === 'trial' ? 'trialing' : 'active', start: new Date(now.getTime() - 60_000), end, ...(plan === 'trial' ? { trialEnd: end } : {}) });
}

type Requester = { request(input: string, init?: RequestInit): Response | Promise<Response> };

/** Signs `email` in on `plan`: request helpers for the session routes and for /v1 with a key. */
export async function agentPerson(app: Requester, kit: Kit, email: string, plan: Plan = 'pro', base = '') {
  const { cookie } = await signIn(app, { email });
  const uid = (await kit.db.query('select id from users where email = $1', [email])).rows[0].id as string;
  await setPlan(kit, uid, plan);
  const origin = base ? { origin: base } : ORIGIN;
  const session = (path: string, init: { method?: string; json?: unknown } = {}) => app.request(path, {
    method: init.method ?? (init.json === undefined ? 'GET' : 'POST'),
    headers: { cookie, ...origin, 'content-type': 'application/json' },
    ...(init.json === undefined ? {} : { body: JSON.stringify(init.json) }),
  });
  const newKey = async (name = 'Test key', scopes?: string[]) => {
    const r = await session('/api/developer/keys', { json: { name, ...(scopes ? { scopes } : {}) } });
    if (r.status !== 201) throw new Error(`key not made: ${r.status} ${await r.text()}`);
    return ((await r.json()) as { secret: string }).secret;
  };
  const v1 = (key: string, path: string, init: { method?: string; json?: unknown; headers?: Record<string, string> } = {}) => app.request(path, {
    method: init.method ?? (init.json === undefined ? 'GET' : 'POST'),
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', ...init.headers },
    ...(init.json === undefined ? {} : { body: JSON.stringify(init.json) }),
  });
  return { uid, cookie, session, newKey, v1 };
}
