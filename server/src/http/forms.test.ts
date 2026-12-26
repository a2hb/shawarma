import { Hono } from 'hono';
import { expect, test, vi } from 'vitest';
import { registerForms } from './forms';

const HOOK = 'https://discord.com/api/webhooks/1/test';
function site(webhook = HOOK, status = 204) {
  const doFetch = vi.fn(async (..._: any[]) => new Response(null, { status }));
  const app = new Hono<any>();
  registerForms(app, { limiter: { rate: () => async (_c: any, next: any) => next() } as any, publicUrl: 'https://app.test', webhook, doFetch: doFetch as any });
  const post = async (path: string, fields: Record<string, string>, origin = 'https://app.test') =>
    (await app.request(path, { method: 'POST', headers: { origin, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString() })).headers.get('location');
  return { post, doFetch };
}

test('a message from the contact page goes to the reports channel', async () => {
  const { post, doFetch } = site();
  expect(await post('/feedback', { kind: 'problem', message: 'No sound', email: 'sam@example.com' })).toBe('/contact?feedback=ok');
  expect(doFetch).toHaveBeenCalledTimes(1);
  const sent = JSON.stringify(doFetch.mock.calls[0]);
  for (const words of ['problem', 'No sound', 'sam@example.com']) expect(sent).toContain(words);
});

test('no channel set: the person is told that it was not sent', async () => {
  const { post, doFetch } = site('');
  expect(await post('/feedback', { message: 'Hello' })).toBe('/contact?feedback=error');
  expect(doFetch).not.toHaveBeenCalled();
});

test('an empty message, a bad address or another site is refused; a bot sees "sent" and nothing goes out', async () => {
  const { post, doFetch } = site();
  expect(await post('/feedback', { message: '' })).toBe('/contact?feedback=error');
  expect(await post('/feedback', { message: 'Hi', email: 'nope' })).toBe('/contact?feedback=error');
  expect(await post('/feedback', { message: 'Hi' }, 'https://evil.test')).toBe('/contact?feedback=error');
  expect(await post('/feedback', { message: 'Hi', website: 'http://spam.test' })).toBe('/contact?feedback=ok');
  expect(doFetch).not.toHaveBeenCalled();
});

test('"Notify me" sends the address', async () => {
  const { post, doFetch } = site();
  expect(await post('/interest', { email: 'sam@example.com' })).toBe('/?notify=ok#notify');
  expect(await post('/interest', { email: 'x' })).toBe('/?notify=error#notify');
  expect(doFetch).toHaveBeenCalledTimes(1);
});
