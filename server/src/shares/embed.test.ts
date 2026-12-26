// The embed player: /embed/<id> for other sites (framed by anyone, nothing else is), its MP3 and peaks, oEmbed for
// the share link, the counts per day (share_events), and stop-sharing / take-down ("not shared any more").
import { Hono } from 'hono';
import fs from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from 'vitest';
import type { AppEnv } from '../auth/context';
import { createLimiter } from '../auth/limits';
import { headerUser, useKit } from '../testkit';
import { tempDir } from '../testing/tmp';
import { isPublicShareApi, registerShares } from './routes';
import { setNickname, shareProject, stopSharing, takeDown } from './shares';

const kit = useKit();
const ORIGIN = 'https://shawarma.test';
const SHELL = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Shawarma</title><script type="module" src="/assets/index.js"></script><meta name="robots" content="noindex"></head><body><div id="root"></div></body></html>';
const EMBED = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Shawarma</title><script>document.documentElement.dataset.x="1"</script><script type="module" src="/assets/embed.js"></script></head><body><!--embed-body--></body></html>';

async function app() {
  const dist = await tempDir('embed-dist-');
  await fs.writeFile(path.join(dist, 'index.html'), SHELL);
  await fs.writeFile(path.join(dist, 'embed.html'), EMBED);
  const cacheDir = await tempDir('embed-cache-');
  const a = new Hono<AppEnv>();
  a.use('/api/*', async (c, next) => (c.req.header('x-anon') ? next() : headerUser(kit().db, 'owner@localhost')(c, next)));
  registerShares(a, {
    db: kit().db, store: kit().store, limiter: createLimiter(kit().db, { enabled: false }), adminEmails: new Set(['admin@example.com']),
    publicUrl: ORIGIN, cacheDir, secureCookies: true, alert: async () => {}, precheck: async () => ({}), now: () => new Date('2026-11-18T10:00:00Z'),
    appDist: dist, security: { publicOrigin: ORIGIN }, publicHost: 'shawarma.test',
  });
  return { a, audioDir: path.join(cacheDir, 'share-audio') };
}
const anon = { 'x-anon': '1', host: 'shawarma.test' };
const get = (a: Hono<AppEnv>, url: string) => a.request(url, { headers: anon });
async function shared(name = 'Cave Drip Loop') {
  await setNickname(kit().db, kit().owner.id, 'Quiet Fox 27').catch(() => {});
  const p = await kit().store.create(kit().owner.id, name, 'note("c e g").s("sawtooth")');
  const s = await shareProject(kit().db, kit().owner.id, p.id);
  return { slug: p.id, id: s.id };
}
/** The share's audio as the worker leaves it: a done render with its file and peaks. */
async function rendered(id: string, audioDir: string) {
  await fs.mkdir(audioDir, { recursive: true });
  await fs.writeFile(path.join(audioDir, `${id}-1.mp3`), Buffer.from('ID3fake-mp3-bytes-0123456789'));
  await kit().db.query(`update share_audio set status = 'done', file = $2, seconds = 64, peaks = $3 where share_id = $1`, [id, `${id}-1.mp3`, JSON.stringify(Array.from({ length: 120 }, (_, i) => (i % 10) / 10))]);
}
const directives = (csp: string) => Object.fromEntries(csp.split('; ').map((d) => { const [k, ...v] = d.split(' '); return [k, v]; }));
const events = async (id: string) => Object.fromEntries((await kit().db.query('select kind, sum(count)::int as n from share_events where share_id = $1 group by kind', [id])).rows.map((r) => [r.kind, r.n]));

