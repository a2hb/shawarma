// The library pages' and the loop packs' publishing (by itself when complete), the owner's Take down, Take off and Put
// back, and their public pages, API, markdown twins, sitemap and zip: only what is published is ever served; anything else
// answers 404 with noindex; the page's words come from the repo only; the zip holds the 8 WAVs with safe names.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { LIBRARY_PAGES, TERMS_LOOP_LINE, TERMS_USE_LINE, themeOf } from '@shawarma/shared';
import type { DevOidc } from '../auth/devOidc';
import { hostedTestDeps, ORIGIN, signIn, startTestOidc } from '../auth/testing';
import { createApp } from '../http/routes';
import { moneyReport } from '../operator/money';
import { useKit } from '../testkit';
import { loopFileKey, runMachine } from './machine';
import { isPublicLibraryApi, ZIP_IP_RULE } from './routes';
import { readZip } from './zip';
import { parseVapidKeys, generateVapidKeys } from '../push/webpush';

const kit = useKit();
let oidc: DevOidc;
let dist: string;
beforeAll(async () => {
  oidc = await startTestOidc();
  dist = await fs.mkdtemp(path.join(os.tmpdir(), 'library-dist-'));
  await fs.writeFile(path.join(dist, 'index.html'), '<!doctype html><html lang="en"><head><title>Shawarma</title><meta name="robots" content="noindex"></head><body><div id="root"></div></body></html>');
  await fs.writeFile(path.join(dist, 'runtime.html'), '<!doctype html><title>runtime</title>');
});
afterAll(async () => { await oidc?.close(); });

const clock = new Date('2026-11-10T06:00:00Z');
const OFF = { on: false, perDay: 2, capUsd: 0.15 };
const boot = (limits = false) => createApp(hostedTestDeps(kit(), oidc.url, { rateRules: limits ? undefined : null, now: () => clock, adminEmails: ['admin@example.com'], dailyTrack: OFF, library: OFF, loopPack: OFF },
  { appDist: dist }));
type App = ReturnType<typeof boot>;
const PAGE = LIBRARY_PAGES[0];
const OTHER = LIBRARY_PAGES[1];
let n = 0;
beforeEach(() => { n = 0; });

