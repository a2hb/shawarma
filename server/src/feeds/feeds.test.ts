// The daily track's feeds, their MP3s and IndexNow for the machines' pages: valid in both languages, only what is public,
// a track taken down is gone from all of it, and a publish never waits for any of it.
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, startTestOidc } from '../auth/testing';
import { createApp } from '../http/routes';
import { runOnce } from '../jobs/queue';
import type { RenderServiceRequest, RenderSummary } from '../render/client';
import { useKit } from '../testkit';
import { tempDir } from '../testing/tmp';
import { FEED_AUDIO_JOB, feedAudioHandlers, syncFeedAudio, type FeedAudioDeps } from './audio';
import { rssFeed } from './feed';
import { INDEXNOW_TRIES, tellMachinePages } from './indexNow';
import { registerFeeds } from './routes';
import { Hono } from 'hono';

const kit = useKit();
let oidc: DevOidc;
beforeAll(async () => { oidc = await startTestOidc(); });
afterAll(async () => { await oidc?.close(); });

const NOW = new Date('2026-12-10T06:00:00Z');
let n = 0;
async function daily(day: string, title = 'Market at dusk', o: { state?: string; plays?: number } = {}) {
  const id = `f${String(++n).padStart(11, '0')}`;
  await kit().db.query(
    `insert into daily_tracks (id, request_id, request_en, request_ar, title_en, title_ar, code, shape, checks, made_on, state, day, plays)
     values ($1, 'market-dusk', 'calm oud & soft drums', 'عود هادي لسوق المغرب', $2, 'سوق المغرب', 'note("c3")', '', '{}', $3, $4, $3, $5)`, [id, title, day, o.state ?? 'passed', o.plays ?? 0]);
  return id;
}
/** The feeds alone, with their own folder. */
async function feeds() {
  const dir = await tempDir('feed-');
  const app = new Hono<any>();
  registerFeeds(app, { db: kit().db, dir, publicUrl: 'https://shawarma.test', publicHost: 'shawarma.test', now: () => NOW, limiter: { rate: () => async (_c, next) => { await next(); } } });
  const get = (p: string, headers: Record<string, string> = {}, method = 'GET') => app.request(`https://shawarma.test${p}`, { method, headers: { host: 'shawarma.test', ...headers } });
  return { dir, get };
}
/**
 * Well-formed XML: every tag closed in order, attributes quoted, no bare & or < and no character XML forbids. (Our
 * own check: xmllint is on a Mac and not on the CI machine)
 */
function wellFormed(xml: string) {
  expect(xml).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/);
  const body = xml.replace(/^<\?xml [^?]*\?>\s*/, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  const open: string[] = [];
  let roots = 0;
  const text = body.replace(/<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>/g, (_, close, name, attrs, self) => {
    expect(attrs).not.toMatch(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);)/i);
    if (close) expect(open.pop()).toBe(name);
    else { if (!open.length) roots++; if (!self) open.push(name); }
    return '';
  });
  expect(open).toEqual([]);
  expect(roots).toBe(1);
  expect(text).not.toMatch(/<|&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);)/i);
}
test('the check itself refuses broken XML', () => {
  wellFormed('<?xml version="1.0"?><a b="1 &amp; 2"><c/>x &lt; y</a>');
  for (const bad of ['<a><b></a></b>', '<a>x & y</a>', '<a b="1 & 2"/>', '<a>', '<a/><b/>', '<a b=1/>', '<a>\u0001</a>']) expect(() => wellFormed(bad), bad).toThrow();
});

test('RSS and JSON in both languages: only public days, a hidden track gone, the words of the language, an AI label', async () => {
  await daily('2026-12-09', 'Lantern <walk> & back');
  await daily('2026-12-10');
  await daily('2026-12-08', 'Hidden harbour', { state: 'taken_down' });
  await daily('2026-12-11', 'Tomorrow');
  const { get } = await feeds();
  for (const [p, words] of [['/daily/feed.xml', 'Lantern &lt;walk&gt; &amp; back'], ['/ar/daily/feed.xml', 'سوق المغرب']] as const) {
    const r = await get(p);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('application/rss+xml; charset=utf-8');
    const xml = await r.text();
    wellFormed(xml);
    expect(xml).toContain(words);
    expect(xml.match(/<item>/g)).toHaveLength(2);
    expect(xml).not.toMatch(/Hidden harbour|Tomorrow|<enclosure/);
    expect(xml).toMatch(p.startsWith('/ar') ? /بالذكاء الاصطناعي/ : /made with AI/i);
  }
  expect(await (await get('/ar/daily/feed.xml')).text()).toContain('https://shawarma.test/ar/daily/2026-12-10?utm_source=feed');
  const j = await (await get('/daily/feed.json')).json() as any;
  expect(j.version).toBe('https://jsonfeed.org/version/1.1');
  expect(j.items.map((x: any) => x.url)).toEqual(['https://shawarma.test/daily/2026-12-10?utm_source=feed', 'https://shawarma.test/daily/2026-12-09?utm_source=feed']);
  expect(((await (await get('/ar/daily/feed.json')).json()) as any).language).toBe('ar');
});

