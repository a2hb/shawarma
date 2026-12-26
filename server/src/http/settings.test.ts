import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, expect, test, vi } from 'vitest';
import { fakeClient } from '../ai/fake';
import { KeyRejectedError } from '../ai/anthropic';
import { MemoryKeyStore } from '../ai/keystore';
import { useKit } from '../testkit';
import { SettingsFile } from '../settings';
import { createApp, NO_KEY_MESSAGE } from './routes';
import { tempDir } from '../testing/tmp';

const GOOD = 'sk-ant-api03-good-test-key-0000-abcd';
const BAD = 'sk-ant-api03-revoked-test-key-000-dead';
const kit = useKit();
let root: string;
let keys: MemoryKeyStore;
let verifyKey: ReturnType<typeof vi.fn<(k: string) => Promise<void>>>;
let settings: SettingsFile;
let clientFor: ReturnType<typeof vi.fn<(k: string) => any>>;

const mk = (opts: { fakeAi?: boolean; cap?: number } = {}) => createApp({
  ...kit().deps(opts.cap ?? 5),
  client: clientFor,
  keys,
  verifyKey,
  fakeAi: opts.fakeAi,
  settings,
});
const json = (body: object, method = 'PUT') => ({ method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });

beforeEach(async () => {
  root = await tempDir('s-');
  keys = new MemoryKeyStore();
  settings = new SettingsFile(path.join(root, 'settings.json'));
  verifyKey = vi.fn(async (k: string) => { if (k === BAD) throw new KeyRejectedError('invalid x-api-key'); });
  clientFor = vi.fn(() => fakeClient([{ text: 'hi' }]));
});

test('GET /api/settings without a key', async () => {
  const s = await (await mk().request('/api/settings')).json();
  expect(s).toEqual({ hasKey: false, keyHint: null, dailyCapUsd: 5, spentTodayUsd: 0, fakeAi: false, mode: 'local' });
});

test('saving a key verifies it, stores it, and never returns it', async () => {
  const app = mk();
  const res = await app.request('/api/settings/key', json({ key: `  ${GOOD}\n` }));
  const text = await res.text();
  expect(res.status).toBe(200);
  expect(text).not.toContain(GOOD);
  expect(text).not.toContain(GOOD.slice(0, -4));
  expect(JSON.parse(text)).toMatchObject({ hasKey: true, keyHint: '…abcd' });
  expect(verifyKey).toHaveBeenCalledWith(GOOD);
  expect(await keys.get()).toBe(GOOD);
  const got = await (await app.request('/api/settings')).text();
  expect(got).not.toContain(GOOD);
  expect(JSON.parse(got)).toMatchObject({ hasKey: true, keyHint: '…abcd' });
});

test('malformed keys are 400 before any API call', async () => {
  const app = mk();
  for (const key of ['', 'hello', 'sk-proj-abcdefghijklmnopqrstuvwxyz', 'sk-ant-short', `sk-ant-${'a'.repeat(400)}`, 'sk-ant-has spaces in the key 123456']) {
    const res = await app.request('/api/settings/key', json({ key }));
    expect(res.status).toBe(400);
  }
  expect((await app.request('/api/settings/key', json({ nope: 1 }))).status).toBe(400);
  expect(verifyKey).not.toHaveBeenCalled();
  expect(await keys.get()).toBeNull();
});

test('a key the API rejects is 400 with the API message and is not stored', async () => {
  const res = await mk().request('/api/settings/key', json({ key: BAD }));
  expect(res.status).toBe(400);
  const body = await res.json();
  expect(body.error).toContain('invalid x-api-key');
  expect(JSON.stringify(body)).not.toContain(BAD);
  expect(await keys.get()).toBeNull();
});

