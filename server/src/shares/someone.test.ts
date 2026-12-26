// "A track for someone", the server's side: the shared track's one line above its title ("Made for a friend ·
// Graduation") is two enum values on the share (migration 075), set by the owner after sharing, refused when not on
// the lists, drawn escaped on the page, and read by the public page's API. And the start card's room check: whether
// a new track can be made now, asked BEFORE the three questions (the project limit's own words).
import { Hono } from 'hono';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { ensureUser, type AppEnv } from '../auth/context';
import { createLimiter } from '../auth/limits';
import { headerUser, useKit } from '../testkit';
import { registerShares, songPageBody, songPageHtml } from './routes';
import { publicShare, setNickname, shareProject, stopSharing } from './shares';
import { tempDir } from '../testing/tmp';

const kit = useKit();
const NOW = new Date('2026-11-10T10:00:00Z');
const ORIGIN = 'https://shawarma.test';
const SHELL = '<!doctype html><html><head><meta charset="utf-8"><title>Shawarma</title></head><body><div id="root"></div></body></html>';

async function app(dist?: string) {
  const a = new Hono<AppEnv>();
  a.use('/api/*', async (c, next) => (c.req.header('x-anon') ? next() : headerUser(kit().db, 'owner@localhost')(c, next)));
  registerShares(a, {
    db: kit().db, store: kit().store, limiter: createLimiter(kit().db, { enabled: false }),
    adminEmails: new Set(), publicUrl: ORIGIN, cacheDir: await tempDir('share-cache-'), secureCookies: true,
    alert: async () => {}, precheck: async () => ({ hang: false }), now: () => NOW, ...(dist ? { appDist: dist } : {}),
  });
  return a;
}
const json = (method: string, body?: unknown, headers: Record<string, string> = {}) => ({
  method, headers: { 'content-type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const anon = { 'x-anon': '1' };
async function shared(name: string) {
  await setNickname(kit().db, kit().owner.id, 'Quiet Fox 27').catch(() => {});
  const p = await kit().store.create(kit().owner.id, name, 'note("c")');
  const s = await shareProject(kit().db, kit().owner.id, p.id, { now: NOW });
  return { slug: p.id, id: s.id };
}
const stored = async (id: string) => (await kit().db.query('select for_occasion, for_relation from shares where id = $1', [id])).rows[0];

test('the owner sets the line after sharing; the public API and the page carry it', async () => {
  const a = await app();
  const { slug, id } = await shared('Graduation day');
  // before: no line anywhere
  expect((await (await a.request(`/api/shares/${id}`, json('GET', undefined, anon))).json()).for).toBeUndefined();

  const r = await a.request(`/api/projects/${slug}/share/for`, json('PUT', { occasion: 'graduation', relation: 'friend' }));
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ for: { occasion: 'graduation', relation: 'friend' } });
  expect(await stored(id)).toEqual({ for_occasion: 'graduation', for_relation: 'friend' });

  const page = await (await a.request(`/api/shares/${id}`, json('GET', undefined, anon))).json();
  expect(page.for).toEqual({ occasion: 'graduation', relation: 'friend' });
  expect((await publicShare(kit().db, id, NOW))?.for).toEqual({ occasion: 'graduation', relation: 'friend' });

  // the page before the app runs: the line above the title, in the page's language
  const s = (await publicShare(kit().db, id, NOW))!;
  expect(songPageBody(s, ORIGIN, 'en')).toContain('<p class="song-for">Made for a friend · Graduation</p><div class="song-head">');
  expect(songPageBody(s, ORIGIN, 'ar')).toContain('<p class="song-for">لحن لصديق · تخرّج</p>');
  // user share pages stay out of search engines while new (as any other)
  expect(songPageHtml(SHELL, s, ORIGIN)).toContain('<meta name="robots" content="noindex">');
});

// A plain share with the same plays and days is indexable, as before.
test('a track for someone stays out of search engines for good: the X-Robots-Tag header and the robots meta tag', async () => {
  const dist = await tempDir('dist-');
  await fs.writeFile(path.join(dist, 'index.html'), SHELL);
  const a = await app(dist);
  const forSomeone = await shared('Mum birthday');
  const plain = await shared('Plain track');
  expect((await a.request(`/api/projects/${forSomeone.slug}/share/for`, json('PUT', { occasion: 'birthday', relation: 'mum' }))).status).toBe(200);
  // old enough and played enough to be indexable by the share rule
  await kit().db.query(`update shares set plays = 1000, created_at = '2026-01-01T00:00:00Z' where id in ($1, $2)`, [forSomeone.id, plain.id]);
  for (const at of [`/s/${forSomeone.id}`, `/ar/s/${forSomeone.id}`]) {
    const r = await a.request(at, { headers: { host: 'localhost' } });
    expect(r.status).toBe(200);
    expect(r.headers.get('x-robots-tag')).toBe('noindex');
    const html = await r.text();
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).toMatch(/Made for my mum · Birthday|لحن لأمي/);
  }
  expect((await publicShare(kit().db, forSomeone.id, NOW))?.indexable).toBe(false);
  // the control: the same plays and days, no line
  const r = await a.request(`/s/${plain.id}`, { headers: { host: 'localhost' } });
  expect(r.headers.get('x-robots-tag')).toBeNull();
  expect(await r.text()).not.toContain('<meta name="robots" content="noindex">');
});