test('no track yet: an empty feed, still valid; a control character never breaks the XML', async () => {
  const { get } = await feeds();
  const xml = await (await get('/daily/feed.xml')).text();
  wellFormed(xml);
  expect(xml).not.toContain('<item>');
  wellFormed(rssFeed([{ id: 'x', day: '2026-12-10', title: { en: 'a\u0007b', ar: 'x' }, request: { en: '\ufffe"', ar: 'x' }, audio: null }], 'https://shawarma.test', 'en'));
});

test('ETag and Last-Modified: 304 while nothing changed, a take-down is a new feed for both', async () => {
  const id = await daily('2026-12-10');
  const { get } = await feeds();
  const first = await get('/daily/feed.xml');
  const etag = first.headers.get('etag')!;
  const at = first.headers.get('last-modified')!;
  expect((await get('/daily/feed.xml', { 'if-none-match': `W/${etag}` })).status).toBe(304);
  expect((await get('/daily/feed.xml', { 'if-modified-since': at })).status).toBe(304);
  expect((await get('/daily/feed.xml', { 'if-modified-since': 'Tue, 01 Dec 2026 00:00:00 GMT', 'if-none-match': '"other"' })).status).toBe(200);
  await kit().db.query(`update daily_tracks set state = 'taken_down' where id = $1`, [id]);
  expect((await get('/daily/feed.xml', { 'if-none-match': etag })).status).toBe(200);
});

const render = async (_req: RenderServiceRequest, o: { onPcm: (b: Buffer) => Promise<void> | void }): Promise<RenderSummary> => {
  const frames = 2 * 48000;
  const f = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i++) f[2 * i] = f[2 * i + 1] = 0.4 * Math.sin((2 * Math.PI * 220 * i) / 48000);
  await o.onPcm(Buffer.from(f.buffer));
  return { sampleRate: 48000, frames, seconds: 2, cps: 0.5, truncated: false, missing: [], renderMs: 5 };
};
const audioDeps = async (dir: string, over: Partial<FeedAudioDeps> = {}): Promise<FeedAudioDeps> => ({
  db: kit().db, render, config: { maxSeconds: 240, timeoutMs: () => 5000, maxAttempts: 2, retryDelayMs: 0, maxOpenPerOwner: 3 }, tmpDir: await tempDir('feed-pcm-'), dir, inspect: async () => ({ cycles: 2 }), now: () => NOW, ...over,
});
const drain = async (d: FeedAudioDeps) => { for (let i = 0; i < 6; i++) if (!(await runOnce(d.db, feedAudioHandlers(d), { maxAttempts: 2, backoffMs: () => 0, onError: () => {} }))) return; };

test('the MP3: made once, in the feed with its true length, played with ranges, gone when the track is taken down', async () => {
  const id = await daily('2026-12-10');
  const { dir, get } = await feeds();
  const d = await audioDeps(dir);
  expect((await get('/daily/audio/2026-12-10.mp3')).status).toBe(404);
  expect(await syncFeedAudio(d, NOW)).toEqual({ queued: 1, removed: 0 });
  expect(await syncFeedAudio(d, NOW)).toEqual({ queued: 0, removed: 0 });
  await drain(d);
  const bytes = (await fs.stat(path.join(dir, `${id}.mp3`))).size;
  const xml = await (await get('/daily/feed.xml')).text();
  wellFormed(xml);
  expect(xml).toContain(`<enclosure url="https://shawarma.test/daily/audio/2026-12-10.mp3" length="${bytes}" type="audio/mpeg"/>`);
  const whole = await get('/daily/audio/2026-12-10.mp3');
  expect(whole.headers.get('content-type')).toBe('audio/mpeg');
  expect((await whole.arrayBuffer()).byteLength).toBe(bytes);
  const part = await get('/daily/audio/2026-12-10.mp3', { range: 'bytes=0-99' });
  expect([part.status, part.headers.get('content-range')]).toEqual([206, `bytes 0-99/${bytes}`]);
  for (const p of ['2026-02-31', '2026-12-11', '1999-01-01']) expect((await get(`/daily/audio/${p}.mp3`)).status, p).toBe(404);
  await kit().db.query(`update daily_tracks set state = 'taken_down' where id = $1`, [id]);
  expect((await get('/daily/audio/2026-12-10.mp3')).status).toBe(404);
  expect(await syncFeedAudio(d, NOW)).toEqual({ queued: 0, removed: 1 });
  expect(await fs.readdir(dir)).toEqual([]);
}, 30_000);

