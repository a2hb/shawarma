// Who is "in Saudi Arabia" must be something a visitor cannot say about himself: the riyal price can be the cheaper
// one. The server takes the visitor's address from the same place as the rate limits (auth/limits.ts clientAddress):
// with TRUST_PROXY=1, the first X-Forwarded-For hop.
//
//   visitor  ->  Caddy (the only container with published ports)  ->  server (TRUST_PROXY=1, no published port)
//
// Caddy's reverse_proxy, with no `trusted_proxies` set, does not pass a client's X-Forwarded-For on: it writes
// the header itself, with the address of the connection it accepted. So the first hop is always Caddy's word.
// The tests below send requests through a stand-in that does exactly that, and one test reads deploy/Caddyfile
// and the compose file, so a change there that would let a client's header through fails here.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { clientAddress } from '../auth/limits';
import { visitorCountry } from './localPrice';

const SA_ADDR = '2.88.0.1';          // in the bundled list (billing/country.test.ts)
const ELSEWHERE = '8.8.8.8';         // not in it
const CADDY = '172.18.0.5';          // Caddy's address on the compose network: what the server's socket sees

const app = new Hono();
app.get('/who', (c) => c.json({ country: visitorCountry(c), address: clientAddress(c) }));

/**
 * What Caddy's reverse_proxy does to a request from `peer` before the server sees it (no trusted_proxies): any
 * X-Forwarded-For the client sent is dropped and replaced with the peer's address; every other header passes.
 */
async function throughCaddy(peer: string, clientHeaders: Record<string, string> = {}) {
  const headers = new Headers(clientHeaders);
  headers.set('x-forwarded-for', peer);
  const r = await app.request('/who', { headers }, { incoming: { socket: { remoteAddress: CADDY } } });
  return (await r.json()) as { country: string | null; address: string };
}

const BEFORE = { trust: process.env.TRUST_PROXY, header: process.env.SHAWARMA_COUNTRY_HEADER };
beforeAll(() => { process.env.TRUST_PROXY = '1'; delete process.env.SHAWARMA_COUNTRY_HEADER; });
afterAll(() => {
  if (BEFORE.trust === undefined) delete process.env.TRUST_PROXY; else process.env.TRUST_PROXY = BEFORE.trust;
  if (BEFORE.header !== undefined) process.env.SHAWARMA_COUNTRY_HEADER = BEFORE.header;
});

describe('through a public proxy and Caddy', () => {
  test('a visitor on a Saudi network is in Saudi Arabia; a visitor elsewhere is not', async () => {
    expect(await throughCaddy(SA_ADDR)).toEqual({ country: 'SA', address: SA_ADDR });
    expect(await throughCaddy(ELSEWHERE)).toEqual({ country: null, address: ELSEWHERE });
    expect(await throughCaddy('2a02:cb80:1:2::9')).toMatchObject({ country: 'SA' });
  });
  test('a forged X-Forwarded-For does not change the answer: the visitor elsewhere stays elsewhere', async () => {
    for (const forged of [SA_ADDR, `${SA_ADDR}, ${ELSEWHERE}`, `${SA_ADDR},${SA_ADDR},${SA_ADDR}`, `2a02:cb80::1`, `"${SA_ADDR}"`]) {
      expect(await throughCaddy(ELSEWHERE, { 'x-forwarded-for': forged }), forged).toEqual({ country: null, address: ELSEWHERE });
      expect(await throughCaddy(ELSEWHERE, { 'X-Forwarded-For': forged }), forged).toEqual({ country: null, address: ELSEWHERE });
    }
  });
  test('and the reverse: a forged foreign address does not take a Saudi visitor out', async () => {
    expect(await throughCaddy(SA_ADDR, { 'x-forwarded-for': ELSEWHERE })).toEqual({ country: 'SA', address: SA_ADDR });
  });
  test('headers Caddy passes through untouched say nothing: country headers, other address headers, the language', async () => {
    const lies = { 'cf-ipcountry': 'SA', 'x-country': 'SA', 'x-vercel-ip-country': 'SA', 'cloudfront-viewer-country': 'SA', 'x-real-ip': SA_ADDR, 'cf-connecting-ip': SA_ADDR,
      'true-client-ip': SA_ADDR, 'x-client-ip': SA_ADDR, forwarded: `for=${SA_ADDR}`, 'x-shawarma-client': SA_ADDR, 'accept-language': 'ar-SA,ar;q=0.9' };
    expect(await throughCaddy(ELSEWHERE, lies)).toEqual({ country: null, address: ELSEWHERE });
  });
});

describe('the deploy files keep that chain', () => {
  const deploy = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'deploy');
  const code = (file: string) => readFileSync(path.join(deploy, file), 'utf8').split('\n').map((l) => l.replace(/(^|\s)#.*$/, '')).join('\n');
  test("Caddy trusts no proxy in front of it and does not touch X-Forwarded-For itself (so it overwrites the client's)", () => {
    const caddy = code('Caddyfile');
    // trusted_proxies would make Caddy keep the X-Forwarded-For of those peers: the first hop would then be
    // whatever the visitor typed (Cloudflare, for one, adds to a client's header, it does not replace it)
    expect(caddy).not.toMatch(/trusted_proxies/);
    expect(caddy).not.toMatch(/client_ip_headers/);
    expect(caddy).not.toMatch(/header_up\s+[+-]?X-Forwarded-For/i);
    expect(caddy).not.toMatch(/request_header\s+[+-]?X-Forwarded-For/i);
    expect(caddy).toMatch(/reverse_proxy/);
  });
  test('only Caddy publishes ports; the server trusts its proxy and is reachable through it alone', () => {
    const compose = code('docker-compose.yml');
    expect(compose).toMatch(/TRUST_PROXY: "1"/);
    // every `ports:` block belongs to the caddy service
    const services = compose.split(/\n(?=  [a-z][a-z0-9_-]*:\s*\n)/);
    const publishing = services.filter((s) => /\n\s+ports:/.test(s)).map((s) => /^\s*([a-z][a-z0-9_-]*):/.exec(s)?.[1]);
    expect(publishing).toEqual(['caddy']);
  });
});
