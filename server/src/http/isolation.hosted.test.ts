// Hosted isolation: two people signed in through Google (the fake provider) with real
// sessions. Every project, version, chat, sample, export and billing route refuses the other person's
// ids with 404 (never 403, so ids do not leak), and billing only ever acts on the caller's own account.
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { FakePolarApi } from '../billing/polar';
import { setSubscription } from '../billing/testing';
import { useKit } from '../testkit';
import { createApp } from './routes';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });

let app: ReturnType<typeof createApp>;
let polar: FakePolarApi;
beforeEach(() => {
  polar = new FakePolarApi();
  app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, polar }));
});

const wav = () => {
  const b = Buffer.alloc(48);
  b.write('RIFF', 0); b.writeUInt32LE(40, 4); b.write('WAVE', 8);
  return b;
};
const as = (cookie: string, init: RequestInit & { json?: object } = {}): RequestInit => {
  const { json, ...rest } = init;
  const method = (rest.method ?? 'GET').toUpperCase();
  return {
    ...rest,
    headers: { cookie, ...(method === 'GET' ? {} : ORIGIN), ...(json ? { 'content-type': 'application/json' } : {}), ...(rest.headers as object) },
    ...(json ? { body: JSON.stringify(json) } : {}),
  };
};

test("each person's projects, files and billing are invisible to the other (404 on every route)", async () => {
  const A = (await signIn(app, { email: 'alice@example.com' })).cookie;
  const B = (await signIn(app, { email: 'bob@example.com' })).cookie;
  expect(A).not.toBe(B);
  const aliceId = (await kit().db.query(`select id from users where email = 'alice@example.com'`)).rows[0].id;

  // Alice: a project with a version, chat, a sample, an export, and a Pro subscription in Polar
  // Pro from the start (Free has no AI)
  const now = new Date();
  await setSubscription(kit().db, aliceId, { plan: 'pro', status: 'active', start: now, end: new Date(now.getTime() + 30 * 864e5) });
  expect((await app.request('/api/projects', as(A, { method: 'POST', json: { name: 'Secret song', code: 's("bd")' } }))).status).toBe(200);
  const { versions } = await (await app.request('/api/projects/secret-song', as(A))).json();
  await (await app.request('/api/projects/secret-song/chat', as(A, { method: 'POST', json: { code: 's("bd")', message: 'hi' } }))).text();
  expect((await app.request('/api/projects/secret-song/samples/kick/a.wav', as(A, { method: 'PUT', body: wav(), duplex: 'half' } as RequestInit))).status).toBe(200);
  const exportsDir = await kit().store.exportsDir(aliceId, 'secret-song');
  await fs.mkdir(exportsDir, { recursive: true });
  await fs.writeFile(path.join(exportsDir, 'secret-song.mp3'), 'mp3');
  const sampleList = await (await app.request('/api/projects/secret-song/samples', as(A))).json();
  const mapPath = new URL(sampleList.mapUrl).pathname;
  polar.setState(aliceId, { customerId: 'cus_alice', subscriptions: [] });

  // Bob sees none of it
  expect(await (await app.request('/api/projects', as(B))).json()).toEqual([]);
  const v = versions[0].id;
  const routes: [string, string, (RequestInit & { json?: object })?][] = [
    ['GET', '/api/projects/secret-song'],
    ['PATCH', '/api/projects/secret-song', { json: { name: 'mine now' } }],
    ['PUT', '/api/projects/secret-song', { json: { code: 'x' } }],
    ['DELETE', '/api/projects/secret-song'],
    ['POST', '/api/projects/secret-song/accept', { json: { code: 'x' } }],
    ['POST', '/api/projects/secret-song/decisions', { json: { proposalId: 'p', status: 'rejected' } }],
    ['GET', `/api/projects/secret-song/versions/${v}`],
    ['POST', '/api/projects/secret-song/chat', { json: { code: 'x', message: 'hi' } }],
    ['POST', '/api/projects/secret-song/duplicate', { json: {} }],
    ['POST', '/api/projects/secret-song/reveal', { json: {} }],
    ['GET', '/api/projects/secret-song/export-files'],
    ['GET', '/api/projects/secret-song/export-files/secret-song.mp3'],
    ['DELETE', '/api/projects/secret-song/export-files/secret-song'],
    ['POST', '/api/projects/secret-song/exports/start', { json: { name: 'x' } }],
    ['GET', '/api/projects/secret-song/samples'],
    ['PUT', '/api/projects/secret-song/samples/kick/b.wav', { body: wav(), duplex: 'half' } as RequestInit],
    ['DELETE', '/api/projects/secret-song/samples/kick/a.wav'],
    ['DELETE', '/api/projects/secret-song/samples/kick'],
  ];
  for (const [method, url, init] of routes) {
    const r = await app.request(url, as(B, { method, ...(init as object) }));
    expect(r.status, `${method} ${url}`).toBe(404);
  }
  // the song runtime's sample files: Alice's signed link works without a session; Bob's link for the same path does not
  expect((await app.request('/api/projects', as(B, { method: 'POST', json: { name: 'Other' } }))).status).toBe(200);
  const bobSamples = await (await app.request('/api/projects/other/samples', as(B))).json();
  const bobToken = new URL(bobSamples.mapUrl).pathname.split('/')[2];
  const aliceToken = mapPath.split('/')[2];
  for (const p of [mapPath, mapPath.replace('strudel.json', 'kick/a.wav')]) {
    expect((await app.request(p, { headers: { origin: 'null' } })).status, p).toBe(200);
    expect((await app.request(p.replace(aliceToken, bobToken), { headers: { origin: 'null' } })).status, p).toBe(404);
  }
  // inspect with Alice's project id does not reveal her sample names to Bob
  const kinds = async (cookie: string) => ((await (await app.request('/api/inspect', as(cookie, { method: 'POST', json: { code: 's("kick")', projectId: 'secret-song' } }))).json()) as { issues: { kind: string }[] }).issues.map((i) => i.kind);
  expect(await kinds(A)).not.toContain('unknown_sound');
  expect(await kinds(B)).toContain('unknown_sound');

  // billing acts on the caller only: Bob is on Free with no billing account, Alice on Pro with one
  expect((await (await app.request('/api/billing/status', as(B))).json()).plan).toBe('free');
  expect((await (await app.request('/api/billing/status', as(A))).json()).plan).toBe('pro');
  expect((await app.request('/api/billing/portal', as(B, { method: 'POST', json: {} }))).status).toBe(404);
  expect((await app.request('/api/billing/portal', as(A, { method: 'POST', json: {} }))).status).toBe(200);
  expect(polar.portalSessions.map((s) => s.externalCustomerId)).toEqual([aliceId]);
  const checkout = await app.request('/api/billing/checkout', as(B, { method: 'POST', json: { interval: 'month' } }));
  expect(checkout.status).toBe(200);
  expect(polar.checkouts.at(-1)).toMatchObject({ customerEmail: 'bob@example.com' });
  expect(polar.checkouts.at(-1)!.externalCustomerId).not.toBe(aliceId);
  expect((await (await app.request('/api/me', as(B))).json()).user.email).toBe('bob@example.com');

  // Alice's data is untouched
  const alice = await (await app.request('/api/projects/secret-song', as(A))).json();
  expect(alice.code).toBe('s("bd")');
  expect(alice.chat.map((e: { role: string }) => e.role)).toEqual(['user', 'assistant']);
  expect((await (await app.request('/api/projects/secret-song/export-files', as(A))).json())).toHaveLength(1);
  expect((await (await app.request('/api/projects', as(A))).json()).map((p: { name: string }) => p.name)).toEqual(['Secret song']);
});

test("signing out one person's session leaves the other's working", async () => {
  const A = (await signIn(app, { email: 'alice@example.com' })).cookie;
  const B = (await signIn(app, { email: 'bob@example.com' })).cookie;
  expect((await app.request('/auth/sign-out', as(A, { method: 'POST', json: {} }))).status).toBe(200);
  expect((await app.request('/api/me', as(A))).status).toBe(401);
  expect((await app.request('/api/me', as(B))).status).toBe(200);
});
