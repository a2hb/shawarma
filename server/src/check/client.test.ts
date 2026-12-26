import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { CheckBusyError, CheckSupersededError, CheckUnavailableError, inspect, precheck, queryEvents } from './client';

// The client against a stand-in service: who a check is for travels as headers, and the service's
// busy/superseded answers become their own errors (never a report about the song).

let server: http.Server;
let url = '';
const seen: { route: string; user?: string; supersede?: string }[] = [];
let reply: { status: number; body: unknown } = { status: 200, body: {} };
const saved = process.env.CHECK_SERVICE_URL;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    seen.push({ route: req.url ?? '', user: req.headers['x-check-user'] as string | undefined, supersede: req.headers['x-check-supersede'] as string | undefined });
    req.resume();
    req.on('end', () => { res.writeHead(reply.status, { 'content-type': 'application/json' }); res.end(JSON.stringify(reply.body)); });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.CHECK_SERVICE_URL = url;
});
afterAll(() => { server.close(); process.env.CHECK_SERVICE_URL = saved; });

test('user and supersede key are sent as headers', async () => {
  seen.length = 0;
  reply = { status: 200, body: { ok: true, issues: [] } };
  await inspect('s("bd")', { user: 'u1', supersede: 'typing' });
  await inspect('s("bd")');
  reply = { status: 200, body: { events: [], clipped: false } };
  await queryEvents('s("bd")', 0, 1, undefined, { user: 'u2' });
  reply = { status: 200, body: { ok: true, windows: 1 } };
  await precheck('s("bd")', { user: 'u3' });
  expect(seen).toEqual([
    { route: '/inspect', user: 'u1', supersede: 'typing' },
    { route: '/inspect', user: undefined, supersede: undefined },
    { route: '/events', user: 'u2', supersede: undefined },
    { route: '/precheck', user: 'u3', supersede: undefined },
  ]);
});

test('busy, superseded and other failures are their own errors', async () => {
  reply = { status: 409, body: { error: 'replaced by a newer check', code: 'superseded' } };
  await expect(inspect('x', { user: 'u' })).rejects.toBeInstanceOf(CheckSupersededError);
  reply = { status: 503, body: { error: 'too many checks waiting', code: 'busy' } };
  await expect(precheck('x', { user: 'u' })).rejects.toBeInstanceOf(CheckBusyError);
  reply = { status: 500, body: { error: 'boom' } };
  await expect(inspect('x')).rejects.toBeInstanceOf(CheckUnavailableError);
  process.env.CHECK_SERVICE_URL = 'http://127.0.0.1:1';
  await expect(precheck('x')).rejects.toBeInstanceOf(CheckUnavailableError);
  process.env.CHECK_SERVICE_URL = url;
});
