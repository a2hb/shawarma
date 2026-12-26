// Request ids and the access log on the real app; a failing route is logged with its stack and reported.
import { afterEach, expect, test } from 'vitest';
import { MemoryKeyStore } from '../ai/keystore';
import { createLogger, hashUserId, setLogger } from '../log';
import { setErrorCapture, type ErrorContext } from '../monitoring';
import { headerUser, useKit } from '../testkit';
import { createApp } from './routes';

const kit = useKit();
const lines: Record<string, unknown>[] = [];
let restore: () => void = () => {};
const start = () => {
  lines.length = 0;
  restore = setLogger(createLogger({ format: 'json', level: 'debug', write: (l) => lines.push(JSON.parse(l)) }));
};
afterEach(() => { restore(); setErrorCapture(null); });

const mkApp = (over: object = {}) => createApp({
  ...kit().deps(), auth: headerUser(kit().db, 'owner@localhost'), client: () => { throw new Error('unused'); },
  keys: new MemoryKeyStore(), verifyKey: async () => {}, fakeAi: true, ...over,
});

test('every answer has an X-Request-Id; one access line with the route pattern, never the path, email or body', async () => {
  start();
  const app = mkApp();
  const created = await app.request('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json', 'x-test-user': 'secret.person@example.com' }, body: JSON.stringify({ name: 'My Private Song', code: 's("bd")' }) });
  expect(created.status).toBe(200);
  const rid = created.headers.get('x-request-id');
  expect(rid).toMatch(/^[0-9a-f-]{36}$/);
  const res = await app.request('/api/projects/my-private-song', { headers: { 'x-test-user': 'secret.person@example.com', 'x-request-id': 'proxy-id-12345' } });
  expect(res.headers.get('x-request-id')).toBe('proxy-id-12345');
  const access = lines.filter((l) => l.msg === 'request');
  expect(access).toHaveLength(2);
  const uid = (await kit().db.query(`select id from users where email = 'secret.person@example.com'`)).rows[0].id;
  expect(access[0]).toMatchObject({ level: 'info', requestId: rid, method: 'POST', route: '/api/projects', status: 200, userHash: hashUserId(uid) });
  expect(access[1]).toMatchObject({ requestId: 'proxy-id-12345', route: '/api/projects/:id', method: 'GET', status: 200 });
  expect(typeof access[0].durationMs).toBe('number');
  const all = JSON.stringify(lines);
  expect(all).not.toContain('secret.person');
  expect(all).not.toContain('my-private-song');
  expect(all).not.toContain('s(\\"bd\\")');
  // a junk incoming id is replaced
  const junk = await app.request('/health', { headers: { 'x-request-id': 'bad id with spaces' } });
  expect(junk.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/);
  expect(lines.at(-1)).toMatchObject({ level: 'debug', route: '/health' });
});

test('a route that throws: 500, logged with its stack and request id, reported with the route', async () => {
  start();
  const reports: { err: unknown; ctx: ErrorContext }[] = [];
  setErrorCapture((err, ctx) => reports.push({ err, ctx }));
  const app = mkApp({ store: Object.assign(Object.create(kit().store), { list: async () => { throw new Error('db exploded'); } }) });
  const res = await app.request('/api/projects');
  expect(res.status).toBe(500);
  const failed = lines.find((l) => l.msg === 'request failed') as { requestId: string; route: string; err: { message: string; stack: string } };
  expect(failed).toMatchObject({ level: 'error', route: '/api/projects', requestId: res.headers.get('x-request-id') });
  expect(failed.err.message).toBe('db exploded');
  expect(failed.err.stack).toContain('requestLog.test.ts');
  expect(reports).toHaveLength(1);
  expect(reports[0].ctx).toMatchObject({ route: '/api/projects', method: 'GET', requestId: res.headers.get('x-request-id') });
  expect(lines.find((l) => l.msg === 'request')).toMatchObject({ level: 'warn', status: 500 });
});
