// Two owners on one server: each one's projects (and their files) do not exist for the other: 404,
// never 403, so ids do not leak. Every project route is tried with the other owner's id.
import fs from 'node:fs/promises';
import path from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import { fakeClient } from '../ai/fake';
import { MemoryKeyStore } from '../ai/keystore';
import { headerUser, useKit } from '../testkit';
import { createApp } from './routes';

const kit = useKit();
let app: ReturnType<typeof createApp>;
const A = 'alice@example.com';
const B = 'bob@example.com';
beforeEach(() => {
  app = createApp({
    ...kit().deps(), auth: headerUser(kit().db, A),
    client: () => fakeClient([{ text: 'hi' }]), keys: new MemoryKeyStore('sk-ant-api03-test-not-a-real-key-wxyz'), verifyKey: async () => {},
    appPorts: [5173], serverPort: 8787, uploads: { dir: path.join(kit().root, '.uploads'), statfs: async () => ({ bavail: 1e12, bsize: 1 }) },
  });
});

const as = (user: string, init: RequestInit & { json?: object } = {}): RequestInit => {
  const { json, ...rest } = init;
  return {
    ...rest,
    headers: { 'x-test-user': user, ...(json ? { 'content-type': 'application/json' } : {}), ...(rest.headers as object) },
    ...(json ? { body: JSON.stringify(json) } : {}),
  };
};
const wav = () => {
  const b = Buffer.alloc(48);
  b.write('RIFF', 0); b.writeUInt32LE(40, 4); b.write('WAVE', 8);
  return b;
};

test("each owner's projects are invisible to the other (404 on every route)", async () => {
  // Alice: a project with a version, chat, a sample and an export
  expect((await app.request('/api/projects', as(A, { method: 'POST', json: { name: 'Secret song', code: 's("bd")' } }))).status).toBe(200);
  const { versions } = await (await app.request('/api/projects/secret-song', as(A))).json();
  await (await app.request('/api/projects/secret-song/chat', as(A, { method: 'POST', json: { code: 's("bd")', message: 'hi' } }))).text();
  expect((await app.request('/api/projects/secret-song/samples/kick/a.wav', as(A, { method: 'PUT', body: wav(), duplex: 'half' } as RequestInit))).status).toBe(200);
  const aliceId = (await kit().db.query(`select id from users where email = $1`, [A])).rows[0].id;
  const exportsDir = await kit().store.exportsDir(aliceId, 'secret-song');
  await fs.mkdir(exportsDir, { recursive: true });
  await fs.writeFile(path.join(exportsDir, 'secret-song.mp3'), 'mp3');
  const sampleList = await (await app.request('/api/projects/secret-song/samples', as(A))).json();
  const mapPath = new URL(sampleList.mapUrl).pathname;

  // Bob sees none of it
  expect(await (await app.request('/api/projects', as(B))).json()).toEqual([]);
  const v = versions[0].id;
  const routes: [string, string, RequestInit?][] = [
    ['GET', '/api/projects/secret-song'],
    ['PATCH', '/api/projects/secret-song', { json: { name: 'mine now' } } as RequestInit],
    ['PUT', '/api/projects/secret-song', { json: { code: 'x' } } as RequestInit],
    ['DELETE', '/api/projects/secret-song'],
    ['POST', '/api/projects/secret-song/accept', { json: { code: 'x' } } as RequestInit],
    ['POST', '/api/projects/secret-song/decisions', { json: { proposalId: 'p', status: 'rejected' } } as RequestInit],
    ['GET', `/api/projects/secret-song/versions/${v}`],
    ['POST', '/api/projects/secret-song/chat', { json: { code: 'x', message: 'hi' } } as RequestInit],
    ['POST', '/api/projects/secret-song/duplicate', { json: {} } as RequestInit],
    ['POST', '/api/projects/secret-song/reveal', { json: {} } as RequestInit],
    ['GET', '/api/projects/secret-song/export-files'],
    ['GET', '/api/projects/secret-song/export-files/secret-song.mp3'],
    ['DELETE', '/api/projects/secret-song/export-files/secret-song'],
    ['POST', '/api/projects/secret-song/exports/start', { json: { name: 'x' } } as RequestInit],
    ['GET', '/api/projects/secret-song/samples'],
    ['PUT', '/api/projects/secret-song/samples/kick/b.wav', { body: wav(), duplex: 'half' } as RequestInit],
    ['DELETE', '/api/projects/secret-song/samples/kick/a.wav'],
    ['DELETE', '/api/projects/secret-song/samples/kick'],
  ];
  for (const [method, url, init] of routes) {
    const r = await app.request(url, as(B, { method, ...(init as object) }));
    expect(r.status, `${method} ${url}`).toBe(404);
  }
  // the song runtime's sample files (outside /api)
  for (const p of [mapPath, mapPath.replace('strudel.json', 'kick/a.wav')]) {
    expect((await app.request(p, as(B, { headers: { host: '127.0.0.1:8787' } }))).status, p).toBe(404);
    expect((await app.request(p, as(A, { headers: { host: '127.0.0.1:8787' } }))).status, p).toBe(200);
  }
  // inspect with Alice's project id does not reveal her sample names to Bob
  const kinds = async (user: string) => ((await (await app.request('/api/inspect', as(user, { method: 'POST', json: { code: 's("kick")', projectId: 'secret-song' } }))).json()) as { issues: { kind: string }[] }).issues.map((i) => i.kind);
  expect(await kinds(A)).not.toContain('unknown_sound');
  expect(await kinds(B)).toContain('unknown_sound');

  // Bob's own project of the same name is separate; Alice's is untouched
  expect((await app.request('/api/projects', as(B, { method: 'POST', json: { name: 'Secret song', code: 'mine' } }))).status).toBe(200);
  expect((await (await app.request('/api/projects/secret-song', as(B))).json()).code).toBe('mine');
  const alice = await (await app.request('/api/projects/secret-song', as(A))).json();
  expect(alice.code).toBe('s("bd")');
  expect(alice.chat.map((e: { role: string }) => e.role)).toEqual(['user', 'assistant']);
  expect((await (await app.request('/api/projects/secret-song/export-files', as(A))).json())).toHaveLength(1);
  expect((await (await app.request('/api/projects/secret-song/samples', as(A))).json()).folders).toEqual([{ name: 'kick', files: [{ name: 'a.wav', size: 48 }] }]);
  expect((await (await app.request('/api/projects', as(A))).json()).map((p: { name: string }) => p.name)).toEqual(['Secret song']);
});

test('AI spend is recorded per user and project; the settings show each user their own spend', async () => {
  await app.request('/api/projects', as(A, { method: 'POST', json: { name: 'S', code: 's("bd")' } }));
  await (await app.request('/api/projects/s/chat', as(A, { method: 'POST', json: { code: 's("bd")', message: 'hi' } }))).text();
  const rows = (await kit().db.query(`select u.email, p.slug from usage_events e join users u on u.id = e.user_id join projects p on p.id = e.project_id`)).rows;
  expect(rows).toEqual([{ email: A, slug: 's' }]);
  expect((await (await app.request('/api/settings', as(A))).json()).spentTodayUsd).toBeGreaterThan(0);
  expect((await (await app.request('/api/settings', as(B))).json()).spentTodayUsd).toBe(0);
});