test('a track that cannot be rendered has no enclosure and is not asked for again the same day', async () => {
  await daily('2026-12-10');
  const { dir, get } = await feeds();
  const d = await audioDeps(dir, { inspect: async () => ({ cycles: null, error: 'nope' }) });
  await syncFeedAudio(d, NOW);
  await drain(d);
  expect(await syncFeedAudio(d, NOW)).toEqual({ queued: 0, removed: 0 });
  expect(await (await get('/daily/feed.xml')).text()).not.toContain('<enclosure');
  expect((await kit().db.query('select 1 from jobs where kind = $1 and done_at is null', [FEED_AUDIO_JOB])).rowCount).toBe(0);
});

test('the whole app: the feed is not taken by the daily pages, and those pages name it', async () => {
  await daily('2026-12-10');
  const dist = await tempDir('feed-dist-');
  await fs.writeFile(path.join(dist, ['index', 'html'].join('.')), '<!doctype html><html lang="en"><head><title>Shawarma</title></head><body><div id="root"></div></body></html>');
  await fs.writeFile(path.join(dist, 'runtime.html'), '<!doctype html><title>runtime</title>');
  const app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, now: () => NOW }, { appDist: dist }));
  expect((await app.request('/daily/feed.xml')).headers.get('content-type')).toContain('rss');
  expect((await app.request('/ar/daily/feed.json')).headers.get('content-type')).toContain('feed+json');
  for (const [p, feed] of [['/daily', '/daily/feed.xml'], ['/ar/daily/2026-12-10', '/ar/daily/feed.xml']]) {
    expect(await (await app.request(p)).text(), p).toMatch(new RegExp(`<link rel="alternate" type="application/rss\\+xml" title="[^"]+" href="[^"]+${feed.replace('.', '\\.')}">`));
  }
  expect(await (await app.request('/daily/2020-01-01')).text()).not.toContain('application/rss+xml');
});

test('IndexNow: a new page, a taken-down page and nothing else, both languages, one request; three tries, then left', async () => {
  const id = await daily('2026-12-10');
  const calls: { urlList: string[]; keyLocation: string }[] = [];
  let status = 200;
  const o = {
    db: kit().db, publicUrl: 'https://shawarma.test', key: 'abcdefgh12345678', stateFile: path.join(await tempDir('inow-'), 's.json'), now: NOW,
    fetch: (async (_u: string, init: RequestInit) => { calls.push(JSON.parse(String(init.body))); return new Response(null, { status }); }) as unknown as typeof fetch,
  };
  expect(await tellMachinePages(o)).toEqual({ sent: 4 });
  expect(calls[0].urlList).toEqual(['https://shawarma.test/daily', 'https://shawarma.test/ar/daily', 'https://shawarma.test/daily/2026-12-10', 'https://shawarma.test/ar/daily/2026-12-10']);
  expect(calls[0].keyLocation).toBe('https://shawarma.test/abcdefgh12345678.txt');
  expect(await tellMachinePages(o)).toEqual({ sent: 0, skipped: 'nothing changed' });
  expect(calls).toHaveLength(1);
  await kit().db.query(`update daily_tracks set state = 'taken_down' where id = $1`, [id]);
  status = 503;
  for (let i = 0; i < INDEXNOW_TRIES; i++) expect((await tellMachinePages(o)).sent).toBe(0);
  expect(calls).toHaveLength(1 + INDEXNOW_TRIES);
  expect(calls[1].urlList).toContain('https://shawarma.test/ar/daily/2026-12-10');
  expect(await tellMachinePages(o)).toEqual({ sent: 0, skipped: 'nothing changed' });
  expect(await tellMachinePages({ ...o, publicUrl: 'http://localhost:5173' })).toEqual({ sent: 0, skipped: 'not a public https address' });
});
