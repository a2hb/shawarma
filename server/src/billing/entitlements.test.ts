// The plan gate and Free's 3 MP3s a month: what each plan may download and use, the count through the app, the API and
// agents, and the ways round it (accounts made again, inbox variants, several keys, repeats, downloads at the same moment).
import { FREE_MP3 } from './plans';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { agentPerson, agentTestApp, setPlan } from '../agentApi/testing';
import type { DevOidc } from '../auth/devOidc';
import { ORIGIN, startTestOidc } from '../auth/testing';
import { CREDIT_LINE } from '../http/exports';
import { personFingerprint } from '../operator/emailHistory';
import { runOnce } from '../jobs/queue';
import { getRender, initRender, renderJobHandlers, type RenderDeps, requestRender, resetRender } from '../render';
import { useKit } from '../testkit';
import { fileRefusal, planGate, purgeFreeDownloads, renderDownload, takeMp3 } from './entitlements';
import { createUser, setSubscription } from './testing';

const kit = useKit();
const NOW = new Date('2026-12-23T12:00:00Z');
let user: string;
let n = 0;
const person = (email = `p${++n}@example.com`) => createUser(kit().db, email);
beforeEach(async () => { user = await person(); });
async function track(owner: string, name = 'Song', code = 's("bd")') {
  const p = await kit().store.create(owner, name, code);
  return { slug: p.id, projectId: (await kit().store.info(owner, p.id)).id };
}
const changeCode = (projectId: string, code: string) =>
  kit().db.query(`insert into versions (project_id, seq, code, source) select $1, coalesce(max(seq), 0) + 1, $2, 'manual' from versions where project_id = $1`, [projectId, code]);

describe('what each plan may download, and use it for', () => {
  const files = async (o: Parameters<typeof planGate>[2] = {}) => { const g = await planGate(kit().db, user, { now: NOW, ...o }); return { ...g.files, use: g.use, credit: g.credit, via: g.via }; };
  test('Free: MP3 only, with the credit; the trial, Pro and Studio: every file, no credit needed', async () => {
    expect(await files()).toEqual({ mp3: true, wav: false, ogg: false, layers: false, parts: false, use: 'free', credit: 'needed', via: 'free' });
    const all = { mp3: true, wav: true, ogg: true, layers: true, parts: true, credit: 'optional', via: 'plan' };
    const end = new Date(NOW.getTime() + 7 * 864e5);
    await setSubscription(kit().db, user, { plan: 'pro', status: 'trialing', start: NOW, end, trialEnd: end });
    expect(await files()).toEqual({ ...all, use: 'pro' });
    await setSubscription(kit().db, user, { plan: 'studio', status: 'active', start: NOW, end });
    expect(await files()).toEqual({ ...all, use: 'studio' });
    expect((await planGate(kit().db, user, { now: NOW })).mp3).toBeNull();
  });
  test('a track paid for once: its MP3, WAV and OGG, no layers or parts; every other track stays as Free', async () => {
    const a = await track(user, 'Mine'); const b = await track(user, 'Other');
    await kit().db.query(`insert into track_purchases (user_id, project_id, polar_order_id, currency, amount) values ($1, $2, 'o1', 'usd', 500)`, [user, a.projectId]);
    expect(await files({ slug: a.slug })).toEqual({ mp3: true, wav: true, ogg: true, layers: false, parts: false, use: 'track', credit: 'optional', via: 'track' });
    expect(await files({ projectId: a.projectId })).toMatchObject({ via: 'track' });
    expect(await files({ slug: b.slug })).toMatchObject({ wav: false, use: 'free' });
    await kit().db.query('update track_purchases set refunded_at = now()');
    expect(await files({ slug: a.slug })).toMatchObject({ wav: false, via: 'free' });
  });
  test('an account from before downloads moved to Pro keeps MP3 and WAV, with no count', async () => {
    await kit().db.query('update users set keeps_free_export = true where id = $1', [user]);
    expect(await files()).toEqual({ mp3: true, wav: true, ogg: false, layers: false, parts: false, use: 'free', credit: 'needed', via: 'kept' });
    const a = await track(user);
    for (let i = 0; i < 6; i++) { await changeCode(a.projectId, `s("bd*${i + 1}")`); expect((await takeMp3(kit().db, user, { slug: a.slug, now: NOW })).ok).toBe(true); }
    expect((await kit().db.query('select 1 from free_downloads')).rowCount).toBe(0);
  });
});

