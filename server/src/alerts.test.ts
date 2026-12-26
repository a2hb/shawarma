import { expect, test, vi } from 'vitest';
import { alertSender } from './alerts';
import { mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { alertPoster, reportSender, type AlertOptions, MAX_PER_DAY, riyadhDay } from './alerts';
import { BLUE, ORANGE, RED } from './discord';

const HOOK = 'https://discord.test/api/webhooks/1/x';
const discord = () => vi.fn(async (_u: string, _i: RequestInit) => new Response(null, { status: 204 }));
type Post = { username: string; allowed_mentions: { parse: string[] }; embeds: { title: string; description: string; color: number }[] };
const sentBody = (f: ReturnType<typeof discord>, n = 0) => JSON.parse(String(f.mock.calls[n]![1].body)) as Post;

test('Discord: one post per problem, red, to the alerts webhook, mentions off', async () => {
  const f = discord();
  let t = Date.parse('2026-11-24T10:00:00Z');
  const mail = alertPoster({ webhook: HOOK, doFetch: f as unknown as typeof fetch, now: () => t });
  expect(await mail('Shawarma: server crashed (uncaught exception): boom 12')).toBe('sent');
  const [url] = f.mock.calls[0]!;
  expect(url).toBe(HOOK);
  const b = sentBody(f);
  expect(b.allowed_mentions).toEqual({ parse: [] });
  expect(b.embeds[0]!.title).toBe('Shawarma: server crashed (uncaught exception): boom 12');
  expect(b.embeds[0]!.color).toBe(RED);
  // the same problem again (only a number changed): no second mail for 24 hours
  t += 3600_000;
  expect(await mail('Shawarma: server crashed (uncaught exception): boom 13')).toBe('duplicate');
  expect(f).toHaveBeenCalledTimes(1);
  t += 24 * 3600_000;
  expect(await mail('Shawarma: server crashed (uncaught exception): boom 14')).toBe('sent');
  expect(f).toHaveBeenCalledTimes(2);
});

test('Discord: at most 20 a Riyadh day, then one storm post, then silence until midnight Riyadh', async () => {
  const f = discord();
  let t = Date.parse('2026-11-24T10:00:00Z');
  const mail = alertPoster({ webhook: HOOK, doFetch: f as unknown as typeof fetch, now: () => t });
  for (let i = 0; i < MAX_PER_DAY; i++) expect(await mail(`problem ${String.fromCharCode(97 + i)}`)).toBe('sent');
  expect(await mail('problem x1')).toBe('storm');
  expect(sentBody(f, MAX_PER_DAY).embeds[0]!.title).toMatch(/storm/i);
  expect(sentBody(f, MAX_PER_DAY).embeds[0]!.color).toBe(ORANGE);
  expect(await mail('problem y')).toBe('limit');
  expect(f).toHaveBeenCalledTimes(MAX_PER_DAY + 1);
  // 21:00 UTC is midnight in Riyadh: a new day
  t = Date.parse('2026-11-24T21:00:01Z');
  expect(riyadhDay(t)).toBe('2026-11-25');
  expect(await mail('problem z')).toBe('sent');
});

test('Discord: the counts survive a restart (state file); off without a webhook; a failed send is tried again next time', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'alert-mail-'));
  const statePath = path.join(dir, 'sub', 'state.json');
  const t = Date.parse('2026-11-24T10:00:00Z');
  const f = discord();
  await alertPoster({ webhook: HOOK, statePath, doFetch: f as unknown as typeof fetch, now: () => t })('disk full');
  expect(JSON.parse(readFileSync(statePath, 'utf8')).sent).toBe(1);
  // a new process (a crash, a deploy) remembers it
  expect(await alertPoster({ webhook: HOOK, statePath, doFetch: f as unknown as typeof fetch, now: () => t })('disk full')).toBe('duplicate');
  expect(await alertPoster({ webhook: '', doFetch: f as unknown as typeof fetch })('x')).toBe('off');
  const bad = vi.fn(async () => new Response('no', { status: 500 }));
  const m = alertPoster({ webhook: HOOK, doFetch: bad as unknown as typeof fetch, now: () => t });
  expect(await m('flaky')).toBe('failed');
  expect(await m('flaky')).toBe('failed');
  expect(bad).toHaveBeenCalledTimes(2);
});

test('alertSender posts the alert and nowhere else; a down poster never throws', async () => {
  const doFetch = vi.fn(async () => new Response('ok'));
  vi.stubGlobal('fetch', doFetch);
  vi.stubEnv('SHAWARMA_ALERT_URL', 'https://alerts.example/t');
  try {
    const mailed: { m: string; o?: AlertOptions }[] = [];
    const mail = (async (m: string, o?: AlertOptions) => { mailed.push({ m, o }); return 'sent'; }) as ReturnType<typeof alertPoster>;
    await alertSender(mail)('cap reached', { title: 'Shawarma', click: 'https://x.test/admin' });
    expect(mailed).toEqual([{ m: 'cap reached', o: { title: 'Shawarma', click: 'https://x.test/admin' } }]);
    expect(doFetch).not.toHaveBeenCalled();
    const broken = (async () => { throw new Error('down'); }) as unknown as ReturnType<typeof alertPoster>;
    await expect(alertSender(broken)('x')).resolves.toBeUndefined();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

test('reportSender posts blue to the reports webhook; unset: nothing; a failure never throws', async () => {
  const f = discord();
  await reportSender(HOOK, f as unknown as typeof fetch)('New account', 'Google sign-in', { url: 'https://x.test/admin' });
  expect(f).toHaveBeenCalledTimes(1);
  const e = sentBody(f).embeds[0]! as { title: string; color: number; url?: string };
  expect(e).toMatchObject({ title: 'New account', color: BLUE, url: 'https://x.test/admin' });
  const g = discord();
  await reportSender('', g as unknown as typeof fetch)('x', 'y');
  expect(g).not.toHaveBeenCalled();
  const bad = vi.fn(async () => new Response('no', { status: 404 }));
  await expect(reportSender(HOOK, bad as unknown as typeof fetch)('x', 'y')).resolves.toBeUndefined();
});
