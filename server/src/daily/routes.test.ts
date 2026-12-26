// The daily track's admin view (owner only: what was decided and why, the calendar, Take down) and its public
// pages and API (only passed tracks of today or before; a day with nothing passed keeps the one before; 404 for a date
// with no track or a future date; English and Arabic; indexable; the sitemap; the markdown twin; words escaped).
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { createApp } from '../http/routes';
import { moneyReport } from '../operator/money';
import { useKit } from '../testkit';
import { DAILY_VISITOR_ID } from './machine';
import { isPublicDailyApi } from './routes';
import { nextFreeDay } from './store';

const kit = useKit();
let oidc: DevOidc;
let dist: string;
beforeAll(async () => {
  oidc = await startTestOidc();
  dist = await fs.mkdtemp(path.join(os.tmpdir(), 'daily-dist-'));
  await fs.writeFile(path.join(dist, 'index.html'), '<!doctype html><html lang="en"><head><title>Shawarma</title><meta name="robots" content="noindex"></head><body><div id="root"></div></body></html>');
  await fs.writeFile(path.join(dist, 'runtime.html'), '<!doctype html><title>runtime</title>');
});
afterAll(async () => { await oidc?.close(); });

let clock = new Date('2026-11-10T06:00:00Z');
let alerts: string[] = [];
beforeEach(() => { clock = new Date('2026-11-10T06:00:00Z'); alerts = []; });
const boot = () => createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, now: () => clock, adminEmails: ['admin@example.com'], dailyTrack: { on: false, perDay: 2, capUsd: 0.15 } },
  { appDist: dist, alert: async (m: string) => { alerts.push(m); } }));
type App = ReturnType<typeof boot>;

const CODE = 'setcpm(28)\nconst oud = note("d3 f3 a3").s("oud")\narrange([4, oud], [8, oud])';
let n = 0;
/** A candidate not decided yet (cut short by a stop), as the machine stores one. */
async function candidate(title = 'Market at dusk', request = 'calm oud and soft drums for a market at dusk') {
  const id = `c${String(++n).padStart(11, '0')}`;
  await kit().db.query(
    `insert into daily_tracks (id, request_id, request_en, request_ar, title_en, title_ar, code, shape, checks, made_on)
     values ($1, 'market-dusk', $2, 'عود هادي لسوق المغرب', $3, 'سوق المغرب', $4, '', '{"code":{"ok":true}}', '2026-11-10')`, [id, request, title, CODE]);
  return id;
}
/** As the machine passes one: the daily track of the next free day. */
async function pass(id: string) {
  const day = await nextFreeDay(kit().db, clock);
  await kit().db.query(`update daily_tracks set state = 'passed', day = $2, decided_by = 'checks', decided_at = $3 where id = $1`, [id, day, clock]);
  return day;
}
const admin = async (app: App) => (await signIn(app, { email: 'admin@example.com' })).cookie;
const post = (app: App, cookie: string, url: string, body: unknown = {}) =>
  app.request(url, { method: 'POST', headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(body) });
const getJson = async (app: App, url: string, headers: Record<string, string> = {}) => { const r = await app.request(url, { headers }); return { status: r.status, body: await r.json() }; };

test('public API paths: today\'s track, a day, play, make-own, precheck and report; nothing else', () => {
  expect(isPublicDailyApi('GET', '/api/daily')).toBe(true);
  expect(isPublicDailyApi('GET', '/api/daily/2026-11-10')).toBe(true);
  for (const p of ['play', 'make-own', 'precheck', 'report']) expect(isPublicDailyApi('POST', `/api/daily/abcdefghijk1/${p}`)).toBe(true);
  expect(isPublicDailyApi('POST', '/api/daily/abcdefghijk1/pass')).toBe(false);
  expect(isPublicDailyApi('GET', '/api/daily/not-a-date')).toBe(false);
  expect(isPublicDailyApi('GET', '/api/admin/daily')).toBe(false);
});

test('the admin view is the owner\'s only: signed out 401, another account 403', async () => {
  const app = boot();
  const id = await candidate();
  expect((await app.request('/api/admin/daily')).status).toBe(401);
  const other = (await signIn(app, { email: 'someone@example.com' })).cookie;
  expect((await app.request('/api/admin/daily', { headers: { cookie: other } })).status).toBe(403);
  await pass(id);
  expect((await post(app, other, `/api/admin/daily/${id}/take-down`, { reason: 'mine now' })).status).toBe(403);
  expect((await kit().db.query(`select state from daily_tracks where id = $1`, [id])).rows[0].state).toBe('passed');
});

