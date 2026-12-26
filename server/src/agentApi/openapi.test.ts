// /openapi.json: public, true to the routes the server really has, and in our words.
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, startTestOidc } from '../auth/testing';
import { createApp } from '../http/routes';
import { useKit } from '../testkit';
import { SCOPES } from './credentials';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });

test('anyone can read it, from any origin; its paths are the server\'s /v1 routes, no more and no fewer', async () => {
  const app = createApp(hostedTestDeps(kit(), oidc.url));
  const r = await app.request('/openapi.json', { headers: { origin: 'https://tool.example' } });
  expect(r.status).toBe(200);
  expect(r.headers.get('content-type')).toMatch(/^application\/json/);
  expect(r.headers.get('access-control-allow-origin')).toBe('*');
  const d = await r.json() as any;
  expect(d.openapi).toBe('3.1.0');
  const said = Object.entries(d.paths).flatMap(([p, ops]) => Object.keys(ops as object).map((m) => `${m.toUpperCase()} ${p}`)).sort();
  const real = [...new Set(app.routes.filter((x) => x.path.startsWith('/v1/') && !x.path.includes('*') && x.method !== 'ALL').map((x) => `${x.method} ${x.path.replace(/:(\w+)/g, '{$1}')}`))].sort();
  expect(said).toEqual(real);
  // every $ref points at something, every operation has its own id, the scopes are the real ones
  const text = JSON.stringify(d);
  for (const m of text.matchAll(/#\/components\/schemas\/(\w+)/g)) expect(d.components.schemas[m[1]], m[1]).toBeTruthy();
  const ids = Object.values(d.paths).flatMap((ops) => Object.values(ops as object).map((o: any) => o.operationId));
  expect(new Set(ids).size).toBe(ids.length);
  expect(Object.keys(d.components.securitySchemes.signIn.flows.authorizationCode.scopes).sort()).toEqual([...SCOPES].sort());
  expect(text).not.toMatch(/strudel|tidal|open[- ]source|agpl|licen[cs]e|royalty/i);
  expect((await app.request('http://evil.example/openapi.json')).status).toBe(403);
  // /v1 itself stays shut
  expect((await app.request('/v1/openapi.json')).status).toBe(401);
});
