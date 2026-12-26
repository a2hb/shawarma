// Sample routes as hosted mode wires them: per-person signed tokens and uploads that are streamed, one at a time per
// person, with the storage checked before the body is read.
import fs from 'node:fs/promises';
import path from 'node:path';
import { Hono } from 'hono';
import { beforeEach, expect, test } from 'vitest';
import type { AppEnv } from '../auth/context';
import { deleteUserSessions, sampleTokens } from '../auth/sessions';
import { headerUser, useKit } from '../testkit';
import { registerSampleRoutes } from './samples';

const kit = useKit();
const SECRET = 'test-secret';
let app: Hono<AppEnv>;
let quotaCalls: { bytes: number }[];
let quotaLeft: number;
beforeEach(async () => {
  quotaCalls = [];
  quotaLeft = 10_000_000;
  app = new Hono<AppEnv>();
  app.use('/api/*', headerUser(kit().db, 'owner@localhost'));
  registerSampleRoutes(app, kit().store, {
    serverPort: 8787, publicHost: 'shawarma.test', origin: 'https://shawarma.test',
    tokens: sampleTokens(SECRET, undefined, undefined, { db: kit().db }),
    quota: async (_o, _id, bytes) => { quotaCalls.push({ bytes }); return bytes > quotaLeft ? 'Your storage is full.' : null; },
  });
  for (const name of ['one', 'two']) await kit().store.create(kit().owner.id, name);
});

function wav(frames = 8): Uint8Array<ArrayBuffer> {
  const b = Buffer.alloc(44 + frames * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + frames * 2, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(44100, 24); b.writeUInt32LE(88200, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(frames * 2, 40);
  return Uint8Array.from(b);
}
const put = (project: string, file: string, body: BodyInit, headers: Record<string, string> = {}) =>
  app.request(`/api/projects/${project}/samples/kick/${file}`, { method: 'PUT', body, headers, duplex: 'half' } as RequestInit);
const mapPath = async (project: string) => new URL(((await (await app.request(`/api/projects/${project}/samples`)).json()) as { mapUrl: string }).mapUrl).pathname;
const h = { host: 'shawarma.test', origin: 'null' };
/** A body that sends `first` and then waits until `end()` is called. */
function slowBody(first: Uint8Array) {
  let end!: () => void;
  const ended = new Promise<void>((r) => { end = r; });
  const body = new ReadableStream<Uint8Array>({
    start(ctl) { ctl.enqueue(first); void ended.then(() => ctl.close()); },
  });
  return { body, end };
}

test('the app\'s token opens its own project\'s samples only', async () => {
  expect((await put('one', 'a.wav', wav())).status).toBe(200);
  expect((await put('two', 'b.wav', wav())).status).toBe(200);
  const one = await mapPath('one');
  expect((await app.request(one, { headers: h })).status).toBe(200);
  expect((await app.request(one.replace('strudel.json', 'kick/a.wav'), { headers: h })).status).toBe(200);
  // the same token on the other project of the same person: refused
  expect((await app.request(one.replace('/one/', '/two/'), { headers: h })).status).toBe(404);
  expect((await app.request(one.replace('/one/', '/two/').replace('strudel.json', 'kick/b.wav'), { headers: h })).status).toBe(404);
});

test('"Sign out everywhere" ends the sample links handed out before it', async () => {
  expect((await put('one', 'a.wav', wav())).status).toBe(200);
  const before = await mapPath('one');
  expect((await app.request(before, { headers: h })).status).toBe(200);
  await deleteUserSessions(kit().db, kit().owner.id);
  expect((await app.request(before, { headers: h })).status).toBe(404);
  expect((await app.request(await mapPath('one'), { headers: h })).status).toBe(200);   // a fresh one works
});

test('a token without a project works only when it is short-lived (a render\'s)', async () => {
  expect((await put('one', 'a.wav', wav())).status).toBe(200);
  const long = sampleTokens(SECRET).issue(kit().owner.id);                  // 12 h, every project
  const short = sampleTokens(SECRET, 30 * 60_000).issue(kit().owner.id);    // a render's 30 minutes
  expect((await app.request(`/samples/${long}/one/strudel.json`, { headers: h })).status).toBe(404);
  expect((await app.request(`/samples/${short}/one/strudel.json`, { headers: h })).status).toBe(200);
});

test('an upload over the storage left is refused from its declared size, before the body is read', async () => {
  quotaLeft = 100;
  const { body } = slowBody(wav());   // never ends: the answer must not wait for it
  const r = await put('one', 'a.wav', body, { 'content-length': '5000' });
  expect(r.status).toBe(413);
  expect(quotaCalls).toEqual([{ bytes: 5000 }]);
});

test('one upload per person at a time, across projects; the body is streamed to disk', async () => {
  const { body, end } = slowBody(wav(100));
  const first = put('one', 'a.wav', body);
  // the bytes so far are in a temp file, not held in memory
  const dir = await kit().store.samplesDir(kit().owner.id, 'one');
  // (waited for as long as the machine needs, bytes and all: 50 tries of 20 ms could run out on a slow CI runner)
  const tempSize = async () => {
    const temp = (await fs.readdir(dir).catch(() => [] as string[])).find((n) => n.startsWith('.upload-'));
    return temp ? (await fs.stat(path.join(dir, temp)).catch(() => null))?.size ?? null : null;
  };
  await expect.poll(tempSize).toBe(wav(100).length);
  // a second upload of the same person, to another project, waits for nothing: 429
  const second = await put('two', 'b.wav', wav());
  expect(second.status).toBe(429);
  end();
  expect((await first).status).toBe(200);
  expect((await fs.readdir(dir)).filter((n) => n.startsWith('.upload-'))).toEqual([]);
  // and then the next one goes through, with its real size checked
  expect((await put('two', 'b.wav', wav())).status).toBe(200);
  expect(quotaCalls.at(-1)).toEqual({ bytes: wav().length });
});