test('nothing undecided is public: no page, no API answer, no sitemap line', async () => {
  const app = boot();
  await candidate();
  expect((await app.request('/api/daily')).status).toBe(404);
  expect((await app.request('/daily')).status).toBe(404);
  expect((await app.request('/daily/2026-11-10')).status).toBe(404);
  expect(await (await app.request('/daily/sitemap.xml')).text()).not.toContain('/daily/2026-11-10');
});

test('the admin view: what was decided and why, the calendar of 7 days, nothing to decide; Take down needs a reason; there is no Pass or Reject', async () => {
  const app = boot();
  const cookie = await admin(app);
  const [a, b, c, d] = [await candidate('Market at dusk'), await candidate('Lantern walk'), await candidate('Cold harbour'), await candidate('Neon arcade')];
  await pass(a);
  await pass(b);
  await kit().db.query(`update daily_tracks set state = 'rejected', reason = 'It is too quiet', decided_by = 'checks', decided_at = $2 where id = $1`, [c, clock]);
  // the routes that decided by hand are gone
  for (const what of ['pass', 'reject']) expect((await post(app, cookie, `/api/admin/daily/${d}/${what}`, { reason: 'by hand' })).status, what).toBe(404);
  const view = await getJson(app, '/api/admin/daily', { cookie });
  expect(view.status).toBe(200);
  expect(view.body).not.toHaveProperty('waiting');
  expect(view.body.calendar).toHaveLength(7);
  expect(view.body.calendar.slice(0, 3).map((x: { track: { title: string } | null }) => x.track?.title ?? null)).toEqual(['Market at dusk', 'Lantern walk', null]);
  expect(view.body.decided).toHaveLength(3);
  expect(view.body.decided.map((x: { title: string; state: string; reason: string | null }) => [x.title, x.state, x.reason])).toEqual(
    expect.arrayContaining([['Market at dusk', 'passed', null], ['Lantern walk', 'passed', null], ['Cold harbour', 'rejected', 'It is too quiet']]));
  expect(view.body.counts).toEqual({ passedNotPosted: 1, posted: 1 });
  expect(view.body.stopRule).toMatchObject({ after: 30, share: 0.01, posted: 1 });
  expect(view.body.on).toBe(false);
  // Take down: a reason is needed; only a passed track; the day stays taken
  expect((await post(app, cookie, `/api/admin/daily/${a}/take-down`, {})).status).toBe(400);
  expect((await post(app, cookie, `/api/admin/daily/${c}/take-down`, { reason: 'x y' })).status).toBe(409);
  expect((await post(app, cookie, `/api/admin/daily/nope/take-down`, { reason: 'x y' })).status).toBe(404);
  expect((await post(app, cookie, `/api/admin/daily/${a}/take-down`, { reason: 'a voice in it' })).status).toBe(200);
  expect(await nextFreeDay(kit().db, clock)).toBe('2026-11-12');
});