/** A candidate as the machine stores one (not decided yet unless `state` says otherwise). */
async function candidate(kind: 'library' | 'loop', target: string, slot: number, state = 'waiting', title?: string) {
  const id = `${kind === 'library' ? 'l' : 'p'}${String(++n).padStart(11, '0')}`;
  const words = kind === 'library' ? libraryPage(target).words : null;
  const theme = kind === 'loop' ? themeOf(target) : null;
  const en = words ? words.en.tracks[slot] : theme!.words.en.loops[slot];
  const ar = words ? words.ar.tracks[slot] : theme!.words.ar.loops[slot];
  let fileKey: string | null = null;
  let bytes: number | null = null;
  if (kind === 'loop') {
    // a tiny real WAV (header and 4 silent stereo 24-bit frames)
    const wav = Buffer.alloc(44 + 24);
    wav.write('RIFF', 0); wav.writeUInt32LE(36 + 24, 4); wav.write('WAVE', 8); wav.write('fmt ', 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22);
    wav.writeUInt32LE(48000, 24); wav.writeUInt32LE(48000 * 6, 28); wav.writeUInt16LE(6, 32); wav.writeUInt16LE(24, 34); wav.write('data', 36); wav.writeUInt32LE(24, 40);
    fileKey = loopFileKey(id);
    await kit().files.put(fileKey, wav);
    bytes = wav.length;
  }
  await kit().db.query(
    `insert into machine_tracks (id, kind, target, slot, request_en, request_ar, title_en, title_ar, code, shape, checks, made_on, state, decided_at, file_key, file_bytes, bpm, seconds)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, '', '{"code":{"ok":true}}', '2026-11-10', $10, case when $10 = 'waiting' then null else now() end, $11, $12, 96, 10)`,
    [id, kind, target, slot, en.request, ar.request, title ?? en.name, ar.name, `setcpm(24)\ns("bd sd").bank("808") // ${id}`, state, fileKey, bytes]);
  return id;
}
const libraryPage = (id: string) => LIBRARY_PAGES.find((p) => p.id === id)!;
/** The machine's own publishing, as at the end of a run that made nothing new. */
const publish = (kind: 'library' | 'loop') => runMachine({
  db: kit().db, files: kit().files, kind, config: { on: true, perDay: 1, capUsd: 0.15 }, now: () => clock, make: async () => ({ code: null, costUsd: 0, why: 'nothing made' }),
  listen: async () => { throw new Error('nothing to hear'); }, renderLoop: async () => { throw new Error('nothing to hear'); }, inspect: async () => { throw new Error('nothing to check'); },
  pack: { publicUrl: 'http://localhost:5173', useLine: `${TERMS_USE_LINE.en.text} ${TERMS_LOOP_LINE.en}` },
});
const admin = async (app: App) => (await signIn(app, { email: 'admin@example.com' })).cookie;
const post = (app: App, cookie: string, url: string, body: unknown = {}) =>
  app.request(url, { method: 'POST', headers: { cookie, ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('public API paths: the index, a page, a pack, play, make-own and precheck; nothing else', () => {
  expect(isPublicLibraryApi('GET', '/api/library')).toBe(true);
  expect(isPublicLibraryApi('GET', `/api/library/${PAGE.id}`)).toBe(true);
  expect(isPublicLibraryApi('GET', '/api/loops/2026-11')).toBe(true);
  for (const p of ['play', 'make-own', 'precheck']) expect(isPublicLibraryApi('POST', `/api/library/tracks/abcdefghijk1/${p}`)).toBe(true);
  expect(isPublicLibraryApi('POST', '/api/library/tracks/abcdefghijk1/pass')).toBe(false);
  expect(isPublicLibraryApi('GET', '/api/admin/library')).toBe(false);
  expect(isPublicLibraryApi('POST', `/api/admin/library/pages/${PAGE.id}/publish`)).toBe(false);
});

test('the admin view and the machines room are the owner\'s only: signed out 401, another account 403', async () => {
  const app = boot();
  const id = await candidate('library', PAGE.id, 0, 'passed');
  for (const url of ['/api/admin/library', '/api/admin/machines']) {
    expect((await app.request(url)).status).toBe(401);
    const other = (await signIn(app, { email: 'someone@example.com' })).cookie;
    expect((await app.request(url, { headers: { cookie: other } })).status).toBe(403);
  }
  const other = (await signIn(app, { email: 'someone@example.com' })).cookie;
  expect((await post(app, other, `/api/admin/library/tracks/${id}/take-down`, { reason: 'mine now' })).status).toBe(403);
  expect((await post(app, other, `/api/admin/library/pages/${PAGE.id}/publish`)).status).toBe(403);
  expect((await kit().db.query('select state from machine_tracks where id = $1', [id])).rows[0].state).toBe('passed');
});

test('a page is published by itself with its 3rd passed track; before that every address is 404 noindex; there is no Pass or Reject', async () => {
  const app = boot();
  const cookie = await admin(app);
  const ids = [await candidate('library', PAGE.id, 0, 'passed'), await candidate('library', PAGE.id, 1, 'passed')];
  const closed = async () => {
    for (const url of [`/library/${PAGE.id}`, `/ar/library/${PAGE.id}`, `/library/${PAGE.id}.md`]) {
      const r = await app.request(url);
      expect(r.status, url).toBe(404);
      expect(r.headers.get('x-robots-tag'), url).toBe('noindex');
    }
    expect((await app.request(`/api/library/${PAGE.id}`)).status).toBe(404);
    expect(await (await app.request('/library/sitemap.xml')).text()).not.toContain(PAGE.id);
  };
  await closed();
  // the routes that decided by hand are gone
  for (const what of ['pass', 'reject']) expect((await post(app, cookie, `/api/admin/library/tracks/${ids[0]}/${what}`, { reason: 'by hand' })).status, what).toBe(404);
  // two passed: not published
  await publish('library');
  await closed();
  // never published: nothing to put back
  const early = await post(app, cookie, `/api/admin/library/pages/${PAGE.id}/publish`);
  expect(early.status).toBe(409);
  expect((await early.json()).code).toBe('not_off');
  ids.push(await candidate('library', PAGE.id, 2, 'passed'));
  await publish('library');
  const pub = await app.request('/api/admin/library', { headers: { cookie } });
  expect(pub.status).toBe(200);
  const report = await pub.json();
  expect(report.library.pages.find((p: { id: string }) => p.id === PAGE.id)).toMatchObject({ published: true, passed: 3, canPutBack: false });

  const api = await (await app.request(`/api/library/${PAGE.id}`)).json();
  expect(api.tracks.map((x: { slot: number }) => x.slot)).toEqual([0, 1, 2]);
  expect(api.tracks[0]).toMatchObject({ title: { en: PAGE.words.en.tracks[0].name, ar: PAGE.words.ar.tracks[0].name }, request: { en: PAGE.words.en.tracks[0].request } });
  expect(api.tracks[0]).not.toHaveProperty('checks');
  expect(api.tracks[0]).not.toHaveProperty('costUsd');

  const page = await app.request(`/library/${PAGE.id}`);
  expect(page.status).toBe(200);
  expect(page.headers.get('x-robots-tag')).toBeNull();
  const html = await page.text();
  expect(html).not.toContain('content="noindex"');
  expect(html).toContain(`<title>${PAGE.words.en.title} · Shawarma</title>`);
  expect(html).toContain(`<link rel="canonical" href="http://localhost:5173/library/${PAGE.id}">`);
  expect(html).toContain(`hreflang="ar" href="http://localhost:5173/ar/library/${PAGE.id}"`);
  expect(html).toContain('"@type":"CollectionPage"');
  expect(html).not.toMatch(/"(author|byArtist|creator)"/);
  expect(html).toContain('Made by Shawarma’s machine');
  expect(html).toContain(`?ask=${encodeURIComponent(PAGE.words.en.tracks[0].request)}`);
  const ar = await (await app.request(`/ar/library/${PAGE.id}`)).text();
  expect(ar).toContain('<html lang="ar" dir="rtl">');
  expect(ar).toContain(PAGE.words.ar.title);
  expect(ar).toContain('سوّاه شاورما');
  const mdText = await (await app.request(`/library/${PAGE.id}.md`)).text();
  expect(mdText).toContain(`# ${PAGE.words.en.title}`);
  const map = await (await app.request('/library/sitemap.xml')).text();
  expect(map).toContain(`<loc>http://localhost:5173/library/${PAGE.id}</loc>`);
  expect(map).toContain('<loc>http://localhost:5173/library</loc>');
  expect(map).not.toContain(OTHER.id);
  // the index lists published pages only
  expect((await (await app.request('/api/library')).json()).pages.map((p: { id: string }) => p.id)).toEqual([PAGE.id]);
  const index = await (await app.request('/library')).text();
  expect(index).toContain(PAGE.words.en.title);
  expect(index).not.toContain(OTHER.words.en.title);

  // a take-down below the floor takes the page off again (never thin); Unpublish needs a reason
  expect((await post(app, cookie, `/api/admin/library/tracks/${ids[0]}/take-down`, { reason: 'a report' })).status).toBe(200);
  expect((await app.request(`/library/${PAGE.id}`)).status).toBe(404);
  expect(await (await app.request('/library/sitemap.xml')).text()).not.toContain(PAGE.id);
});

test('an empty index answers but is not indexed, and the sitemap is empty', async () => {
  const app = boot();
  const r = await app.request('/library');
  expect(r.status).toBe(200);
  expect(r.headers.get('x-robots-tag')).toBe('noindex');
  expect(await r.text()).toContain('content="noindex"');
  expect(await (await app.request('/library/sitemap.xml')).text()).not.toContain('<url>');
  expect((await app.request('/library/not-a-page')).status).toBe(404);
  expect((await app.request('/loops/2026-11')).status).toBe(404);
});

test('a page\'s words are the repo\'s only, escaped: a strange title in the database cannot write HTML', async () => {
  const app = boot();
  const cookie = await admin(app);
  for (let s = 0; s < 3; s++) await candidate('library', PAGE.id, s, 'passed', s === 0 ? '<script>alert(1)</script>' : undefined);
  await publish('library');
  const html = await (await app.request(`/library/${PAGE.id}`)).text();
  expect(html).not.toContain('<script>alert(1)</script>');
  expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  // every sentence of the page's text is there, as the repo has it
  for (const s of [PAGE.words.en.lede[0], PAGE.words.en.tempo, PAGE.words.en.instruments, PAGE.words.en.faq.q]) expect(html).toContain(s.replace(/'/g, '&#39;'));
  // only the database's code and counts are not words: the code is never in the page body
  expect(html).not.toContain('setcpm(24)');
});

test('plays and "Make your own" count once per visitor a day, only on public tracks; the pre-flight checks only that code', async () => {
  const app = boot();
  const cookie = await admin(app);
  const ids = [];
  for (let s = 0; s < 3; s++) ids.push(await candidate('library', PAGE.id, s, 'passed'));
  expect((await app.request(`/api/library/tracks/${ids[0]}/play`, { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/json' }, body: '{}' })).status).toBe(404);
  await publish('library');
  const waiting = await candidate('library', OTHER.id, 0);
  for (let i = 0; i < 3; i++) expect((await app.request(`/api/library/tracks/${ids[0]}/play`, { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/json' }, body: '{}' })).status).toBe(200);
  await app.request(`/api/library/tracks/${ids[0]}/make-own`, { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/json' }, body: '{}' });
  expect((await kit().db.query('select plays, make_own from machine_tracks where id = $1', [ids[0]])).rows[0]).toEqual({ plays: 1, make_own: 1 });
  expect((await app.request(`/api/library/tracks/${waiting}/play`, { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/json' }, body: '{}' })).status).toBe(404);
  const pre = await app.request(`/api/library/tracks/${ids[0]}/precheck`, { method: 'POST', headers: { ...ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ code: 'note("c")' }) });
  expect(pre.status).toBe(400);
});

test('a pack is published by itself with its 8th loop, but never against the owner\'s stored no; the zip is made once with 8 WAVs; the page shows only the Terms\' words', async () => {
  const app = boot();
  const cookie = await admin(app);
  const month = '2026-11';
  const ids = [];
  for (let s = 0; s < 7; s++) ids.push(await candidate('loop', month, s, 'passed'));
  await publish('loop');
  expect((await app.request(`/loops/${month}`)).status).toBe(404);
  ids.push(await candidate('loop', month, 7, 'passed'));
  // the owner once answered that loops may not be given free to everyone: a standing no
  await kit().db.query(`insert into loop_pack_terms (id, free_to_everyone, no_resale_rule, answered_by, answered_at) values (1, false, true, 'admin@example.com', now())`);
  await publish('loop');
  expect((await app.request(`/loops/${month}`)).status).toBe(404);
  await kit().db.query('update loop_pack_terms set free_to_everyone = true where id = 1');
  // a loop whose WAV is gone: dropped, so its slot is made again, and no pack without it
  await kit().files.remove(loopFileKey(ids[3]));
  await publish('loop');
  expect((await app.request(`/loops/${month}`)).status).toBe(404);
  expect((await kit().db.query('select state, reason from machine_tracks where id = $1', [ids[3]])).rows[0]).toEqual({ state: 'rejected', reason: 'Its audio file is missing' });
  await candidate('loop', month, 3, 'passed');
  await publish('loop');
  expect((await post(app, cookie, `/api/admin/loops/${month}/publish`)).status).toBe(409);
  expect((await kit().db.query('select published_by, files from loop_packs where month = $1', [month])).rows[0]).toEqual({ published_by: 'checks', files: 9 });

  const html = await (await app.request(`/loops/${month}`)).text();
  const name = themeOf(month).words.en.name;
  expect(html).toContain(`Eight loops for ${name}`);
  expect(html).toContain(TERMS_USE_LINE.en.text);
  expect(html).toContain('/terms#use-by-plan');
  expect(html).toContain(TERMS_LOOP_LINE.en); // the owner's loop pack rule, as the Terms say it
  expect(html).not.toMatch(/royalty|no sample credits|do not sell/i);
  expect(await (await app.request('/library/sitemap.xml')).text()).toContain(`/loops/${month}</loc>`);
  const arPage = await app.request(`/ar/loops/${month}`);
  expect(arPage.status).toBe(200);
  expect(await arPage.text()).toContain(TERMS_LOOP_LINE.ar);

  const zipRes = await app.request(`/loops/${month}.zip`);
  expect(zipRes.status).toBe(200);
  expect(zipRes.headers.get('content-type')).toBe('application/zip');
  expect(zipRes.headers.get('content-disposition')).toBe(`attachment; filename="shawarma-loops-${month}.zip"`);
  const zip = Buffer.from(await zipRes.arrayBuffer());
  const entries = readZip(zip);
  const wavs = entries.filter((e) => e.name.endsWith('.wav'));
  expect(wavs).toHaveLength(8);
  for (const e of entries) { expect(e.name).toMatch(/^[a-z0-9][a-z0-9_-]*\.(wav|txt)$|^README\.txt$/); expect(e.crcOk).toBe(true); }
  for (const w of wavs) { expect(w.size).toBe(68); expect(w.data.subarray(0, 4).toString()).toBe('RIFF'); }
  expect(wavs[0].name).toBe(`01-${themeOf(month).words.en.loops[0].name.toLowerCase().replace(/ /g, '-')}.wav`);
  const readme = entries.find((e) => e.name === 'README.txt')!.data.toString();
  expect(readme).toContain("Made by Shawarma's machine");
  expect(readme).toContain(TERMS_USE_LINE.en.text);
  expect(readme).toContain(TERMS_LOOP_LINE.en);
  expect(readme).not.toMatch(/royalty/i);
  expect((await kit().db.query('select downloads from loop_packs where month = $1', [month])).rows[0].downloads).toBe(1);
  // a second download the same day is not counted again
  await app.request(`/loops/${month}.zip`);
  expect((await kit().db.query('select downloads from loop_packs where month = $1', [month])).rows[0].downloads).toBe(1);
});

test('the zip route is rate-limited per IP; an unpublished month is 404', async () => {
  const app = boot(true);
  const cookie = await admin(app);
  const month = '2026-11';
  expect((await app.request(`/loops/${month}.zip`)).status).toBe(404);
  for (let s = 0; s < 8; s++) await candidate('loop', month, s, 'passed');
  await publish('loop');
  for (let i = 0; i < ZIP_IP_RULE.limit; i++) expect((await app.request(`/loops/${month}.zip`)).status).toBe(200);
  expect((await app.request(`/loops/${month}.zip`)).status).toBe(429);
  expect((await app.request('/loops/2026-10.zip')).status).toBe(404);
});

test('the machines\' money has its own lines in Money', async () => {
  const app = boot();
  const cookie = await admin(app);
  await kit().db.query(`insert into usage_events (user_id, project_id, model, input_tokens, output_tokens, cost_usd, created_at, audience, visitor_id) values
    (null, null, 'claude-haiku-5-5', 1, 1, 0.02, $1, 'machine', 'library-pages'), (null, null, 'claude-haiku-5-5', 1, 1, 0.03, $1, 'machine', 'loop-pack'),
    (null, null, 'claude-haiku-5-5', 1, 1, 0.05, $1, 'machine', 'comeback-mail')`, [new Date('2026-11-10T05:00:00Z')]);
  const m = await moneyReport(kit().db, { globalCapUsd: 50, trialCapUsd: 3, tasteCapUsd: 1 }, clock, 100, new Set());
  expect(m.machines.month).toMatchObject({ library: 0.02, loop: 0.03, comeback: 0.05, daily: 0 });
});

test('the machines room: one row per machine, with the switches, the week, the month\'s cost, the stop rules and nothing that waits', async () => {
  const app = boot();
  const cookie = await admin(app);
  await candidate('library', PAGE.id, 0);
  for (let s = 0; s < 3; s++) await candidate('library', OTHER.id, s, 'passed');
  for (let s = 0; s < 8; s++) await candidate('loop', '2026-11', s, 'passed');
  await kit().db.query(`insert into usage_events (user_id, project_id, model, input_tokens, output_tokens, cost_usd, created_at, audience, visitor_id) values
    (null, null, 'claude-haiku-5-5', 1, 1, 1.25, $1, 'machine', 'library-pages'), (null, null, 'claude-haiku-5-5', 1, 1, 0.5, $1, 'machine', 'daily-track'),
    (null, null, 'claude-haiku-5-5', 1, 1, 9, '2026-10-30T00:00:00Z', 'machine', 'daily-track')`, [new Date('2026-11-09T05:00:00Z')]);
  await kit().db.query(`insert into loop_packs (month, theme, published_at, published_by, file_key, zip_bytes, files, downloads) values
    ('2026-08', 'x', now(), 'a', 'k', 1, 9, 3), ('2026-09', 'x', now(), 'a', 'k', 1, 9, 5), ('2026-10', 'x', now(), 'a', 'k', 1, 9, 19)`);
  const r = await (await app.request('/api/admin/machines', { headers: { cookie } })).json();
  expect(r.rows.filter((x: { sub?: string }) => !x.sub).map((x: { id: string }) => x.id)).toEqual(['M1', 'M2', 'M3', 'M4', 'M5']);
  expect(r.rows.filter((x: { id: string }) => x.id === 'M1').map((x: { sub?: string }) => x.sub ?? 'main')).toEqual(['main', 'weekly', 'test_end', 'push']);
  expect(r.capUsd).toBe(50);
  expect(r.spentUsd).toBeCloseTo(1.75, 6);
  const row = (id: string) => r.rows.find((x: { id: string; sub?: string }) => x.id === id && !x.sub);
  expect(row('M4')).toMatchObject({ state: 'off', monthUsd: 1.25, capUsd: 0.15 * 30 });
  expect(row('M4').why).toContain('Library pages is off in Settings');
  expect(row('M4').stop).toContain('20 pages under 50 search visits a month by day 120');
  // the loop pack's stop rule: 3 packs, each under 20 downloads
  expect(row('M5')).toMatchObject({ stopped: true });
  expect(row('M5').stop).toContain('3 packs under 20 downloads each');
  expect(row('M2')).toMatchObject({ state: 'off', monthUsd: 0.5 });
  expect(row('M3')).toMatchObject({ state: 'always' });
  expect(row('M1').state).toBe('off');
  expect(r.of).toBe(5);
  expect(r.on).toBe(1);   // share and remix, always on
  expect(r.stoppedCount).toBe(1);
  expect(JSON.stringify(r)).not.toMatch(/"waiting/);
  // the weekly mail and a named test's last-day mail: plain mail, no AI money, no cap of their own
  for (const sub of ['weekly', 'test_end']) expect(r.rows.find((x: { sub?: string }) => x.sub === sub)).toMatchObject({ monthUsd: 0, capUsd: null, capWords: 'no AI money: plain mail' });
  // push messages: off without its keys, with how to turn it on; what it sent this week; no AI money
  const push = r.rows.find((x: { sub?: string }) => x.sub === 'push');
  expect(push).toMatchObject({ state: 'off', monthUsd: 0, capUsd: null, week: '0 messages to 0 people, 0 opened.' });
  expect(push.why).toContain('SHAWARMA_PUSH_PUBLIC_KEY');
});

test('"Take the page off" and "Take the pack off": a reason is needed; then the page, the pack and the zip leave the site; the machine never puts them back, the owner can', async () => {
  const app = boot();
  const cookie = await admin(app);
  for (let s = 0; s < 3; s++) await candidate('library', PAGE.id, s, 'passed');
  await publish('library');
  const month = '2026-11';
  for (let s = 0; s < 8; s++) await candidate('loop', month, s, 'passed');
  await publish('loop');
  expect((await app.request(`/library/${PAGE.id}`)).status).toBe(200);
  expect((await app.request(`/loops/${month}`)).status).toBe(200);
  expect((await app.request(`/loops/${month}.zip`)).status).toBe(200);
  // no reason: refused, nothing changes
  for (const url of [`/api/admin/library/pages/${PAGE.id}/unpublish`, `/api/admin/loops/${month}/unpublish`]) {
    const r = await post(app, cookie, url, { reason: ' ' });
    expect(r.status, url).toBe(400);
    expect((await r.json()).code).toBe('reason_needed');
  }
  expect((await app.request(`/loops/${month}.zip`)).status).toBe(200);
  // with a reason: off the site at once, the reason kept for the owner
  expect((await post(app, cookie, `/api/admin/library/pages/${PAGE.id}/unpublish`, { reason: 'words need a second read' })).status).toBe(200);
  expect((await post(app, cookie, `/api/admin/loops/${month}/unpublish`, { reason: 'a loop clicks at the seam' })).status).toBe(200);
  expect((await app.request(`/library/${PAGE.id}`)).status).toBe(404);
  expect((await app.request(`/loops/${month}`)).status).toBe(404);
  expect((await app.request(`/loops/${month}.zip`)).status).toBe(404);
  expect(await (await app.request('/api/library')).json()).toEqual({ pages: [], packs: [] });
  expect((await kit().db.query('select reason, unpublished_by from loop_packs where month = $1', [month])).rows[0]).toEqual({ reason: 'a loop clicks at the seam', unpublished_by: 'admin@example.com' });
  // the machine leaves both off, run after run
  await publish('library');
  await publish('loop');
  expect(await (await app.request('/api/library')).json()).toEqual({ pages: [], packs: [] });
  // a second take-off: 409; the loops stay, and Put back brings the pack back with the reason cleared
  expect((await post(app, cookie, `/api/admin/loops/${month}/unpublish`, { reason: 'again' })).status).toBe(409);
  expect((await kit().db.query(`select count(*)::int as n from machine_tracks where kind = 'loop' and state = 'passed'`)).rows[0].n).toBe(8);
  expect((await post(app, cookie, `/api/admin/loops/${month}/publish`)).status).toBe(200);
  expect((await app.request(`/loops/${month}.zip`)).status).toBe(200);
  expect((await kit().db.query('select reason from loop_packs where month = $1', [month])).rows[0].reason).toBeNull();
});

test('the machines room\'s push row: on with its keys, off by its kill switch; what it sent this week', async () => {
  const keys = parseVapidKeys(generateVapidKeys())!;
  const on = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, now: () => clock, adminEmails: ['admin@example.com'], dailyTrack: OFF, library: OFF, loopPack: OFF,
    push: { keys, subject: 'mailto:test@example.com', workerOff: false } }, { appDist: dist }));
  const cookie = await admin(on);
  const uid = (await kit().db.query<{ id: string }>('select id from users where email = $1', ['admin@example.com'])).rows[0].id;
  await kit().db.query(`insert into push_events (user_id, event, kind, ref, devices, created_at, opened_at) values ($1, 'sent', 'friend', 'v1', 1, $2, $2), ($1, 'sent', 'free', '2026-11-09', 1, $2, null)`,
    [uid, new Date(clock.getTime() - 864e5)]);
  const row = async (app: typeof on, c: string) => (await (await app.request('/api/admin/machines', { headers: { cookie: c } })).json()).rows.find((x: { sub?: string }) => x.sub === 'push');
  expect(await row(on, cookie)).toMatchObject({ state: 'on', week: '2 messages to 1 person, 1 opened.', change: 'To stop: turn off Push messages in Admin, Settings.' });
  const off = createApp(hostedTestDeps(kit(), oidc.url, { rateRules: null, now: () => clock, adminEmails: ['admin@example.com'], dailyTrack: OFF, library: OFF, loopPack: OFF,
    push: { keys, subject: 'mailto:test@example.com', workerOff: true } }, { appDist: dist }));
  const r = await row(off, await admin(off));
  expect(r.state).toBe('off');
  expect(r.why).toContain('SHAWARMA_PUSH_WORKER=off');
});

test('the zip: never kept by a shared cache (taken off means gone at once), another host is refused, HEAD is limited per IP like GET', async () => {
  const app = boot(true);
  const cookie = await admin(app);
  const month = '2026-11';
  for (let s = 0; s < 8; s++) await candidate('loop', month, s, 'passed');
  await publish('loop');
  const first = await app.request(`/loops/${month}.zip`, { method: 'HEAD' });
  expect(first.status).toBe(200);
  expect(first.headers.get('cache-control')).toBe('private, no-store');
  expect((await app.request(`/loops/${month}.zip`)).headers.get('cache-control')).toBe('private, no-store');
  expect((await app.request(`http://evil.example/loops/${month}.zip`, { method: 'HEAD', headers: { host: 'evil.example' } })).status).toBe(403);
  expect((await app.request(`http://evil.example/loops/${month}.zip`, { headers: { host: 'evil.example' } })).status).toBe(403);
  // HEAD and GET share the per-IP limit (2 used above)
  for (let i = 2; i < ZIP_IP_RULE.limit; i++) expect((await app.request(`/loops/${month}.zip`, { method: 'HEAD' })).status).toBe(200);
  expect((await app.request(`/loops/${month}.zip`, { method: 'HEAD' })).status).toBe(429);
  // taken off: gone at once, for HEAD too
  expect((await post(app, cookie, `/api/admin/loops/${month}/unpublish`, { reason: 'gone now' })).status).toBe(200);
  expect((await app.request(`/loops/${month}.zip`, { method: 'HEAD' })).status).toBe(404);
});

test('where the site links to the library: once a page is public, the site\'s answer, robots.txt\'s sitemap and llms.txt name it', async () => {
  await fs.writeFile(path.join(dist, 'robots.txt'), 'User-agent: *\nDisallow: /\n\nSitemap: http://localhost:5173/daily/sitemap.xml\nSitemap: http://localhost:5173/library/sitemap.xml\n');
  await fs.mkdir(path.join(dist, 'site', 'make'), { recursive: true });
  await fs.writeFile(path.join(dist, 'site', 'make', 'index.html'), '<!doctype html><html><body><p class="ld-list-daily" data-machine="daily"><a href="/daily">Daily</a></p><p class="ld-list-daily" data-machine="library"><a href="/library">Library</a></p></body></html>');
  await fs.writeFile(path.join(dist, 'llms.txt'), '# Shawarma\n- [Daily track](http://localhost:5173/daily.md): x.\n- [Library](http://localhost:5173/library.md): y.\n');
  try {
    const app = boot();
    const cookie = await admin(app);
    for (let s = 0; s < 3; s++) await candidate('library', PAGE.id, s, 'passed');
    await publish('library');
    expect(await (await app.request('/api/site/machines')).json()).toEqual({ daily: false, library: true });
    const robots = await (await app.request('/robots.txt')).text();
    expect(robots).toContain('/library/sitemap.xml');
    expect(robots).not.toContain('/daily/sitemap.xml');
    const make = await (await app.request('/make')).text();
    expect(make).toContain('href="/library"');
    expect(make).not.toContain('href="/daily"');
    const llms = await (await app.request('/llms.txt')).text();
    expect(llms).toContain('/library.md');
    expect(llms).not.toContain('/daily.md');
  } finally {
    await fs.rm(path.join(dist, 'robots.txt'), { force: true });
    await fs.rm(path.join(dist, 'llms.txt'), { force: true });
    await fs.rm(path.join(dist, 'site'), { recursive: true, force: true });
  }
});
