import { Hono } from 'hono';
import { expect, test } from 'vitest';
import type { AppEnv } from '../auth/context';
import { ensureUser } from '../auth/context';
import { useKit } from '../testkit';
import { onSignIn } from './routes';
import { cleanSource, NEW_SOURCES_PER_DAY, registerSourceLinks, SOURCE_REPORT_LIMIT, sourceReport, SOURCE_COOKIE } from './sources';

const kit = useKit();
const NOW = new Date('2026-10-19T18:00:00Z');

function app(rate: { limit: number; windowSec: number } | null = null) {
  const a = new Hono<AppEnv>();
  registerSourceLinks(a, { db: kit().db, secureCookies: true, now: () => NOW, rate });
  return a;
}
const visits = async (source: string) => (await kit().db.query<{ visits: number }>('select visits from source_visits where source = $1', [source])).rows[0]?.visits ?? 0;

test('cleanSource keeps short lower-case names only', () => {
  expect(cleanSource('TikTok')).toBe('tiktok');
  expect(cleanSource('reddit-livecoding')).toBe('reddit-livecoding');
  for (const bad of ['', '-x', 'a b', 'x'.repeat(25), '<script>', null, undefined]) expect(cleanSource(bad)).toBeNull();
});

test('/go/<source> counts the visit, sets a 30-day cookie and goes home with ?from=<source>; a bad source just goes home', async () => {
  const r1 = await app().request('/go/tiktok');
  expect(r1.status).toBe(302);
  expect(r1.headers.get('location')).toBe('/?from=tiktok');
  const cookie = r1.headers.get('set-cookie')!;
  expect(cookie).toContain(`${SOURCE_COOKIE}=tiktok`);
  expect(cookie).toMatch(/Max-Age=2592000/);
  expect(cookie).toMatch(/HttpOnly/);
  expect((await app().request('/go/TikTok')).headers.get('location')).toBe('/?from=tiktok');
  const bad = await app().request('/go/no%20way');
  expect(bad.headers.get('location')).toBe('/');
  expect(bad.headers.get('set-cookie')).toBeNull();
  const rows = (await kit().db.query(`select source, visits from source_visits where source = 'tiktok'`)).rows;
  expect(rows).toEqual([{ source: 'tiktok', visits: 2 }]);
  expect((await kit().db.query(`select 1 from source_visits where source like 'no%'`)).rowCount).toBe(0);
});

test('a sign-up through a source link keeps the source; the report counts visits and sign-ups per source', async () => {
  await app().request('/go/youtube');
  const u = await ensureUser(kit().db, 'new@example.com');
  await onSignIn(kit().db, () => NOW)({ id: u.id, email: u.email, name: null, avatarUrl: null }, { source: 'youtube' });
  // a later sign-in through another link does not change where they came from
  await onSignIn(kit().db, () => NOW)({ id: u.id, email: u.email, name: null, avatarUrl: null }, { source: 'reddit' });
  const row = (await kit().db.query('select signup_source from users where id = $1', [u.id])).rows[0];
  expect(row.signup_source).toBe('youtube');
  const meta = (await kit().db.query(`select meta from funnel_events where user_id = $1 and kind = 'signup'`, [u.id])).rows[0].meta;
  expect(meta).toEqual({ source: 'youtube' });
  expect((await sourceReport(kit().db, 30, NOW)).find((x) => x.source === 'youtube')).toEqual({ source: 'youtube', visits: 1, signups: 1 });
});

test('/ar/go/<source> is the same link for the Arabic site: counted, and home in Arabic', async () => {
  const r = await app().request('/ar/go/snapchat');
  expect(r.status).toBe(302);
  expect(r.headers.get('location')).toBe('/ar?from=snapchat');
  expect(r.headers.get('set-cookie')).toContain(`${SOURCE_COOKIE}=snapchat`);
  expect((await app().request('/ar/go/no%20way')).headers.get('location')).toBe('/ar');
  expect((await kit().db.query(`select visits from source_visits where source = 'snapchat'`)).rows).toEqual([{ visits: 1 }]);
});

// /go/<source> is open to anyone, signed out. The home page's own steps (try-*, demo-*) live in the same table, so a
// /go link must never count them; one IP counts only so many visits; and only so many new names a day.
test('/go/try-* and /go/demo-* go home but never add to the home page steps', async () => {
  for (const p of ['/go/try-keep', '/go/demo-play', '/ar/go/try-made']) {
    const r = await app().request(p);
    expect(r.status).toBe(302);
    expect(r.headers.get('set-cookie')).toBeNull();
  }
  expect((await app().request('/go/try-keep')).headers.get('location')).toBe('/');
  expect((await kit().db.query(`select 1 from source_visits`)).rowCount).toBe(0);
});

test('one IP counts at most the rate limit of visits; past it the link still works but is not counted', async () => {
  const a = app({ limit: 3, windowSec: 600 });
  for (let i = 0; i < 5; i++) {
    const r = await a.request('/go/tiktok');
    expect(r.headers.get('location')).toBe('/?from=tiktok');
    expect(r.headers.get('set-cookie')).toContain(`${SOURCE_COOKIE}=tiktok`);
  }
  expect(await visits('tiktok')).toBe(3);
});

test('only NEW_SOURCES_PER_DAY names not seen before are counted a day; known names still count', async () => {
  const db = kit().db;
  await db.query(`insert into source_visits (source, day, visits) values ('tiktok', '2026-10-01', 4)`);
  for (let i = 0; i < NEW_SOURCES_PER_DAY; i++) await app().request(`/go/x${i}`);
  await app().request('/go/one-too-many');
  await app().request('/go/tiktok');
  expect(await visits('one-too-many')).toBe(0);
  expect((await db.query(`select sum(visits)::int as n from source_visits where source = 'tiktok'`)).rows[0].n).toBe(5);
  expect((await db.query(`select count(distinct source)::int as n from source_visits where source like 'x%'`)).rows[0].n).toBe(NEW_SOURCES_PER_DAY);
});

test('the source report is capped to the most visited names', async () => {
  const db = kit().db;
  for (let i = 0; i < SOURCE_REPORT_LIMIT + 5; i++) await db.query(`insert into source_visits (source, day, visits) values ($1, $2::date, $3)`, [`s${i}`, NOW.toISOString().slice(0, 10), i + 1]);
  const r = await sourceReport(db, 30, NOW);
  expect(r).toHaveLength(SOURCE_REPORT_LIMIT);
  expect(r[0].source).toBe(`s${SOURCE_REPORT_LIMIT + 4}`);
});