test('/embed/<id>: a standalone player page any site may frame (no X-Frame-Options), never indexed; /s/<id> keeps self', async () => {
  const { a, audioDir } = await app();
  const { id } = await shared();
  await rendered(id, audioDir);
  const r = await get(a, `/embed/${id}`);
  expect(r.status).toBe(200);
  expect(r.headers.get('x-frame-options')).toBeNull();
  const csp = directives(r.headers.get('content-security-policy')!);
  expect(csp['frame-ancestors']).toEqual(['*']);
  expect(csp['script-src'].some((s: string) => s.startsWith("'sha256-"))).toBe(true);
  expect(r.headers.get('x-robots-tag')).toBe('noindex');
  const html = await r.text();
  expect(html).not.toContain('<div id="root">');
  expect(html).toContain('<meta name="robots" content="noindex">');
  expect(html).toContain('<title>Cave Drip Loop on Shawarma</title>');
  expect(html).toContain('class="ep-title">Cave Drip Loop<');
  expect(html).toContain('by Quiet Fox 27');
  expect(html).toContain(`src="/api/shares/${id}/audio.mp3`);
  expect(html).toContain(`href="${ORIGIN}/go/embed"`);
  expect(html).toMatch(/class="ep-make"[^>]*target="_blank"/);
  expect(html).toContain('1:04');
  expect((html.match(/<b /g) ?? []).length).toBe(64);
  // the theme and the small size
  expect(await (await get(a, `/embed/${id}?theme=dark`)).text()).toContain('data-theme="dark"');
  expect(await (await get(a, `/embed/${id}?theme=light`)).text()).toContain('data-theme="light"');
  expect(await (await get(a, `/embed/${id}?theme=auto`)).text()).toContain('data-theme-auto');
  expect(await (await get(a, `/embed/${id}?size=small`)).text()).toContain('ep-small');
  // Arabic words
  const ar = await (await get(a, `/ar/embed/${id}`)).text();
  expect(ar).toContain('dir="rtl"');
  expect(ar).toContain('من Quiet Fox 27');
  // the song page: framed by itself only, and names its oEmbed
  const page = await get(a, `/s/${id}`);
  expect(directives(page.headers.get('content-security-policy')!)['frame-ancestors']).toEqual(["'self'"]);
  expect(await page.text()).toContain(`<link rel="alternate" type="application/json+oembed" href="${ORIGIN}/oembed?url=${encodeURIComponent(`${ORIGIN}/s/${id}`)}&amp;format=json" title="Cave Drip Loop">`);
  // counted: one embed view
  expect((await events(id)).embed_view).toBe(6);
});

test('before its audio is ready the player waits (no audio src); stop sharing and a take-down say "not shared any more"', async () => {
  const { a } = await app();
  const { slug, id } = await shared();
  const waiting = await (await get(a, `/embed/${id}`)).text();
  expect(waiting).toContain('data-state="preparing"');
  expect(waiting).not.toContain('audio.mp3');
  await stopSharing(kit().db, kit().owner.id, slug);
  const gone = await get(a, `/embed/${id}`);
  expect(gone.status).toBe(404);
  expect(directives(gone.headers.get('content-security-policy')!)['frame-ancestors']).toEqual(['*']);
  expect(await gone.text()).toContain('This track isn’t shared any more');
  const two = await shared('Second');
  await takeDown(kit().db, two.id, 'admin@example.com', true);
  expect((await get(a, `/embed/${two.id}`)).status).toBe(404);
  expect((await get(a, `/embed/nope`)).status).toBe(404);
});

test('the MP3 and the peaks are public while the track is shared (with ranges), and 404 when not', async () => {
  const { a, audioDir } = await app();
  const { slug, id } = await shared();
  expect(isPublicShareApi('GET', `/api/shares/${id}/audio.mp3`)).toBe(true);
  expect(isPublicShareApi('GET', `/api/shares/${id}/audio.json`)).toBe(true);
  expect(isPublicShareApi('GET', `/api/shares/${id}/other.mp3`)).toBe(false);
  expect((await get(a, `/api/shares/${id}/audio.mp3`)).status).toBe(404);
  expect(await (await get(a, `/api/shares/${id}/audio.json`)).json()).toEqual({ status: 'queued', seconds: null, peaks: null });
  await rendered(id, audioDir);
  const mp3 = await get(a, `/api/shares/${id}/audio.mp3`);
  expect(mp3.status).toBe(200);
  expect(mp3.headers.get('content-type')).toBe('audio/mpeg');
  expect(mp3.headers.get('accept-ranges')).toBe('bytes');
  expect(Buffer.from(await mp3.arrayBuffer()).toString()).toBe('ID3fake-mp3-bytes-0123456789');
  const part = await a.request(`/api/shares/${id}/audio.mp3`, { headers: { ...anon, range: 'bytes=3-6' } });
  expect(part.status).toBe(206);
  expect(part.headers.get('content-range')).toBe('bytes 3-6/28');
  expect(Buffer.from(await part.arrayBuffer()).toString()).toBe('fake');
  const j = await (await get(a, `/api/shares/${id}/audio.json`)).json();
  expect(j).toMatchObject({ status: 'done', seconds: 64 });
  expect(j.peaks).toHaveLength(120);
  await stopSharing(kit().db, kit().owner.id, slug);
  expect((await get(a, `/api/shares/${id}/audio.mp3`)).status).toBe(404);
  expect((await get(a, `/api/shares/${id}/audio.json`)).status).toBe(404);
});

