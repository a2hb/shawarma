// The language at the response boundary (index.ts): an Arabic request's error answers in Arabic (thrown or returned),
// English requests untouched, and /api/me storing the page's language. The Arabic catalogue is replaced by a few
// made-up translations, since its values are still English (u(…)) until Phase 3.
import { expect, test, vi } from 'vitest';
import { MemoryKeyStore } from '../ai/keystore';
import { createApp } from '../http/routes';
import { useKit } from '../testkit';

vi.mock('./ar', async () => {
  const { en } = await import('./en');
  return {
    ar: {
      ...en,
      'error.studio.notKey': 'هذا مو مفتاح Anthropic.',
      'error.command.notApp': 'هذا مو أمر للتطبيق.',
      'command.review': 'اسمع اللحن وقل وش يحتاج تصليح',
      'command.group.listen': 'اسمع وصلّح',
    },
  };
});

const kit = useKit();
const mk = () => createApp({ ...kit().deps(5), client: () => null as never, keys: new MemoryKeyStore(), verifyKey: async () => {} });
const AR = { 'x-ui-lang': 'ar' };
const put = (body: object, headers: Record<string, string> = {}) => ({ method: 'PUT', body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } });

test('a thrown error (onError) is answered in the language of the request', async () => {
  const app = mk();
  const ar = await app.request('/api/settings/key', put({ key: 'nope' }, AR));
  expect(ar.status).toBe(400);
  expect(await ar.json()).toEqual({ error: 'هذا مو مفتاح Anthropic.', code: 'studio.notKey' });
  const en = await app.request('/api/settings/key', put({ key: 'nope' }));
  expect((await en.json()).error).toBe('That is not an Anthropic API key (it should start with sk-ant-)');
  // the saved choice (cookie) counts when the header is missing
  const cookie = await app.request('/api/settings/key', put({ key: 'nope' }, { cookie: 'lang=ar' }));
  expect((await cookie.json()).error).toBe('هذا مو مفتاح Anthropic.');
});

test('a returned error and the slash commands list follow the language too', async () => {
  const app = mk();
  const r = await app.request('/api/commands/app', { method: 'POST', body: JSON.stringify({ text: '/review' }), headers: { 'content-type': 'application/json', ...AR } });
  expect(await r.json()).toEqual({ error: 'هذا مو أمر للتطبيق.', code: 'command.notApp' });
  const list = await (await app.request('/api/commands', { headers: AR })).json();
  expect(list.find((c: { name: string }) => c.name === 'review')).toMatchObject({ hint: 'اسمع اللحن وقل وش يحتاج تصليح', group: 'اسمع وصلّح' });
  const en = await (await app.request('/api/commands')).json();
  expect(en.find((c: { name: string }) => c.name === 'review')).toMatchObject({ hint: 'Listen to the track and say what to fix', group: 'Listen and fix' });
});

test('/api/me stores the page language when it differs, and says it', async () => {
  const app = mk();
  const lang = async () => (await kit().db.query('select lang from users where email = $1', ['owner@localhost'])).rows[0]?.lang ?? null;
  expect((await (await app.request('/api/me')).json()).lang).toBeNull();
  expect(await lang()).toBeNull();
  expect((await (await app.request('/api/me', { headers: AR })).json()).lang).toBe('ar');
  expect(await lang()).toBe('ar');
  // no header: the stored one
  expect((await (await app.request('/api/me')).json()).lang).toBe('ar');
  expect((await (await app.request('/api/me', { headers: { 'x-ui-lang': 'en' } })).json()).lang).toBe('en');
  expect(await lang()).toBe('en');
  // anything else is ignored
  expect((await (await app.request('/api/me', { headers: { 'x-ui-lang': 'fr' } })).json()).lang).toBe('en');
});

const NOT_KEY = 'That is not an Anthropic API key (it should start with sk-ant-)';

test('an answer over 512 KB is not parsed or translated (Hono sets no Content-Length on c.json)', async () => {
  const app = mk();
  app.get('/api/big', (c) => c.json({ error: NOT_KEY, pad: 'x'.repeat(600 * 1024) }));
  app.get('/api/small', (c) => c.json({ error: NOT_KEY, pad: 'x' }));
  expect((await (await app.request('/api/small', { headers: AR })).json()).error).toBe('هذا مو مفتاح Anthropic.');
  const parse = vi.spyOn(JSON, 'parse');
  try {
    const big = await (await app.request('/api/big', { headers: AR })).text();
    expect(parse).not.toHaveBeenCalled();
    expect(big).toContain(NOT_KEY);
  } finally {
    parse.mockRestore();
  }
});

test('words people stored (lists, such as version messages) are never translated', async () => {
  const app = mk();
  app.get('/api/data', (c) => c.json({ error: NOT_KEY, billing: { error: NOT_KEY }, versions: [{ message: NOT_KEY }], projects: [{ versions: [{ message: NOT_KEY }] }] }));
  const body = await (await app.request('/api/data', { headers: AR })).json();
  expect(body.error).toBe('هذا مو مفتاح Anthropic.');
  expect(body.billing.error).toBe('هذا مو مفتاح Anthropic.');
  expect(body.versions[0].message).toBe(NOT_KEY);
  expect(body.projects[0].versions[0].message).toBe(NOT_KEY);
});

// Every error answer written for people carries a code (the catalogue key without "error."), added at the response
// boundary when the route gave none: the app shows a coded server sentence as written and maps an uncoded one to its
// own plain words (studio/app/src/songs/pageError.ts). Technical answers get no code.
test('a people-written error answer gets its catalogue key as its code; the route\'s own code wins; technical ones get none', async () => {
  const app = mk();
  // thrown (onError), English and Arabic: the code is the same, read from the English words
  const en = await app.request('/api/settings/key', put({ key: 'nope' }));
  expect(await en.json()).toEqual({ error: 'That is not an Anthropic API key (it should start with sk-ant-)', code: 'studio.notKey' });
  const ar = await app.request('/api/settings/key', put({ key: 'nope' }, AR));
  expect(await ar.json()).toEqual({ error: 'هذا مو مفتاح Anthropic.', code: 'studio.notKey' });
  // returned by a route
  const r = await app.request('/api/commands/app', { method: 'POST', body: JSON.stringify({ text: '/review' }), headers: { 'content-type': 'application/json' } });
  expect((await r.json()).code).toBe('command.notApp');
  // a NotFoundError from the store
  const nf = await app.request('/api/projects/no-such-track');
  expect(nf.status).toBe(404);
  expect(await nf.json()).toEqual({ error: 'That track was not found.', code: 'studio.trackGone' });
  // technical (a guard's refusal): no code
  const raw = await app.request('/api/settings/key', { method: 'PUT', body: 'x', headers: { 'content-type': 'text/plain' } });
  expect(raw.status).toBe(415);
  expect(await raw.json()).toEqual({ error: 'content-type must be application/json' });
});
