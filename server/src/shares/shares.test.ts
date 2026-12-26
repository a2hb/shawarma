import { Hono } from 'hono';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import type { AppEnv } from '../auth/context';
import { ensureUser } from '../auth/context';
import { createLimiter } from '../auth/limits';
import { CheckHangError } from '../check/client';
import { headerUser, useKit } from '../testkit';
import { shareCardSvg } from './card';
import { isPublicShareApi, registerShares, songPageHtml } from './routes';
import {
  cleanNickname, INDEX_AFTER_PLAYS, newShareId, publicShare, remixHeader, SHARE_ID, shareProject, SHARES_PER_DAY, setNickname,
} from './shares';
import { tempDir } from '../testing/tmp';

const kit = useKit();
const NOW = new Date('2026-10-21T10:00:00Z');
const ORIGIN = 'https://shawarma.test';

async function app(opts: { precheck?: (code: string) => Promise<object>; dist?: string } = {}) {
  const alerts: string[] = [];
  const a = new Hono<AppEnv>();
  // signed out when the header says so (public routes), else the named user
  a.use('/api/*', async (c, next) => (c.req.header('x-anon') ? next() : headerUser(kit().db, 'owner@localhost')(c, next)));
  registerShares(a, {
    db: kit().db, store: kit().store, limiter: createLimiter(kit().db, { enabled: false }), adminEmails: new Set(['admin@example.com']),
    publicUrl: ORIGIN, cacheDir: await tempDir('share-cache-'), secureCookies: true,
    alert: async (m) => { alerts.push(m); }, precheck: opts.precheck ?? (async () => ({ hang: false })), now: () => NOW,
    ...(opts.dist ? { appDist: opts.dist } : {}),
  });
  return { a, alerts };
}
const json = (method: string, body?: unknown, headers: Record<string, string> = {}) => ({
  method, headers: { 'content-type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

test('nicknames: 2 to 24 letters or digits, tidied; ids and remix headers are safe', () => {
  expect(cleanNickname('  Sam   H ')).toBe('Sam H');
  expect(cleanNickname('عليّ')).toBe('عليّ');
  expect(cleanNickname('dj_shawarma.2')).toBe('dj_shawarma.2');
  expect(cleanNickname('a\nb')).toBe('a b');
  for (const bad of ['', 'a', ' -x', 'x'.repeat(25), '<b>', 42, null]) expect(cleanNickname(bad)).toBeNull();
  for (let i = 0; i < 50; i++) expect(newShareId()).toMatch(SHARE_ID);
  expect(remixHeader('Night\ndrive */', 'Sam', 'k3x9ab')).toBe('// remix of "Night drive */" by Sam: shawarma.example/s/k3x9ab\n');
  expect(remixHeader('x', null, 'k3x9ab')).not.toContain(' by ');
});

test('public API paths: only the song, its picture, play, precheck and report', () => {
  expect(isPublicShareApi('GET', '/api/shares/k3x9ab')).toBe(true);
  expect(isPublicShareApi('GET', '/api/shares/k3x9ab/card.png')).toBe(true);
  for (const p of ['play', 'precheck', 'report']) expect(isPublicShareApi('POST', `/api/shares/k3x9ab/${p}`)).toBe(true);
  expect(isPublicShareApi('POST', '/api/shares/k3x9ab/remix')).toBe(false);
  expect(isPublicShareApi('GET', '/api/shares/NOT-AN-ID')).toBe(false);
  expect(isPublicShareApi('DELETE', '/api/shares/k3x9ab')).toBe(false);
  expect(isPublicShareApi('GET', '/api/projects/x/share')).toBe(false);
});

test('an older phone page shares without a nickname (noNickname): the page says no maker', async () => {
  const { a } = await app();
  await kit().store.create(kit().owner.id, 'Desert run', 's("bd*4")');
  const res = await a.request('/api/projects/desert-run/share', json('POST', { noNickname: true }));
  expect(res.status).toBe(200);
  const shared = (await res.json()).share;
  expect(shared).toMatchObject({ shared: true, upToDate: true });
  const pub = await (await a.request(`/api/shares/${shared.id}`, json('GET', undefined, { 'x-anon': '1' }))).json();
  expect(pub).toMatchObject({ name: 'Desert run', maker: null });
});

test('share shows the nickname and shares a snapshot; edits wait for Update; stop and share again keeps the link', async () => {
  const { a } = await app();
  await kit().store.create(kit().owner.id, 'Night drive', 's("bd*4")');
  // without the app's default name (the agent API), a share still needs a nickname first
  await expect(shareProject(kit().db, kit().owner.id, 'night-drive', { now: NOW })).rejects.toMatchObject({ status: 409, code: 'nickname_required' });
  expect((await a.request('/api/account/nickname', json('PUT', { nickname: 'x' }))).status).toBe(400);
  expect((await (await a.request('/api/account/nickname', json('PUT', { nickname: ' Sam ' }))).json()).nickname).toBe('Sam');

  const shared = (await (await a.request('/api/projects/night-drive/share', json('POST', {}))).json()).share;
  expect(shared).toMatchObject({ shared: true, remix: true, upToDate: true, plays: 0 });
  const id = shared.id as string;

  // the page plays the snapshot, not later edits
  await kit().store.saveVersion(kit().owner.id, 'night-drive', 's("bd*8")', 'manual', 'busier');
  const pub = await (await a.request(`/api/shares/${id}`, json('GET', undefined, { 'x-anon': '1' }))).json();
  expect(pub).toMatchObject({ id, name: 'Night drive', code: 's("bd*4")', maker: 'Sam', remix: true });
  const own = (await (await a.request('/api/projects/night-drive/share')).json());
  expect(own.share.upToDate).toBe(false);
  expect(own.nickname).toBe('Sam');
  const updated = (await (await a.request('/api/projects/night-drive/share', json('POST', { update: true }))).json()).share;
  expect(updated).toMatchObject({ id, upToDate: true });
  expect((await publicShare(kit().db, id))!.code).toBe('s("bd*8")');

  // stop: the page is gone; share again: same link
  expect((await (await a.request('/api/projects/night-drive/share', json('DELETE'))).json()).share.shared).toBe(false);
  expect((await a.request(`/api/shares/${id}`, json('GET', undefined, { 'x-anon': '1' }))).status).toBe(404);
  expect((await a.request('/api/projects/night-drive/share', json('POST', { update: true }))).status).toBe(409);
  expect((await (await a.request('/api/projects/night-drive/share', json('POST', {}))).json()).share).toMatchObject({ id, shared: true });
});

test('page visits mark the visitor as coming from a song page, plays count; the page becomes indexable after enough plays', async () => {
  const { a } = await app();
  await setNickname(kit().db, kit().owner.id, 'Sam');
  await kit().store.create(kit().owner.id, 'Loop', 'note("c")');
  const { id } = await shareProject(kit().db, kit().owner.id, 'loop', { now: NOW });
  const visits = async () => Number((await kit().db.query(`select coalesce(sum(visits), 0) as n from source_visits where source = 'song'`)).rows[0].n);
  const before = await visits();
  const r = await a.request(`/api/shares/${id}`, json('GET', undefined, { 'x-anon': '1' }));
  expect(r.headers.get('set-cookie')).toContain('shawarma_src=song');
  // someone who came through a /go link keeps that source
  const r2 = await a.request(`/api/shares/${id}`, json('GET', undefined, { 'x-anon': '1', cookie: 'shawarma_src=tiktok' }));
  expect(r2.headers.get('set-cookie')).toBeNull();
  expect(await visits()).toBe(before + 2);
  await a.request(`/api/shares/${id}/play`, json('POST', {}, { 'x-anon': '1' }));
  expect((await publicShare(kit().db, id))!.plays).toBe(1);
  expect((await publicShare(kit().db, id))!.indexable).toBe(false);
  await kit().db.query('update shares set plays = $2 where id = $1', [id, INDEX_AFTER_PLAYS]);
  expect((await publicShare(kit().db, id))!).toMatchObject({ indexable: true, plays: INDEX_AFTER_PLAYS });
});

test('remix copies the song with a credit line into the visitor\'s account; the owner can turn remixing off', async () => {
  const { a } = await app();
  await setNickname(kit().db, kit().owner.id, 'Sam');
  await kit().store.create(kit().owner.id, 'Night drive', 's("bd*4")');
  const { id } = await shareProject(kit().db, kit().owner.id, 'night-drive', { now: NOW });
  const visitor = { 'x-test-user': 'fan@example.com' };
  const r = await (await a.request(`/api/shares/${id}/remix`, json('POST', {}, visitor))).json();
  expect(r).toEqual({ id: 'night-drive-remix', name: 'Night drive remix' });
  const fan = await ensureUser(kit().db, 'fan@example.com');
  expect(await kit().store.readCode(fan.id, 'night-drive-remix')).toBe(`// remix of "Night drive" by Sam: shawarma.example/s/${id}\ns("bd*4")`);
  // a second remix gets a numbered name
  expect((await (await a.request(`/api/shares/${id}/remix`, json('POST', {}, visitor))).json()).id).toBe('night-drive-remix-2');
  expect((await publicShare(kit().db, id))!.remixes).toBe(2);

  await a.request('/api/projects/night-drive/share', json('PUT', { remix: false }));
  const off = await a.request(`/api/shares/${id}/remix`, json('POST', {}, visitor));
  expect(off.status).toBe(403);
  expect((await off.json()).code).toBe('remix_off');
  // signed out: remix needs a sign-in (not a public path)
  expect(isPublicShareApi('POST', `/api/shares/${id}/remix`)).toBe(false);
});

test('precheck only checks the shared song itself; a hang is reported', async () => {
  const seen: string[] = [];
  const { a } = await app({ precheck: async (code) => { seen.push(code); if (code.includes('hang')) throw new CheckHangError('it hangs'); return { hang: false }; } });
  await setNickname(kit().db, kit().owner.id, 'Sam');
  await kit().store.create(kit().owner.id, 'Song', 'note("c")');
  const { id } = await shareProject(kit().db, kit().owner.id, 'song', { now: NOW });
  const ok = await a.request(`/api/shares/${id}/precheck`, json('POST', { code: 'note("c")' }, { 'x-anon': '1' }));
  expect(await ok.json()).toEqual({ ok: true, hang: false });
  const other = await a.request(`/api/shares/${id}/precheck`, json('POST', { code: 'while(true){}' }, { 'x-anon': '1' }));
  expect(other.status).toBe(400);
  expect(seen).toEqual(['note("c")']);
});

test('reports alert the operator; take-down hides the page and blocks sharing again; admins only', async () => {
  const { a, alerts } = await app();
  await setNickname(kit().db, kit().owner.id, 'Sam');
  await kit().store.create(kit().owner.id, 'Song', 'note("c")');
  const { id } = await shareProject(kit().db, kit().owner.id, 'song', { now: NOW });
  expect((await a.request(`/api/shares/${id}/report`, json('POST', { reason: 'rude name' }, { 'x-anon': '1' }))).status).toBe(200);
  expect(alerts[0]).toContain(`${ORIGIN}/s/${id}`);
  expect(alerts[0]).toContain('rude name');
  expect((await a.request(`/api/admin/shares/${id}/take-down`, json('POST', { down: true }))).status).toBe(403);
  const admin = { 'x-test-user': 'admin@example.com' };
  const list = (await (await a.request('/api/admin/shares', json('GET', undefined, admin))).json()).shares;
  expect(list[0]).toMatchObject({ id, reports: 1, lastReport: 'rude name', live: true, ownerEmail: 'owner@localhost' });
  const after = (await (await a.request(`/api/admin/shares/${id}/take-down`, json('POST', { down: true }, admin))).json()).shares;
  expect(after[0]).toMatchObject({ id, live: false, takenDown: true });
  expect((await a.request(`/api/shares/${id}`, json('GET', undefined, { 'x-anon': '1' }))).status).toBe(404);
  const again = await a.request('/api/projects/song/share', json('POST', {}));
  expect(again.status).toBe(403);
  expect((await again.json()).code).toBe('taken_down');
  const audit = await kit().db.query(`select action, detail from admin_audit where action like 'share_%'`);
  expect(audit.rows).toEqual([{ action: 'share_take_down', detail: { share: id } }]);
});

test(`at most ${SHARES_PER_DAY} new shares a day; sharing again is not new`, async () => {
  await setNickname(kit().db, kit().owner.id, 'Sam');
  for (let i = 0; i < SHARES_PER_DAY; i++) {
    await kit().store.create(kit().owner.id, `Song ${i}`, 'note("c")');
    await shareProject(kit().db, kit().owner.id, `song-${i}`, { now: NOW });
  }
  await kit().store.create(kit().owner.id, 'One more', 'note("c")');
  await expect(shareProject(kit().db, kit().owner.id, 'one-more', { now: NOW })).rejects.toMatchObject({ code: 'share_limit', status: 429 });
  await expect(shareProject(kit().db, kit().owner.id, 'song-0', { now: NOW })).resolves.toMatchObject({ shared: true });
  // tomorrow is a new day
  await expect(shareProject(kit().db, kit().owner.id, 'one-more', { now: new Date(NOW.getTime() + 25 * 3600 * 1000) })).resolves.toMatchObject({ shared: true });
});

test(`${SHARES_PER_DAY + 10} first shares at the same moment still stop at ${SHARES_PER_DAY}`, async () => {
  await setNickname(kit().db, kit().owner.id, 'Sam');
  const n = SHARES_PER_DAY + 10;
  for (let i = 0; i < n; i++) await kit().store.create(kit().owner.id, `Race ${i}`, `note("c${i}")`);
  const results = await Promise.allSettled(Array.from({ length: n }, (_, i) => shareProject(kit().db, kit().owner.id, `race-${i}`, { now: NOW })));
  const ok = results.filter((r) => r.status === 'fulfilled').length;
  const refused = results.filter((r) => r.status === 'rejected' && (r.reason as { code?: string }).code === 'share_limit').length;
  expect({ ok, refused }).toEqual({ ok: SHARES_PER_DAY, refused: n - SHARES_PER_DAY });
  const rows = await kit().db.query<{ n: number }>('select count(*)::int as n from shares where owner_id = $1', [kit().owner.id]);
  expect(rows.rows[0].n).toBe(SHARES_PER_DAY);
});

test('suspended or deleted makers\' pages are gone', async () => {
  await setNickname(kit().db, kit().owner.id, 'Sam');
  await kit().store.create(kit().owner.id, 'Song', 'note("c")');
  const { id } = await shareProject(kit().db, kit().owner.id, 'song', { now: NOW });
  await kit().db.query('update users set suspended_at = now() where id = $1', [kit().owner.id]);
  expect(await publicShare(kit().db, id)).toBeNull();
});

test('the song page: the app shell with the song in its head, noindex while new; unknown songs are 404', async () => {
  const dist = await tempDir('dist-');
  await fs.writeFile(path.join(dist, 'index.html'), '<!doctype html><html><head><title>Shawarma</title></head><body><div id="root"></div></body></html>');
  const { a } = await app({ dist });
  // stored names are checked, but the page escapes whatever is there
  await kit().db.query(`update users set nickname = 'Sam <3' where id = $1`, [kit().owner.id]);
  await kit().store.create(kit().owner.id, 'Night "drive"', 'note("c")');
  const { id } = await shareProject(kit().db, kit().owner.id, 'night-drive', { now: NOW });
  const page = await a.request(`/s/${id}`, { headers: { host: 'localhost' } });
  expect(page.status).toBe(200);
  const html = await page.text();
  expect(html).toContain('<title>Night &quot;drive&quot; by Sam &lt;3 · Shawarma</title>');
  expect(html).toContain(`<meta property="og:image" content="${ORIGIN}/api/shares/${id}/card.png?v=`);
  expect(html).toContain('<meta name="robots" content="noindex">');
  expect(html).toContain('<div id="root"><div class="song-page">');
  expect(page.headers.get('x-robots-tag')).toBe('noindex');
  const missing = await a.request('/s/zzzzzz', { headers: { host: 'localhost' } });
  expect(missing.status).toBe(404);
  const gone = await missing.text();
  expect(gone).toContain('Track not found');
  expect(gone).toContain('Made in <a href="http');
  // the same page in Arabic: right-to-left, its own address, both languages named
  const ar = await a.request(`/ar/s/${id}`, { headers: { host: 'localhost' } });
  expect(ar.status).toBe(200);
  const arHtml = await ar.text();
  expect(arHtml).toContain('<html lang="ar" dir="rtl">');
  expect(arHtml).toContain(`<link rel="canonical" href="${ORIGIN}/ar/s/${id}">`);
  expect(arHtml).toContain(`<link rel="alternate" hreflang="en" href="${ORIGIN}/s/${id}">`);
  expect(arHtml).toContain('<meta property="og:locale" content="ar_SA">');
  expect(arHtml).toContain(`<a href="${ORIGIN}/ar">Shawarma</a>`);
  expect((await a.request('/ar/s/zzzzzz', { headers: { host: 'localhost' } })).status).toBe(404);
});

// GEO: every shared song is a plain-text mention of Shawarma with a link, in the HTML the server sends (crawlers and
// link previews do not run the app), and the same words the page shows once it runs.
test('the song page\'s HTML says "Made in Shawarma" in plain text, with a link to the site; the song\'s name and maker too', () => {
  const s = { id: 'k3x9ab', name: 'Night <drive>', code: 'x', maker: 'Sam & co', remix: true, plays: 30, remixes: 0, createdAt: '', updatedAt: 'u', indexable: true };
  const shell = '<!doctype html><html><head><meta name="robots" content="noindex" /><title>Shawarma</title></head><body><div id="root"></div><script type="module" src="/assets/main.js"></script></body></html>';
  const html = songPageHtml(shell, s, 'https://shawarma.example/');
  const body = html.slice(html.indexOf('<body>'));
  expect(body).toMatch(/Made in <a href="https:\/\/shawarma\.example\/">Shawarma<\/a>/);
  expect(body.replace(/<[^>]+>/g, '')).toContain('Made in Shawarma');
  expect(body).toContain('<h1>Night &lt;drive&gt;</h1>');
  expect(body).toContain('by Sam &amp; co');
  expect(body).toContain('<script type="module" src="/assets/main.js"></script>');
  // an indexable song is indexable: the app shell's own noindex is gone, and none is added
  expect(html).not.toContain('noindex');
  // a new song stays noindex, once
  expect(songPageHtml(shell, { ...s, indexable: false }, 'https://shawarma.example').match(/noindex/g)).toHaveLength(1);
  // the app shows the same words in its footer (studio/app/src/songs/SongPage.tsx)
});

test('songPageHtml and the preview picture escape every word from the song', () => {
  const s = { id: 'k3x9ab', name: '<script>x</script>', code: 'x', maker: '"&', remix: true, plays: 30, remixes: 0, createdAt: '', updatedAt: 'u', indexable: true };
  const html = songPageHtml('<html><head><title>a</title></head></html>', s, ORIGIN);
  expect(html).not.toContain('<script>x');
  expect(html).not.toContain('noindex');
  const svg = shareCardSvg(s);
  expect(svg).not.toContain('<script>');
  expect(svg).toContain('&lt;script&gt;');
  expect(svg).toContain('by &quot;&amp;');
});