test('oEmbed: the share link becomes a rich iframe of /embed/<id>, 152 tall; other addresses are refused', async () => {
  const { a } = await app();
  const { id } = await shared();
  const r = await get(a, `/oembed?url=${encodeURIComponent(`${ORIGIN}/s/${id}`)}&format=json`);
  expect(r.status).toBe(200);
  expect(r.headers.get('content-type')).toMatch(/^application\/json/);
  const o = await r.json();
  expect(o).toMatchObject({ version: '1.0', type: 'rich', provider_name: 'Shawarma', provider_url: ORIGIN, title: 'Cave Drip Loop', author_name: 'Quiet Fox 27', height: 152 });
  expect(o.html).toBe(`<iframe src="${ORIGIN}/embed/${id}" title="Cave Drip Loop" width="100%" height="152" loading="lazy" style="border:0"></iframe>`);
  expect(o.width).toBeGreaterThan(0);
  expect((await (await get(a, `/oembed?url=${encodeURIComponent(`${ORIGIN}/ar/s/${id}`)}&maxwidth=400`)).json()).width).toBe(400);
  expect((await get(a, `/oembed?url=${encodeURIComponent(`${ORIGIN}/s/${id}`)}&format=xml`)).status).toBe(501);
  expect((await get(a, `/oembed?url=${encodeURIComponent(`https://evil.test/s/${id}`)}`)).status).toBe(404);
  expect((await get(a, `/oembed?url=${encodeURIComponent(`${ORIGIN}/s/zzzzzz`)}`)).status).toBe(404);
});

test('share_events: page views, plays (on the page or in an embed) and embed-code copies, per day', async () => {
  const { a } = await app();
  const { slug, id } = await shared();
  await get(a, `/api/shares/${id}`);
  await a.request(`/api/shares/${id}/play`, { method: 'POST', headers: { ...anon, 'content-type': 'application/json' }, body: '{}' });
  await a.request(`/api/shares/${id}/play`, { method: 'POST', headers: { ...anon, 'content-type': 'application/json', 'x-forwarded-for': '9.9.9.9' }, body: JSON.stringify({ embed: true }) });
  const copied = await a.request(`/api/projects/${slug}/share/copied`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ what: 'embed' }) });
  expect(copied.status).toBe(200);
  expect(await events(id)).toEqual({ view: 1, play: 1, embed_play: 1, copy: 1 });
  expect((await kit().db.query('select day::text from share_events where share_id = $1 limit 1', [id])).rows[0].day).toBe('2026-11-18');
});

test('the MP4 for chat apps: ranges, one version kept long, named by the page only while its file is there, gone after a stop', async () => {
  const { a, audioDir } = await app();
  const { slug, id } = await shared('A "loop" <b>');
  await rendered(id, audioDir);
  expect(isPublicShareApi('GET', `/api/shares/${id}/preview.mp4`)).toBe(true);
  // the sound is there, the video not yet: today's tags
  expect((await get(a, `/api/shares/${id}/preview.mp4`)).status).toBe(404);
  const before = await (await get(a, `/s/${id}`)).text();
  expect(before).toContain('og:type" content="music.song"');
  expect(before).not.toContain('og:video');
  const file = path.join(audioDir, `${id}-1.mp4`);
  await fs.writeFile(file, '0123456789');
  const page = await (await get(a, `/s/${id}`)).text();
  const v = (await kit().db.query<{ version: Date }>('select version from share_audio where share_id = $1', [id])).rows[0].version.getTime();
  expect(page).toContain('<meta property="og:type" content="video.other">');
  expect(page).toContain(`<meta property="og:video" content="${ORIGIN}/api/shares/${id}/preview.mp4?v=${v}">`);
  expect(page).toContain('og:video:type" content="video/mp4"><meta property="og:video:width" content="1280"><meta property="og:video:height" content="720">');
  expect(page).toMatch(/og:image" content="[^"]+card\.png/);
  expect(page).toContain('og:title" content="A &quot;loop&quot; &lt;b&gt; by Quiet Fox 27, made with Shawarma">');
  expect(await (await get(a, `/ar/s/${id}`)).text()).toContain('، من شاورما">');
  const part = await a.request(`/api/shares/${id}/preview.mp4?v=${v}`, { headers: { ...anon, range: 'bytes=2-4' } });
  expect(part.status).toBe(206);
  expect(part.headers.get('content-type')).toBe('video/mp4');
  expect(part.headers.get('content-range')).toBe('bytes 2-4/10');
  expect(part.headers.get('cache-control')).toContain('immutable');
  expect(part.headers.get('cdn-cache-control')).toContain('max-age=300');
  expect(await part.text()).toBe('234');
  expect((await get(a, `/api/shares/${id}/preview.mp4?v=1`)).headers.get('cache-control')).toBe('public, max-age=300');
  // the maker stops sharing: 404, and no file
  expect((await a.request(`/api/projects/${slug}/share`, { method: 'DELETE', headers: { host: 'shawarma.test' } })).status).toBe(200);
  expect((await get(a, `/api/shares/${id}/preview.mp4?v=${v}`)).status).toBe(404);
  await expect(fs.stat(file)).rejects.toThrow();
});