test('the public page: only passed tracks of today or before; a day with nothing passed keeps the one before; a future date is 404', async () => {
  const app = boot();
  const cookie = await admin(app);
  const a = await candidate('Market at dusk');
  const b = await candidate('Lantern walk', 'slow oud and hand drum for a walk at night');
  await pass(a);
  await pass(b);
  let today = await getJson(app, '/api/daily');
  expect(today.status).toBe(200);
  expect(today.body.track).toMatchObject({ id: a, day: '2026-11-10', title: { en: 'Market at dusk', ar: 'سوق المغرب' }, code: CODE, plays: 0 });
  expect(today.body.track.checks).toBeUndefined();
  // tomorrow's track is not public before tomorrow
  expect((await app.request('/api/daily/2026-11-11')).status).toBe(404);
  expect((await app.request('/daily/2026-11-11')).status).toBe(404);
  expect((await app.request(`/api/daily/${b}/play`, { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/json' }, body: '{}' })).status).toBe(404);
  // tomorrow: it is today's track, and the day before is under "Yesterday and before"
  clock = new Date('2026-11-11T00:00:01Z');
  today = await getJson(app, '/api/daily');
  expect(today.body.track.id).toBe(b);
  expect(today.body.earlier.map((e: { id: string }) => e.id)).toEqual([a]);
  // the day after, nothing passed: the page keeps the day before's track
  clock = new Date('2026-11-12T09:00:00Z');
  expect((await getJson(app, '/api/daily')).body.track.id).toBe(b);
  expect((await app.request('/api/daily/2026-11-12')).status).toBe(404);
  expect((await getJson(app, '/api/daily/2026-11-10')).body.track.id).toBe(a);
  // taken down: gone from the site, its day stays taken
  expect((await post(app, cookie, `/api/admin/daily/${b}/take-down`, { reason: 'reported' })).status).toBe(200);
  expect((await getJson(app, '/api/daily')).body.track.id).toBe(a);
  expect((await app.request('/daily/2026-11-11')).status).toBe(404);
  const c = await candidate('Cold harbour');
  expect(await pass(c)).toBe('2026-11-12');
});

test('the page is server-rendered and indexable: title, description, social tags, canonical, hreflang, structured data with no person as maker', async () => {
  const app = boot();
  const cookie = await admin(app);
  await pass(await candidate());
  for (const url of ['/daily', '/daily/2026-11-10']) {
    const r = await app.request(url);
    expect(r.status, url).toBe(200);
    expect(r.headers.get('x-robots-tag'), url).toBeNull();
    const html = await r.text();
    expect(html).not.toContain('noindex');
    expect(html).toContain('<title>Market at dusk · Daily track · Shawarma</title>');
    expect(html).toContain('<meta name="description" content="Today’s track, made by Shawarma’s machine from the request “calm oud and soft drums for a market at dusk”. Play it, then make your own.">');
    expect(html).toContain('<meta property="og:title" content="Market at dusk · Daily track · Shawarma">');
    // one canonical address for the day's track: its dated page (/daily shows the same track today, another tomorrow)
    expect(html).toContain('<link rel="canonical" href="http://localhost:5173/daily/2026-11-10">');
    expect(html).toContain('<meta property="og:url" content="http://localhost:5173/daily/2026-11-10">');
    expect(html).toContain('<link rel="alternate" hreflang="ar" href="http://localhost:5173/ar/daily/2026-11-10">');
    expect(html).toContain('<link rel="alternate" hreflang="en" href="http://localhost:5173/daily/2026-11-10">');
    // the words before the app runs: the label, the request, the main button
    expect(html).toContain('Made by Shawarma’s machine');
    expect(html).toContain('calm oud and soft drums for a market at dusk');
    expect(html).toContain('Make your own from this');
    const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1]);
    expect(ld['@type']).toBe('MusicRecording');
    expect(ld.name).toBe('Market at dusk');
    expect(JSON.stringify(ld)).not.toMatch(/"(author|byArtist|creator|composer)"/);
    expect(JSON.stringify(ld)).toContain('machine');
    // no play count that was not counted
    expect(html).not.toMatch(/\d+ plays/);
  }
  const ar = await app.request('/ar/daily');
  const arHtml = await ar.text();
  expect(ar.status).toBe(200);
  expect(arHtml).toContain('<html lang="ar" dir="rtl"');
  expect(arHtml).toContain('<title>سوق المغرب · لحن اليوم · Shawarma</title>');
  expect(arHtml).toContain('سوّاه شاورما');
  expect(arHtml).toContain('<link rel="canonical" href="http://localhost:5173/ar/daily/2026-11-10">');
});

test('a date with no track, a bad date and a future date: 404, not indexed', async () => {
  const app = boot();
  for (const url of ['/daily', '/daily/2026-11-09', '/daily/2030-01-01', '/ar/daily/2026-11-09', '/daily/2026-02-30']) {
    const r = await app.request(url);
    expect(r.status, url).toBe(404);
    expect(r.headers.get('x-robots-tag'), url).toBe('noindex');
  }
});

test('the request\'s words are escaped everywhere (page, head, structured data, markdown, sitemap)', async () => {
  const app = boot();
  const cookie = await admin(app);
  const evil = '</script><script>alert(1)</script><img src=x onerror=alert(2)> "quote" & \u2028';
  await pass(await candidate('<b>Bold</b>', evil));
  const html = await (await app.request('/daily')).text();
  expect(html).not.toContain('<script>alert(1)');
  expect(html).not.toContain('<img src=x');
  expect(html).not.toContain('<b>Bold</b>');
  expect(html).toContain('&lt;b&gt;Bold&lt;/b&gt;');
  const ld = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1];
  expect(ld).not.toContain('</script');
  expect(JSON.parse(ld).name).toBe('<b>Bold</b>');
  const md = await (await app.request('/daily.md')).text();
  expect(md).not.toContain('<script>');
});

test('the markdown twin and the sitemap of public days, in both languages', async () => {
  const app = boot();
  const cookie = await admin(app);
  await pass(await candidate());
  await pass(await candidate('Lantern walk', 'slow oud and hand drum for a walk at night'));   // tomorrow
  const md = await app.request('/daily.md');
  expect(md.status).toBe(200);
  expect(md.headers.get('content-type')).toContain('text/markdown');
  const text = await md.text();
  expect(text).toContain('# Market at dusk');
  expect(text).toContain('calm oud and soft drums for a market at dusk');
  expect(text).toContain('Made by Shawarma’s machine');
  expect((await app.request('/daily/2026-11-10.md')).status).toBe(200);
  expect((await app.request('/ar/daily/2026-11-10.md')).status).toBe(200);
  expect((await app.request('/daily/2026-11-11.md')).status).toBe(404);
  const map = await app.request('/daily/sitemap.xml');
  expect(map.status).toBe(200);
  expect(map.headers.get('content-type')).toContain('xml');
  const xml = await map.text();
  expect(xml).toContain('<loc>http://localhost:5173/daily</loc>');
  expect(xml).toContain('<loc>http://localhost:5173/daily/2026-11-10</loc>');
  expect(xml).toContain('hreflang="ar" href="http://localhost:5173/ar/daily/2026-11-10"');
  expect(xml).not.toContain('2026-11-11');
});

test('plays and "Make your own" count once per visitor a day; a report reaches the operator', async () => {
  const app = boot();
  const cookie = await admin(app);
  const id = await candidate();
  await pass(id);
  const pub = (p: string, ip: string, body: unknown = {}) => app.request(`/api/daily/${id}/${p}`, { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(body) });
  for (let i = 0; i < 3; i++) expect((await pub('play', '1.1.1.1')).status).toBe(200);
  await pub('play', '2.2.2.2');
  await pub('make-own', '1.1.1.1');
  await pub('make-own', '1.1.1.1');
  const row = (await kit().db.query('select plays, make_own from daily_tracks where id = $1', [id])).rows[0];
  expect(row.make_own).toBe(1);
  expect(row.plays).toBeGreaterThanOrEqual(1);
  expect(row.plays).toBeLessThanOrEqual(2);
  expect((await pub('report', '3.3.3.3', { reason: 'too loud' })).status).toBe(200);
  expect(alerts.join('\n')).toMatch(/daily track reported: http:\/\/localhost:5173\/daily\/2026-11-10 \(too loud\)/);
  expect((await kit().db.query('select reports from daily_tracks where id = $1', [id])).rows[0].reports).toBe(1);
  // a track that is not public cannot be played or reported
  const waiting = await candidate('Cold harbour');
  expect((await app.request(`/api/daily/${waiting}/play`, { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/json' }, body: '{}' })).status).toBe(404);
  expect((await app.request(`/api/daily/${waiting}/report`, { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/json' }, body: '{"reason":"x"}' })).status).toBe(404);
});

test('the precheck checks only the public track\'s own code', async () => {
  const app = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, now: () => clock, adminEmails: ['admin@example.com'] },
    { appDist: dist, precheck: async () => ({ hang: false }) }));
  const cookie = (await signIn(app, { email: 'admin@example.com' })).cookie;
  const id = await candidate();
  await pass(id);
  const pre = (code: string) => app.request(`/api/daily/${id}/precheck`, { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
  expect((await pre(CODE)).status).toBe(200);
  expect((await pre('s("bd")')).status).toBe(400);
  // the admin's Play: any track's own code, owner only
  const waiting = await candidate('Cold harbour');
  const gate = (code: string, c = cookie) => app.request(`/api/admin/daily/${waiting}/precheck`, { method: 'POST', headers: { cookie: c, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
  expect((await gate(CODE)).status).toBe(200);
  expect((await gate('s("bd")')).status).toBe(400);
  expect((await gate(CODE, (await signIn(app, { email: 'x@example.com' })).cookie)).status).toBe(403);
  expect((await app.request(`/api/daily/${waiting}/precheck`, { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ code: CODE }) })).status).toBe(404);
});

test('Admin Money shows the daily track machine\'s spend on its own line', async () => {
  const at = new Date(Date.now() - 60_000);
  await kit().db.query(`insert into usage_events (visitor_id, model, input_tokens, output_tokens, cost_usd, created_at, audience) values ($1, 'claude-haiku-5-5', 1, 1, 0.02, $2, 'machine'), ('comeback-mail', 'claude-haiku-5-5', 1, 1, 0.05, $2, 'machine')`, [DAILY_VISITOR_ID, at]);
  const m = await moneyReport(kit().db, { globalCapUsd: 50, trialCapUsd: 3, tasteCapUsd: 1 }, new Date(), 100, new Set());
  expect(m.today.byAudience.machine).toBeCloseTo(0.07, 6);
  expect(m.machines.today.daily).toBeCloseTo(0.02, 6);
  expect(m.machines.today.comeback).toBeCloseTo(0.05, 6);
  expect(m.machines.month.daily).toBeCloseTo(0.02, 6);
});

test('Arabic mode: the public track carries only its picks (never the note check), and "Make your own" keeps them', async () => {
  const app = boot();
  const cookie = await admin(app);
  const id = await candidate();
  const card = { picks: { maqam: 'bayati', rhythm: 'maqsum', lead: 'oud' }, used: { lead: true, rhythm: true }, check: { notes: 30, outside: [4], complete: true } };
  await kit().db.query(`update daily_tracks set checks = checks || jsonb_build_object('arabic', $2::jsonb) where id = $1`, [id, JSON.stringify(card)]);
  await pass(id);
  // the admin sees the check
  const gate = await getJson(app, '/api/admin/daily', { cookie });
  expect(JSON.stringify(gate.body)).toContain('"outside":[4]');
  const today = await getJson(app, '/api/daily');
  expect(today.body.track.arabic).toEqual(card.picks);
  expect(JSON.stringify(today.body)).not.toContain('outside');
  const html = await (await app.request('/daily')).text();
  expect(html).toContain('?ask=calm%20oud%20and%20soft%20drums%20for%20a%20market%20at%20dusk&amp;arabic=bayati%2Cmaqsum%2Coud');
  // a plain track: the address has the words only
  const plain = await candidate('Rain on the roof', 'soft piano and rain for study');
  await pass(plain);
  clock = new Date('2026-11-11T06:00:00Z');
  const next = await getJson(app, '/api/daily');
  expect(next.body.track.id).toBe(plain);
  expect(next.body.track.arabic).toBeUndefined();
  expect(await (await app.request('/daily')).text()).not.toContain('arabic=');
});

test('an address that is not a real day is a 404 on every /daily route (page, markdown, API), never a 500', async () => {
  const app = boot();
  for (const bad of ['anything', '2026-13-01', '2026-02-30', '0000-00-00', '9999-99-99', 'x'.repeat(40)]) {
    for (const url of [`/daily/${bad}`, `/ar/daily/${bad}`, `/daily/${bad}.md`, `/ar/daily/${bad}.md`]) {
      const r = await app.request(url);
      expect(r.status, url).toBe(404);
      expect(r.headers.get('x-robots-tag'), url).toBe('noindex');
    }
  }
  for (const bad of ['2026-13-01', '2026-02-30', '0000-00-00']) expect((await app.request(`/api/daily/${bad}`)).status, bad).toBe(404);
  // not a date at all: not a daily address (the API's usual answer for an unknown path), never a 500
  expect((await app.request('/api/daily/anything')).status).not.toBe(500);
});

test('where the site links to the daily page: once a track is public, the site\'s answer says so, the empty library index points to it, and a day\'s 404 points to today\'s', async () => {
  const app = boot();
  const cookie = await admin(app);
  // nothing public yet: the 404 of /daily points home, never to itself
  const before = await (await app.request('/daily')).text();
  expect(before).not.toMatch(/href="[^"]*\/daily"/);
  await pass(await candidate());
  const fresh = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, now: () => clock, adminEmails: ['admin@example.com'], dailyTrack: { on: false, perDay: 2, capUsd: 0.15 } }, { appDist: dist }));
  expect(await (await fresh.request('/api/site/machines')).json()).toEqual({ daily: true, library: false });
  expect(await (await fresh.request('/library')).text()).toContain('/daily"');
  const other = await fresh.request('/daily/2026-11-01');
  expect(other.status).toBe(404);
  expect(await other.text()).toMatch(/href="[^"]*\/daily"/);
});