test('an unreachable API is 502 and the key is not stored', async () => {
  verifyKey.mockRejectedValueOnce(new Error('could not reach the Anthropic API to check the key: ECONNREFUSED'));
  const res = await mk().request('/api/settings/key', json({ key: GOOD }));
  expect(res.status).toBe(502);
  expect(await keys.get()).toBeNull();
});

test('fake AI mode skips verification', async () => {
  const res = await mk({ fakeAi: true }).request('/api/settings/key', json({ key: BAD }));
  expect(res.status).toBe(200);
  expect(verifyKey).not.toHaveBeenCalled();
  expect((await (await mk({ fakeAi: true }).request('/api/settings')).json()).fakeAi).toBe(true);
});

test('DELETE removes the key', async () => {
  await keys.set(GOOD);
  const res = await mk().request('/api/settings/key', { method: 'DELETE' });
  expect(await res.json()).toMatchObject({ hasKey: false, keyHint: null });
  expect(await keys.get()).toBeNull();
});

test('the daily cap can be changed, is persisted and applies to chat', async () => {
  const app = mk();
  const res = await app.request('/api/settings', json({ dailyCapUsd: 0 }));
  expect(await res.json()).toMatchObject({ dailyCapUsd: 0 });
  expect(await settings.read()).toEqual({ dailyCapUsd: 0 });
  expect((await app.request('/api/settings', json({ dailyCapUsd: -1 }))).status).toBe(400);
  expect((await app.request('/api/settings', json({ dailyCapUsd: '3' }))).status).toBe(400);
  expect((await app.request('/api/settings', json({ dailyCapUsd: 3, key: GOOD }))).status).toBe(400);
  await keys.set(GOOD);
  const p = await (await app.request('/api/projects', json({ name: 'demo', code: 's("bd")' }, 'POST'))).json();
  const events = await (await app.request(`/api/projects/${p.id}/chat`, json({ code: 's("bd")', message: 'hi' }, 'POST'))).text();
  expect(events).toContain('daily AI cap reached');
});

test('settings routes sit behind the local-only guard', async () => {
  const app = mk();
  expect((await app.request('/api/settings', { headers: { origin: 'https://evil.example' } })).status).toBe(403);
  expect((await app.request('http://evil.example/api/settings')).status).toBe(403);
  expect((await app.request('/api/settings/key', { method: 'PUT', body: JSON.stringify({ key: GOOD }), headers: { 'content-type': 'text/plain' } })).status).toBe(415);
  expect((await app.request('/api/settings/key', { method: 'DELETE', headers: { origin: 'https://evil.example' } })).status).toBe(403);
});

test('chat without a key is 400 and nothing is logged; the stored key builds the client per request', async () => {
  const app = mk();
  const p = await (await app.request('/api/projects', json({ name: 'demo', code: 's("bd")' }, 'POST'))).json();
  const chat = () => app.request(`/api/projects/${p.id}/chat`, json({ code: 's("bd")', message: 'hi' }, 'POST'));
  const res = await chat();
  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({ error: NO_KEY_MESSAGE, code: 'no_key' });
  expect((await (await app.request(`/api/projects/${p.id}`)).json()).chat).toEqual([]);
  expect(clientFor).not.toHaveBeenCalled();

  await keys.set(GOOD);
  const first = await chat();
  expect(first.status).toBe(200);
  await first.text();
  await keys.set('sk-ant-api03-second-test-key-0000-wxyz');
  await (await chat()).text();
  expect(clientFor.mock.calls.map((c) => c[0])).toEqual([GOOD, 'sk-ant-api03-second-test-key-0000-wxyz']);
});

test('fake AI mode chats without a key', async () => {
  const app = mk({ fakeAi: true });
  const p = await (await app.request('/api/projects', json({ name: 'demo', code: 's("bd")' }, 'POST'))).json();
  const res = await app.request(`/api/projects/${p.id}/chat`, json({ code: 's("bd")', message: 'hi' }, 'POST'));
  expect(res.status).toBe(200);
  expect(await res.text()).toContain('"done"');
});
