import { afterEach, expect, test, vi } from 'vitest';
import { log } from '../log';
import { revenueFromOrder, umamiFromHtml, umamiRevenueSink } from './revenue';

const ID = '0b1d4c2e-1111-4a2b-9c3d-123456789abc';

test('umamiFromHtml reads the website id and /api/send from the app tag; nothing without a valid tag', () => {
  const html = `<head><script type="module" src="/assets/main.js"></script><script defer src="https://analytics.example.com/script.js" data-website-id="${ID}" data-do-not-track="true"></script></head>`;
  expect(umamiFromHtml(html, 'https://shawarma.example')).toEqual({ websiteId: ID, sendUrl: 'https://analytics.example.com/api/send', hostname: 'shawarma.example' });
  expect(umamiFromHtml('<head></head>', 'https://shawarma.example')).toBeNull();
  expect(umamiFromHtml(`<script src="http://analytics.example/script.js" data-website-id="${ID}"></script>`, 'https://shawarma.example')).toBeNull();
  expect(umamiFromHtml('<script src="https://a.example/script.js" data-website-id="nope"></script>', 'https://shawarma.example')).toBeNull();
});

test('revenueFromOrder: cents to units, currency upper case, nothing for a zero amount', () => {
  expect(revenueFromOrder({ total_amount: 1200, currency: 'usd' }, 'pro-month')).toEqual({ revenue: 12, currency: 'USD', plan: 'pro-month' });
  expect(revenueFromOrder({ amount: 500 }, 'topup5')).toEqual({ revenue: 5, currency: 'USD', plan: 'topup5' });
  expect(revenueFromOrder({ total_amount: 0 }, 'pro-month')).toBeNull();
  expect(revenueFromOrder({}, 'pro-month')).toBeNull();
});

test('umamiRevenueSink posts one paid event in Umami\'s shape and never throws', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const ok = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response('{}'); }) as unknown as typeof fetch;
  await umamiRevenueSink({ websiteId: ID, sendUrl: 'https://analytics.example.com/api/send', hostname: 'shawarma.example' }, ok)({ revenue: 12, currency: 'USD', plan: 'pro-month' });
  expect(calls).toHaveLength(1);
  expect(calls[0].url).toBe('https://analytics.example.com/api/send');
  expect(JSON.parse(String(calls[0].init.body))).toEqual({
    type: 'event',
    payload: { website: ID, hostname: 'shawarma.example', url: '/billing/paid', language: 'en', name: 'paid', data: { revenue: 12, currency: 'USD', plan: 'pro-month' } },
  });
  // Umami's bot check (isbot) silently drops these words: "Shawarma-Server" lost every paid event
  expect((calls[0].init.headers as Record<string, string>)['user-agent']).not.toMatch(/bot|server|crawl|spider|headless|http|fetch/i);
  const down = (async () => { throw new Error('down'); }) as unknown as typeof fetch;
  await expect(umamiRevenueSink({ websiteId: ID, sendUrl: 'https://x.example/api/send', hostname: 'h' }, down)({ revenue: 1, currency: 'USD', plan: 'x' })).resolves.toBeUndefined();
});

afterEach(() => { vi.restoreAllMocks(); });
const TARGET = { websiteId: ID, sendUrl: 'https://analytics.example.com/api/send', hostname: 'shawarma.example' };
const EVENT = { revenue: 12, currency: 'USD', plan: 'pro-month' };
const answering = (body: string, status = 200) => (async () => new Response(body, { status })) as unknown as typeof fetch;

test('Umami 3.4 answers a kept event with its session: no warning', async () => {
  const warn = vi.spyOn(log, 'warn');
  await umamiRevenueSink(TARGET, answering('{"cache":"c","sessionId":"s","visitId":"v"}'))(EVENT);
  expect(warn).not.toHaveBeenCalled();
});

test('Umami drops an event silently (status 200, its bot check says beep boop, or anything without a session): a warning', async () => {
  for (const body of ['{"beep":"boop"}', '{}', 'not json']) {
    const warn = vi.spyOn(log, 'warn');
    await umamiRevenueSink(TARGET, answering(body))(EVENT);
    expect(warn).toHaveBeenCalledWith('umami revenue event dropped', { answer: body });
    warn.mockRestore();
  }
});

test('Umami refuses an event: a warning with the status, as before', async () => {
  const warn = vi.spyOn(log, 'warn');
  await umamiRevenueSink(TARGET, answering('{"error":{"code":"forbidden"}}', 403))(EVENT);
  expect(warn).toHaveBeenCalledWith('umami revenue event refused', { status: 403 });
});