describe('3 MP3s a month on Free', () => {
  const take = (slug: string, who = user, now = NOW) => takeMp3(kit().db, who, { slug, now });
  test('three versions, then a refusal with its own code; the month turns and there are three again', async () => {
    const a = await track(user);
    for (const left of [2, 1, 0]) {
      const r = await take(a.slug);
      expect(r).toMatchObject({ ok: true, mp3: { total: 3, left, renewsAt: new Date('2027-01-01T00:00:00Z') } });
      await changeCode(a.projectId, `s("bd*${left + 2}")`);
    }
    expect(await take(a.slug)).toMatchObject({ ok: false, refusal: { code: 'free_mp3', canUpgrade: true, error: expect.stringMatching(/^You've used your 3 free MP3 downloads for this month\. 3 more come next month\./) } });
    expect(await take(a.slug, user, new Date('2027-01-01T00:00:01Z'))).toMatchObject({ ok: true, mp3: { left: 2 } });
  });
  test('the same version again is the same download, up to 5 times; WAV, layers and parts stay refused', async () => {
    const a = await track(user);
    for (let i = 0; i < 5; i++) expect(await take(a.slug)).toMatchObject({ ok: true, mp3: { left: 2 } });
    expect(await take(a.slug)).toMatchObject({ ok: false, refusal: { error: expect.stringMatching(/^You downloaded this version 5 times/) } });
    expect(await fileRefusal(kit().db, user, 'wav', { slug: a.slug, now: NOW })).toMatchObject({ code: 'pro_export', error: 'Free downloads are MP3. Start a 7-day free trial of Pro for WAV, game files and parts.' });
    for (const kind of ['ogg', 'layers'] as const) expect((await fileRefusal(kit().db, user, kind, { slug: a.slug, now: NOW }))?.code).toBe('pro_export');
    expect((await fileRefusal(kit().db, user, 'parts', { now: NOW }))?.code).toBe('pro_parts');
  });
  test('a file that did not land gives its download back', async () => {
    const a = await track(user);
    const r = await take(a.slug);
    if (!r.ok) throw new Error('refused');
    await r.undo();
    expect((await planGate(kit().db, user, { slug: a.slug, now: NOW })).mp3).toMatchObject({ left: 3, again: false });
  });
  test('ten downloads that finish at the same moment: three land', async () => {
    const all = await Promise.all(Array.from({ length: 10 }, (_, i) => track(user, `T${i}`, `s("bd*${i + 1}")`)));
    const got = await Promise.all(all.map((x) => take(x.slug)));
    expect(got.filter((r) => r.ok)).toHaveLength(3);
  });
  test('an account deleted and made again, a +tag and Gmail dots go on with the same count; another inbox has its own', async () => {
    const first = await person('maker.one@gmail.com');
    for (let i = 0; i < 3; i++) { const x = await track(first, `A${i}`, `s("hh*${i + 1}")`); expect((await take(x.slug, first)).ok).toBe(true); }
    await kit().db.query('delete from users where id = $1', [first]);
    for (const email of ['maker.one@gmail.com', 'makerone+x@gmail.com', 'm.akerone@googlemail.com']) {
      const again = await person(email);
      expect((await take((await track(again)).slug, again)).ok, email).toBe(false);
    }
    const other = await person('someone@example.com');
    expect((await take((await track(other)).slug, other)).ok).toBe(true);
  });
  test('counts older than two months are deleted', async () => {
    await take((await track(user)).slug, user, new Date('2026-10-05T00:00:00Z'));
    await take((await track(user, 'B')).slug);
    expect(await purgeFreeDownloads(kit().db, NOW)).toBe(1);
  });
});

describe('through the app, the API and agents', () => {
  let oidc: DevOidc;
  let stop: (() => Promise<void>) | undefined;
  const tags = (file: string) => (JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format_tags', '-of', 'json', file], { encoding: 'utf8' })).format.tags ?? {}) as Record<string, string>;
  beforeAll(async () => { oidc = await startTestOidc(); });
  afterAll(async () => { await oidc?.close(); });
  afterEach(async () => { resetRender(); await stop?.(); stop = undefined; });
  const tone = (sec: number) => { const f = new Float32Array(Math.round(48000 * sec) * 2); for (let i = 0; i < f.length; i++) f[i] = Math.sin(i * 0.03) * 0.4; return Buffer.from(f.buffer); };

  /** The real app and a real render job (its audio a tone), one queue for both. */
  function world() {
    const deps: RenderDeps = {
      db: kit().db, store: kit().store, tmpDir: path.join(kit().root, 'renders'), inspect: async () => ({ cycles: 4 }), download: renderDownload(kit().db),
      config: { maxSeconds: 240, timeoutMs: () => 20_000, maxAttempts: 1, retryDelayMs: 0, maxOpenPerOwner: 3 },
      render: async (_req, o) => { const pcm = tone(1); await o.onPcm(pcm); return { sampleRate: 48000, frames: 48000, seconds: 1, cps: 0.5, truncated: false, missing: [], renderMs: 1 }; },
    };
    initRender(deps);
    const file = async (jobId: string, ownerId: string) => {
      const r = (await kit().db.query('select r.file, r.format, p.slug from renders r join projects p on p.id = r.project_id where r.id = $1 and r.owner_id = $2', [jobId, ownerId])).rows[0];
      return r ? { path: await kit().store.exportPath(ownerId, r.slug, r.file), name: r.file, format: r.format } : null;
    };
    const t = agentTestApp(kit(), oidc.url, { agent: { render: { requestRender, getRender, file } } });
    stop = t.stop;
    const drain = async () => { while (await runOnce(kit().db, renderJobHandlers(deps), { maxAttempts: 1, backoffMs: () => 0, onError: () => {} })); };
    return { app: t.app, drain };
  }
  type P = Awaited<ReturnType<typeof agentPerson>>;
  async function appDownload(app: ReturnType<typeof world>['app'], p: P, slug: string, extra: object = {}) {
    const start = await p.session(`/api/projects/${slug}/exports/start`, { json: { name: 'file' } });
    if (start.status !== 200) return start;
    const { uploadId } = await start.json() as { uploadId: string };
    await app.request(`/api/projects/${slug}/exports/${uploadId}/f32?offset=0`, { method: 'PUT', headers: { cookie: p.cookie, ...ORIGIN }, body: tone(0.5), duplex: 'half' } as RequestInit);
    return p.session(`/api/projects/${slug}/exports/${uploadId}/finish`, { json: { format: 'f32', sampleRate: 48000, channels: 2, ...extra } });
  }

  test('the app on Free: an MP3 with the credit in its tags and no WAV, credit off refused; /api/me says what is left', async () => {
    const { app } = world();
    const p = await agentPerson(app, kit(), 'free-app@example.com', 'free');
    await p.session('/api/projects', { json: { name: 'Cave' } });
    const r = await appDownload(app, p, 'cave', { credit: false, small: true });
    expect(r.status).toBe(200);
    const b = await r.json();
    expect(b.wav).toBeUndefined();
    expect(b).toMatchObject({ mp3: 'file.mp3', freeMp3: { total: 3, left: 2 } });
    const dir = path.join(await kit().dir('cave', p.uid), 'exports');
    expect((await fs.readdir(dir)).sort()).toEqual(['file-small.mp3', 'file.mp3']);
    for (const f of ['file.mp3', 'file-small.mp3']) expect(tags(path.join(dir, f))).toMatchObject({ title: 'Cave', comment: CREDIT_LINE });
    expect((await (await p.session('/api/me')).json()).limits).toMatchObject({ canExport: false, freeMp3: { total: 3, left: 2 } });
    // Pro: the WAV too, nothing counted
    await setPlan(kit(), p.uid, 'pro');
    const pro = await (await appDownload(app, p, 'cave')).json();
    expect(pro).toMatchObject({ wav: 'file.wav', mp3: 'file.mp3' });
    expect(pro.freeMp3).toBeUndefined();
    expect((await (await p.session('/api/me')).json()).limits).toMatchObject({ canExport: true, freeMp3: null });
  });

  test('one count for the app, the API and every key; the API file carries the credit; WAV is refused before a render', async () => {
    const { app, drain } = world();
    const p = await agentPerson(app, kit(), 'free-api@example.com', 'free');
    const keys = [await p.newKey(), await p.newKey()];
    for (const [i, title] of ['One', 'Two', 'Three'].entries()) expect((await p.v1(keys[0], '/v1/songs', { json: { title, code: `s("bd*${i + 1}")` } })).status).toBe(201);
    const ask = async (key: string, slug: string, format = 'mp3') => {
      const r = await p.v1(key, `/v1/songs/${slug}/exports`, { json: { format, wait: 0 } });
      if (r.status !== 202) return r;
      const { job } = await r.json();
      await drain();
      return p.v1(key, `/v1/jobs/${job.id}`);
    };
    expect((await ask(keys[0], 'one', 'wav')).status).toBe(402);
    expect((await kit().db.query('select 1 from renders')).rowCount).toBe(0);
    expect((await (await ask(keys[0], 'one')).json()).job.status).toBe('done');
    expect((await (await ask(keys[1], 'two')).json()).job.status).toBe('done');
    const dir = path.join(await kit().dir('one', p.uid), 'exports');
    expect(tags(path.join(dir, (await fs.readdir(dir))[0]))).toMatchObject({ title: 'One', comment: CREDIT_LINE });
    expect((await appDownload(app, p, 'three')).status).toBe(200);
    // the three are used: a changed track is refused in the app and by either key, with the words for it
    await p.v1(keys[0], '/v1/songs/three/code', { method: 'PUT', json: { code: 's("cp*3")' } });
    for (const r of [await appDownload(app, p, 'three'), await ask(keys[0], 'three'), await ask(keys[1], 'three')]) {
      expect(r.status).toBe(402);
      expect((await r.json()).code).toBe('free_mp3');
    }
    // and a version downloaded already is still theirs
    expect((await ask(keys[1], 'one')).status).toBe(200);
  });

  test('renders asked for at the same moment: what is over the count fails as it lands and leaves no file', async () => {
    const { app, drain } = world();
    const p = await agentPerson(app, kit(), 'free-race@example.com', 'free');
    const t = await Promise.all(['A', 'B', 'C'].map((x, i) => track(p.uid, x, `s("bd*${i + 2}")`)));
    await kit().db.query(`insert into free_downloads (email_hash, month, project_id, code_hash) values ($1, date_trunc('month', now() at time zone 'utc')::date, gen_random_uuid(), 'one')`, [personFingerprint('free-race@example.com')]);
    const jobs = [];
    for (const x of t) jobs.push((await requestRender({ ownerId: p.uid, projectId: x.projectId, versionId: (await kit().store.headVersionId(p.uid, x.slug))!, format: 'mp3' })).jobId);
    await drain();
    const got = await Promise.all(jobs.map((j) => getRender(j, p.uid)));
    expect(got.map((g) => g.status)).toEqual(['done', 'done', 'failed']);
    expect(got[2].error).toMatch(/3 free MP3 downloads/);
    expect(await kit().store.listExports(p.uid, t[2].slug)).toEqual([]);
  });

  test('Free may ask for 10 files a day through the API, failed ones counted', async () => {
    const { app } = world();
    const p = await agentPerson(app, kit(), 'free-many@example.com', 'free');
    const key = await p.newKey();
    const a = await track(p.uid, 'Loop');
    for (let i = 0; i < 10; i++) await kit().db.query(`insert into renders (id, owner_id, project_id, version_id, code, format, max_seconds, status) values ($1, $2, $3, 'v', 'x', 'mp3', 10, 'failed')`, [`rnd_${i}`, p.uid, a.projectId]);
    const r = await p.v1(key, '/v1/songs/loop/exports', { json: {} });
    expect(r.status).toBe(429);
    await setPlan(kit(), p.uid, 'pro');
    expect((await p.v1(key, '/v1/songs/loop/exports', { json: { wait: 0 } })).status).toBe(202);
  });
});

test('the pages say the number of free MP3s the server gives', async () => {
  const { FREE_MP3S } = await import('../../../studio/app/src/landing/faq');
  expect(FREE_MP3S).toBe(FREE_MP3.perMonth);
});