test('anything not on the lists is refused and nothing is stored: a name, markup, another occasion, extra fields', async () => {
  const a = await app();
  const { slug, id } = await shared('Eid morning');
  const bad: unknown[] = [
    { occasion: 'wedding', relation: 'friend' },
    { occasion: 'eid', relation: 'Sara' },
    { occasion: 'eid', relation: '<script>alert(1)</script>' },
    { occasion: 'Made for <b>you</b>', relation: 'friend' },
    { occasion: 'eid' },
    { relation: 'mum' },
    { occasion: 'eid', relation: 'mum', line: 'Made for Sara' },
    { occasion: ['eid'], relation: 'mum' },
    { occasion: null, relation: null },
    'eid',
  ];
  for (const body of bad) {
    const r = await a.request(`/api/projects/${slug}/share/for`, json('PUT', body));
    expect(r.status, JSON.stringify(body)).toBe(400);
  }
  expect(await stored(id)).toEqual({ for_occasion: null, for_relation: null });
  // the database refuses a value off the list too (a second guard, under the route's)
  await expect(kit().db.query(`update shares set for_occasion = 'wedding', for_relation = 'friend' where id = $1`, [id])).rejects.toThrow();
  await expect(kit().db.query(`update shares set for_occasion = 'eid', for_relation = null where id = $1`, [id])).rejects.toThrow();
});

test('only a shared track of the owner gets a line: not shared 409, another person\'s 404', async () => {
  const a = await app();
  const p = await kit().store.create(kit().owner.id, 'Not shared', 'note("c")');
  expect((await a.request(`/api/projects/${p.id}/share/for`, json('PUT', { occasion: 'eid', relation: 'mum' }))).status).toBe(409);
  const { slug, id } = await shared('Mine');
  await stopSharing(kit().db, kit().owner.id, slug, NOW);
  expect((await a.request(`/api/projects/${slug}/share/for`, json('PUT', { occasion: 'eid', relation: 'mum' }))).status).toBe(409);
  // another account cannot reach the owner's project by its id
  await ensureUser(kit().db, 'other@localhost');
  const other = await a.request(`/api/projects/${slug}/share/for`, json('PUT', { occasion: 'eid', relation: 'mum' }, { 'x-test-user': 'other@localhost' }));
  expect(other.status).toBe(404);
  expect(await stored(id)).toEqual({ for_occasion: null, for_relation: null });
  // signed out: the route is not public
  expect((await a.request(`/api/projects/${slug}/share/for`, json('PUT', { occasion: 'eid', relation: 'mum' }, anon))).status).toBeGreaterThanOrEqual(400);
});

test('the line stays with the share: an update and a share again after Stop sharing keep it', async () => {
  const a = await app();
  const { slug, id } = await shared('Happy birthday');
  await a.request(`/api/projects/${slug}/share/for`, json('PUT', { occasion: 'birthday', relation: 'mum' }));
  await shareProject(kit().db, kit().owner.id, slug, { update: true, now: NOW });
  expect((await publicShare(kit().db, id, NOW))?.for).toEqual({ occasion: 'birthday', relation: 'mum' });
  await stopSharing(kit().db, kit().owner.id, slug, NOW);
  expect(await publicShare(kit().db, id, NOW)).toBeNull();
  await shareProject(kit().db, kit().owner.id, slug, { now: NOW });
  expect((await publicShare(kit().db, id, NOW))?.for).toEqual({ occasion: 'birthday', relation: 'mum' });
});

test('the page draws the line as text only, from the fixed words; a stored value off the lists draws nothing', () => {
  const base = { id: 'k3x9ab', name: '<img src=x onerror=alert(1)>', code: 'x', maker: 'Fox', remix: true, plays: 0, remixes: 0, createdAt: '', updatedAt: 'u', indexable: false };
  const html = songPageBody({ ...base, for: { occasion: 'friend', relation: 'sister' } }, ORIGIN, 'en');
  expect(html).toContain('<p class="song-for">Made for my sister</p>');
  expect(html).not.toContain('<img');
  // a value that is not on the lists (cannot be stored, but the page does not trust its input either)
  const forged = songPageBody({ ...base, for: { occasion: '<b>x</b>', relation: 'friend' } as never }, ORIGIN, 'en');
  expect(forged).not.toContain('song-for');
  expect(forged).not.toContain('<b>x</b>');
  expect(songPageBody({ ...base }, ORIGIN, 'en')).not.toContain('song-for');
});

test('room: a new track can be made now, or the plan\'s limit in its own words, before any question', async () => {
  const a = await app();
  const room = async () => (await a.request('/api/someone/room', json('GET'))).json();
  expect(await room()).toEqual({ ok: true });
  // Free keeps 3 tracks of its own
  for (const n of ['One', 'Two', 'Three']) await kit().store.create(kit().owner.id, n, 'note("c")');
  const full = await room();
  expect(full).toMatchObject({ ok: false, code: 'project_limit', canUpgrade: true });
  expect(full.error).toMatch(/You have 3 projects, the most on the Free plan/);
  expect((await a.request('/api/someone/room', json('GET', undefined, anon))).status).toBeGreaterThanOrEqual(400);
});
