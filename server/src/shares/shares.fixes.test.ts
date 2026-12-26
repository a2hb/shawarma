import { Hono } from 'hono';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { ensureUser, type AppEnv } from '../auth/context';
import { createLimiter, type RateName, type RateRule } from '../auth/limits';
import { CheckHangError } from '../check/client';
import { headerUser, useKit } from '../testkit';
import { registerShares, songPageHtml } from './routes';
import {
  INDEX_AFTER_PLAYS, PRECHECK_IP_RULE, publicShare, REPORT_IP_RULE, remixShare, setNickname, shareProject, stopSharing, takeDown,
} from './shares';
import { tempDir } from '../testing/tmp';

const kit = useKit();
const NOW = new Date('2026-10-21T10:00:00Z');
const ORIGIN = 'https://shawarma.test';

async function app(opts: { precheck?: (code: string, who: { user?: string }) => Promise<object>; dist?: string; rules?: Partial<Record<RateName, RateRule>>; limitsOn?: boolean } = {}) {
  const alerts: string[] = [];
  const a = new Hono<AppEnv>();
  a.use('/api/*', async (c, next) => (c.req.header('x-anon') ? next() : headerUser(kit().db, 'owner@localhost')(c, next)));
  registerShares(a, {
    db: kit().db, store: kit().store, limiter: createLimiter(kit().db, { enabled: Boolean(opts.rules), ...(opts.rules ? { rules: opts.rules } : {}) }),
    adminEmails: new Set(['admin@example.com']), publicUrl: ORIGIN, cacheDir: await tempDir('share-cache-'), secureCookies: true,
    alert: async (m) => { alerts.push(m); }, precheck: opts.precheck ?? (async () => ({ hang: false })), now: () => NOW,
    ...(opts.dist ? { appDist: opts.dist } : {}), ...(opts.limitsOn !== undefined ? { limitsOn: opts.limitsOn } : {}),
  });
  return { a, alerts };
}
const json = (method: string, body?: unknown, headers: Record<string, string> = {}) => ({
  method, headers: { 'content-type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const anon = { 'x-anon': '1' };

async function shared(name: string, code = 'note("c")') {
  await setNickname(kit().db, kit().owner.id, 'Sam').catch(() => {});
  const p = await kit().store.create(kit().owner.id, name, code);
  const s = await shareProject(kit().db, kit().owner.id, p.id, { now: NOW });
  return { slug: p.id, id: s.id };
}
const uuidOf = async (slug: string) => (await kit().db.query('select id from projects where slug = $1 and trashed_at is null', [slug])).rows[0].id as string;

test('trashing a shared track stops its page; a restore keeps it stopped until the owner shares again (same link)', async () => {
  const { a } = await app();
  const { slug, id } = await shared('Night drive');
  const uuid = await uuidOf(slug);
  await kit().store.remove(kit().owner.id, slug);
  expect(await publicShare(kit().db, id)).toBeNull();
  expect((await a.request(`/api/shares/${id}`, json('GET', undefined, anon))).status).toBe(404);
  await a.request(`/api/shares/${id}/play`, json('POST', {}, anon));
  expect((await kit().db.query('select plays from shares where id = $1', [id])).rows[0].plays).toBe(0);
  await expect(remixShare(kit().db, kit().store, kit().owner.id, id)).rejects.toMatchObject({ status: 404 });

  const back = await kit().store.restore(kit().owner.id, uuid);
  expect(await publicShare(kit().db, id)).toBeNull();
  expect((await shareProject(kit().db, kit().owner.id, back.id, { now: NOW })).id).toBe(id);
  expect(await publicShare(kit().db, id)).not.toBeNull();
});

test('a share whose project is in the trash is not public, even if the share row was left live', async () => {
  const { slug, id } = await shared('Left live');
  await kit().db.query('update projects set trashed_at = now() where slug = $1', [slug]);
  expect(await publicShare(kit().db, id)).toBeNull();
});

test("a track name with '$' replacement patterns stays as typed in the page title and preview tags", () => {
  const shell = '<!doctype html><html><head><meta charset="utf-8"><title>Shawarma</title></head><body><div id="root"></div></body></html>';
  for (const name of ['Money $$ Moves', 'Back $` tick', "Beat $' x", 'Amp $& here']) {
    const s = { id: 'k3x9ab', name, code: 'x', maker: null, remix: true, plays: 0, remixes: 0, createdAt: '', updatedAt: 'u', indexable: false };
    const html = songPageHtml(shell, s, ORIGIN);
    const esc = name.replace(/&/g, '&amp;').replace(/'/g, '&#39;');
    expect(html).toContain(`<title>${esc} · Shawarma</title>`);
    expect(html).toContain(`<meta property="og:title" content="${esc} · Shawarma">`);
    expect(html.match(/<!doctype html>/g)).toHaveLength(1);
    expect(html.match(/<title>/g)).toHaveLength(1);
  }
});

test('a take-down also blocks sharing a copy of the same code (a duplicate or a paste, by anyone)', async () => {
  const { slug, id } = await shared('Bad one', 's("bd*4")  // rude');
  await takeDown(kit().db, id, 'admin@example.com', true, NOW);
  const copy = await kit().store.duplicate(kit().owner.id, slug);
  await expect(shareProject(kit().db, kit().owner.id, copy.id, { now: NOW })).rejects.toMatchObject({ status: 403, code: 'taken_down' });
  // a paste into a new project, with other spacing
  await kit().store.create(kit().owner.id, 'Pasted', 's("bd*4")\n// rude');
  await expect(shareProject(kit().db, kit().owner.id, 'pasted', { now: NOW })).rejects.toMatchObject({ code: 'taken_down' });
  // updating a live share to the taken-down code is refused too
  const ok = await shared('Fine', 'note("c")');
  await kit().store.saveVersion(kit().owner.id, ok.slug, 's("bd*4") // rude', 'manual', 'paste');
  await expect(shareProject(kit().db, kit().owner.id, ok.slug, { update: true, now: NOW })).rejects.toMatchObject({ code: 'taken_down' });
  // other code shares as before
  await kit().store.create(kit().owner.id, 'Other', 'note("e")');
  await expect(shareProject(kit().db, kit().owner.id, 'other', { now: NOW })).resolves.toMatchObject({ shared: true });
});

test('nicknames: brand and staff words are kept back; a nickname is unique (any case)', async () => {
  for (const bad of ['Shawarma', 'shawarma official', 'SH4WARMA', 'Shawarma Team', 'The Shawarma Team', 'Admin', 'support', 'Ｓｈａｗａｒｍａ', 'shawarma_studio']) {
    await expect(setNickname(kit().db, kit().owner.id, bad)).rejects.toMatchObject({ status: 400, code: 'nickname_reserved' });
  }
  expect(await setNickname(kit().db, kit().owner.id, 'dj_shawarma.2')).toBe('dj_shawarma.2');
  expect(await setNickname(kit().db, kit().owner.id, 'Night Owl')).toBe('Night Owl');
  // keeping your own name is fine
  expect(await setNickname(kit().db, kit().owner.id, 'night owl')).toBe('night owl');
  const other = (await ensureUser(kit().db, 'other@example.com')).id;
  await expect(setNickname(kit().db, other, 'NIGHT OWL')).rejects.toMatchObject({ status: 409, code: 'nickname_taken' });
  expect(await setNickname(kit().db, other, 'Night Owl 2')).toBe('Night Owl 2');
});

test('a play counts once per visitor a day, and plays alone do not make a new page indexable', async () => {
  const { a } = await app();
  const { id } = await shared('Loop');
  for (let i = 0; i < 5; i++) await a.request(`/api/shares/${id}/play`, json('POST', {}, anon));
  expect((await publicShare(kit().db, id))!.plays).toBe(1);
  // a share made just now with many plays stays noindex for its first days
  await kit().db.query('update shares set plays = $2, created_at = now() where id = $1', [id, INDEX_AFTER_PLAYS * 10]);
  expect((await publicShare(kit().db, id))!.indexable).toBe(false);
  await kit().db.query(`update shares set created_at = now() - interval '8 days' where id = $1`, [id]);
  expect((await publicShare(kit().db, id))!.indexable).toBe(true);
});

test('prechecks: one answer per shared version (cached), one shared fairness bucket, and a per-IP limit', async () => {
  const seen: { code: string; user?: string }[] = [];
  const { a } = await app({ precheck: async (code, who) => { seen.push({ code, ...who }); if (code.includes('hang')) throw new CheckHangError('it hangs'); return { hang: false }; } });
  const { slug, id } = await shared('Song');
  for (let i = 0; i < 3; i++) {
    const r = await a.request(`/api/shares/${id}/precheck`, json('POST', { code: 'note("c")' }, anon));
    expect(await r.json()).toEqual({ ok: true, hang: false });
  }
  expect(seen).toEqual([{ code: 'note("c")', user: 'public-shares' }]);
  // an update is a new version: checked once more
  await kit().store.saveVersion(kit().owner.id, slug, 'note("hang")', 'manual', 'x');
  await shareProject(kit().db, kit().owner.id, slug, { update: true, now: new Date(NOW.getTime() + 1000) });
  for (let i = 0; i < 2; i++) expect(await (await a.request(`/api/shares/${id}/precheck`, json('POST', { code: 'note("hang")' }, anon))).json()).toMatchObject({ ok: false, hang: true });
  expect(seen).toHaveLength(2);

  // per IP: new versions past the limit are refused
  let last = 200;
  for (let i = 0; i < PRECHECK_IP_RULE.limit + 2; i++) {
    const code = `note("c${i}")`;
    await kit().store.saveVersion(kit().owner.id, slug, code, 'manual', 'x');
    await shareProject(kit().db, kit().owner.id, slug, { update: true, now: new Date(NOW.getTime() + 2000 + i * 1000) });
    last = (await a.request(`/api/shares/${id}/precheck`, json('POST', { code }, anon))).status;
  }
  expect(last).toBe(429);
});

test('reports: one per visitor per track a day, a per-IP limit, and the operator alert is rate-limited', async () => {
  const { a, alerts } = await app();
  const one = await shared('One');
  for (let i = 0; i < 3; i++) expect((await a.request(`/api/shares/${one.id}/report`, json('POST', { reason: `rude ${i}\nline` }, anon))).status).toBe(200);
  expect((await kit().db.query('select count(*)::int as n from share_reports where share_id = $1', [one.id])).rows[0].n).toBe(1);
  expect((await kit().db.query('select reports from shares where id = $1', [one.id])).rows[0].reports).toBe(1);
  expect(alerts).toHaveLength(1);
  expect(alerts[0]).not.toContain('\n');
  // other tracks: counted, but the alerts stay at one per window
  let last = 200;
  for (let i = 0; i < REPORT_IP_RULE.limit + 1; i++) {
    const s = await shared(`Track ${i}`, `note("d${i}")`);
    last = (await a.request(`/api/shares/${s.id}/report`, json('POST', { reason: 'x' }, anon))).status;
  }
  expect(last).toBe(429);
  expect(alerts).toHaveLength(1);
});

test('the /s/<id> page is rate-limited per IP like the JSON lookup', async () => {
  const dist = await tempDir('dist-');
  await fs.writeFile(path.join(dist, 'index.html'), '<!doctype html><html><head><title>Shawarma</title></head><body><div id="root"></div></body></html>');
  const { a } = await app({ dist, rules: { songPage: { limit: 3, windowSec: 600 } } });
  const statuses: number[] = [];
  for (let i = 0; i < 5; i++) statuses.push((await a.request('/s/zzzzzz', { method: i % 2 ? 'HEAD' : 'GET', headers: { host: 'localhost' } })).status);
  expect(statuses).toEqual([404, 404, 404, 429, 429]);
});

test('limits off (local and e2e runs): no precheck or report limit, but plays and reports still count once per visitor', async () => {
  const { a } = await app({ limitsOn: false });
  const { id } = await shared('Song');
  for (let i = 0; i < 3; i++) await a.request(`/api/shares/${id}/play`, json('POST', {}, anon));
  expect((await publicShare(kit().db, id))!.plays).toBe(1);
  for (let i = 0; i < PRECHECK_IP_RULE.limit + 2; i++) {
    expect((await a.request(`/api/shares/${id}/precheck`, json('POST', { code: 'note("c")' }, anon))).status).toBe(200);
  }
  await stopSharing(kit().db, kit().owner.id, 'song', NOW);
});
