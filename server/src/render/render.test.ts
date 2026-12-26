import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { ensureUser } from '../auth/context';
import { NotFoundError } from '../projects/store';
import { useKit } from '../testkit';
import { runOnce } from '../jobs/queue';
import type { RenderServiceRequest, RenderSummary } from './client';
import { RenderServiceError } from './client';
import { expireSpentRenders, getRender, initRender, RENDER_JOB, RenderLimitError, renderConfigFromEnv, renderJobHandlers, renderStats, requestRender, resetRender, startRenderWorker, type RenderDeps } from './index';
import { tempDir } from '../testing/tmp';

const kit = useKit();
let tmp: string;
beforeEach(async () => { tmp = await tempDir('render-test-'); });
afterEach(async () => { resetRender(); await fs.rm(tmp, { recursive: true, force: true }); });

/** A fake worker: `seconds` of a 220 Hz tone (stereo float32, 48 kHz), in pieces of a quarter second. */
function tone(opts: { amplitude?: number; missing?: string[] } = {}) {
  const calls: RenderServiceRequest[] = [];
  const fn = async (req: RenderServiceRequest, o: { onPcm: (b: Buffer) => Promise<void> | void; signal?: AbortSignal }): Promise<RenderSummary> => {
    calls.push(req);
    const sr = 48000;
    const cps = 0.5;
    const seconds = Math.min(req.cycles / cps, req.maxSeconds);
    const frames = Math.round(seconds * sr);
    const piece = sr / 4;
    for (let at = 0; at < frames; at += piece) {
      const n = Math.min(piece, frames - at);
      const f = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) f[2 * i] = f[2 * i + 1] = (opts.amplitude ?? 0.4) * Math.sin((2 * Math.PI * 220 * (at + i)) / sr);
      await o.onPcm(Buffer.from(f.buffer));
    }
    return { sampleRate: sr, frames, seconds: frames / sr, cps, truncated: req.cycles / cps > req.maxSeconds, missing: opts.missing ?? [], renderMs: 5 };
  };
  return Object.assign(fn, { calls });
}

const config = { maxSeconds: 240, timeoutMs: () => 5000, maxAttempts: 2, retryDelayMs: 0, maxOpenPerOwner: 3 };

function setup(over: Partial<RenderDeps> = {}) {
  const k = kit();
  const deps: RenderDeps = {
    db: k.db, store: k.store, tmpDir: tmp, render: tone(), config,
    inspect: async () => ({ cycles: 16 }),
    alert: async () => {},
    ...over,
  };
  initRender(deps);
  return deps;
}

/** Runs render jobs until none is due (the retry delay is 0 in these tests). */
async function drain(deps: RenderDeps, max = 5) {
  const handlers = renderJobHandlers(deps);
  for (let i = 0; i < max; i++) {
    if (!(await runOnce(deps.db, handlers, { maxAttempts: deps.config.maxAttempts, backoffMs: () => 0, onError: () => {} }))) return;
  }
}

async function song(owner = kit().owner.id, name = 'Boss Hall') {
  const p = await kit().store.create(owner, name, 's("bd*4")\n');
  const versionId = (await kit().store.headVersionId(owner, p.id))!;
  // the contract's projectId is the uuid; `slug` is the app's own project id (exports, URLs)
  const { id: projectId } = await kit().store.info(owner, p.id);
  return { projectId, versionId, slug: p.id };
}

test('requestRender queues a job; the worker turns it into an MP3 in the project\'s exports, downloadable like an app export', async () => {
  const deps = setup();
  const owner = kit().owner.id;
  const s = await song();
  const { jobId } = await requestRender({ ownerId: owner, projectId: s.projectId, versionId: s.versionId, format: 'mp3' });
  expect(jobId).toMatch(/^rnd_[0-9a-f]{24}$/);
  expect(await getRender(jobId, owner)).toEqual({ status: 'queued' });
  await drain(deps);
  const r = await getRender(jobId, owner);
  expect(r.status).toBe('done');
  expect(r.error).toBeUndefined();
  const file = decodeURIComponent(r.url!.split('/').pop()!);
  expect(r.url).toBe(`/api/projects/${s.slug}/export-files/${encodeURIComponent(file)}`);
  expect(file).toMatch(/\.mp3$/);
  // stored where app exports are, listed with them; only the format asked for
  const exports = await kit().store.listExports(owner, s.slug);
  expect(exports).toHaveLength(1);
  expect(exports[0].files.map((f) => f.kind)).toEqual(['mp3']);
  const bytes = (await fs.stat(await kit().store.exportPath(owner, s.slug, file))).size;
  expect(bytes).toBeGreaterThan(30 * 40_000 * 0.9);   // 32 s at 320k is about 1.3 MB
  // the job is done and counted
  expect((await kit().db.query(`select count(*)::int as n from jobs where kind = $1 and done_at is not null`, [RENDER_JOB])).rows[0].n).toBe(1);
});

test('a WAV render writes only the 24-bit WAV, of the rendered length', async () => {
  const deps = setup();
  const owner = kit().owner.id;
  const s = await song();
  const { jobId } = await requestRender({ ownerId: owner, projectId: s.projectId, versionId: s.versionId, format: 'wav', maxSeconds: 3 });
  await drain(deps);
  const r = await getRender(jobId, owner);
  expect(r.status).toBe('done');
  const file = decodeURIComponent(r.url!.split('/').pop()!);
  expect(file).toMatch(/\.wav$/);
  const wav = await fs.readFile(await kit().store.exportPath(owner, s.slug, file));
  expect(wav.readUInt16LE(34)).toBe(24);
  expect((wav.length - 44) / (2 * 3) / 48000).toBeCloseTo(3, 3);
});

test('an exact length: the version is made to it before it is queued, and the file is named after it', async () => {
  const asked: unknown[] = [];
  const deps = setup({ exact: async (code, seconds, who) => { asked.push([code, seconds, who]); return `// made to an exact length: ${seconds} s\n${code}`; }, inspect: async () => ({ cycles: 2.5 }) });
  const owner = kit().owner.id;
  const s = await song();
  const { jobId } = await requestRender({ ownerId: owner, projectId: s.projectId, versionId: s.versionId, format: 'wav', exactSeconds: 5 });
  expect(asked).toEqual([['s("bd*4")\n', 5, owner]]);
  await drain(deps);
  const r = await getRender(jobId, owner);
  expect(decodeURIComponent(r.url!)).toMatch(/-v1-5s\.wav$/);
  // the saved track is as it was
  expect(await kit().store.readVersion(owner, s.slug, s.versionId)).toBe('s("bd*4")\n');
});

test('owner scoping: another person\'s render, project or version is not found', async () => {
  const deps = setup();
  const owner = kit().owner.id;
  const other = (await ensureUser(kit().db, 'other@example.com')).id;
  const s = await song();
  const { jobId } = await requestRender({ ownerId: owner, projectId: s.projectId, versionId: s.versionId, format: 'mp3' });
  await expect(getRender(jobId, other)).rejects.toBeInstanceOf(NotFoundError);
  await expect(getRender('rnd_000000000000000000000000', owner)).rejects.toBeInstanceOf(NotFoundError);
  await expect(getRender('not an id', owner)).rejects.toBeInstanceOf(NotFoundError);
  await expect(requestRender({ ownerId: other, projectId: s.projectId, versionId: s.versionId, format: 'mp3' })).rejects.toBeInstanceOf(NotFoundError);
  await expect(requestRender({ ownerId: owner, projectId: s.projectId, versionId: '0099-2026-01-01T00-00-00-000Z', format: 'mp3' })).rejects.toBeInstanceOf(NotFoundError);
  // projectId is the uuid: the app's per-owner slug is not accepted in its place
  await expect(requestRender({ ownerId: owner, projectId: s.slug, versionId: s.versionId, format: 'mp3' })).rejects.toBeInstanceOf(NotFoundError);
  await drain(deps);
  expect((await getRender(jobId, owner)).status).toBe('done');
});

test('the length cap: no maxSeconds renders up to the cap, a larger one is lowered to it, a smaller one is kept', async () => {
  const render = tone();
  // a small cap keeps the test fast on slow CI machines: the rule is the same at any cap
  const deps = setup({ render, config: { ...config, maxSeconds: 4 }, inspect: async () => ({ cycles: 1000 }) });   // 2000 s at 0.5 cps
  const owner = kit().owner.id;
  const s = await song();
  await requestRender({ ownerId: owner, projectId: s.projectId, versionId: s.versionId, format: 'wav' });
  await requestRender({ ownerId: owner, projectId: s.projectId, versionId: s.versionId, format: 'wav', maxSeconds: 10_000 });
  await requestRender({ ownerId: owner, projectId: s.projectId, versionId: s.versionId, format: 'wav', maxSeconds: 2 });
  await drain(deps);
  expect(render.calls.map((c) => c.maxSeconds)).toEqual([4, 4, 2]);
  expect(render.calls.every((c) => c.cycles === 1000)).toBe(true);
});

test('bad arguments are refused before anything is queued', async () => {
  setup();
  const owner = kit().owner.id;
  const s = await song();
  for (const bad of [{ format: 'ogg' }, { maxSeconds: 0 }, { maxSeconds: -5 }, { maxSeconds: Number.NaN }]) {
    await expect(requestRender({ ownerId: owner, projectId: s.projectId, versionId: s.versionId, format: 'mp3', ...bad } as never)).rejects.toThrow();
  }
  expect((await kit().db.query('select count(*)::int as n from renders')).rows[0].n).toBe(0);
});

test('timeout: a render that runs past its time limit is stopped, tried once more, then failed with a plain reason', async () => {
  let started = 0;
  const hang = async (_req: RenderServiceRequest, o: { signal?: AbortSignal }): Promise<RenderSummary> => {
    started++;
    return new Promise((_ok, fail) => o.signal!.addEventListener('abort', () => fail(new Error('aborted'))));
  };
  const deps = setup({ render: hang, config: { ...config, timeoutMs: () => 150 } });
  const owner = kit().owner.id;
  const s = await song();
  const { jobId } = await requestRender({ ownerId: owner, projectId: s.projectId, versionId: s.versionId, format: 'mp3' });
  await drain(deps);
  expect(started).toBe(2);
  const r = await getRender(jobId, owner);
  expect(r.status).toBe('failed');
  expect(r.error).toMatch(/took longer than/);
  expect(r.url).toBeUndefined();
});

test('retry: a render that fails once for a passing reason (worker restarted) succeeds on its second try', async () => {
  const ok = tone();
  let n = 0;
  const flaky = async (req: RenderServiceRequest, o: Parameters<typeof ok>[1]) => {
    if (n++ === 0) throw new Error('connect ECONNREFUSED render:8793');
    return ok(req, o);
  };
  const alerts: string[] = [];
  const deps = setup({ render: flaky, alert: async (m) => { alerts.push(m); } });
  const owner = kit().owner.id;
  const s = await song();
  const { jobId } = await requestRender({ ownerId: owner, projectId: s.projectId, versionId: s.versionId, format: 'mp3' });
  await drain(deps);
  expect(n).toBe(2);
  expect((await getRender(jobId, owner)).status).toBe('done');
  expect((await kit().db.query('select attempts from renders where id = $1', [jobId])).rows[0].attempts).toBe(2);
  expect(alerts).toEqual([]);
});

test('two failures: failed for good, the operator is alerted, and the error the person sees has no internal names', async () => {
  const alerts: string[] = [];
  const deps = setup({ render: async () => { throw new Error('connect ECONNREFUSED 172.20.0.5:8793'); }, alert: async (m) => { alerts.push(m); } });
  const owner = kit().owner.id;
  const s = await song();
  const { jobId } = await requestRender({ ownerId: owner, projectId: s.projectId, versionId: s.versionId, format: 'mp3' });
  await drain(deps);
  const r = await getRender(jobId, owner);
  expect(r.status).toBe('failed');
  expect(r.error).not.toMatch(/172\.20|ECONNREFUSED|8793/);
  expect(alerts).toHaveLength(1);
  expect(alerts[0]).toMatch(/render/i);
});

test('the song itself is the problem (code error, missing sounds, silence): failed at once, no second try', async () => {
  const owner = kit().owner.id;
  const cases: [Partial<RenderDeps>, RegExp][] = [
    [{ inspect: async () => ({ cycles: null, error: 'note is not defined' }) }, /note is not defined/],
    [{ render: tone({ missing: ['superpiano'] }) }, /superpiano/],
    [{ render: tone({ amplitude: 0 }) }, /silent/],
    [{ render: async () => { throw new RenderServiceError('ReferenceError: foo is not defined', 'song_error'); } }, /foo is not defined/],
  ];
  for (const [over, want] of cases) {
    let calls = 0;
    const base = over.render ?? tone();
    const deps = setup({ ...over, render: async (req, o) => { calls++; return base(req, o); } });
    const s = await song(owner, `Song ${Math.random().toString(36).slice(2, 8)}`);
    const { jobId } = await requestRender({ ownerId: owner, projectId: s.projectId, versionId: s.versionId, format: 'mp3' });
    await drain(deps);
    const r = await getRender(jobId, owner);
    expect(r.status, String(want)).toBe('failed');
    expect(r.error).toMatch(want);
    expect(calls).toBeLessThanOrEqual(1);
    expect((await kit().db.query('select attempts from renders where id = $1', [jobId])).rows[0].attempts).toBe(1);
  }
});

test('storage: a render that would not fit in the person\'s storage fails with the plan\'s message and leaves no file', async () => {
  const deps = setup({ room: async () => ({ bytes: 1000, error: 'Your files use 1 GB of the 1 GB each person gets.', code: 'storage_limit' }) });
  const owner = kit().owner.id;
  const s = await song();
  const { jobId } = await requestRender({ ownerId: owner, projectId: s.projectId, versionId: s.versionId, format: 'mp3' });
  await drain(deps);
  const r = await getRender(jobId, owner);
  expect(r).toMatchObject({ status: 'failed', error: 'Your files use 1 GB of the 1 GB each person gets.' });
  expect(await kit().store.listExports(owner, s.slug)).toEqual([]);
  expect((await fs.readdir(await kit().store.exportsDir(owner, s.slug)).catch(() => [])).filter((f) => !f.startsWith('.'))).toEqual([]);
  expect(await fs.readdir(tmp)).toEqual([]);
});

test('one person can have only a few renders waiting at once', async () => {
  setup();
  const owner = kit().owner.id;
  const s = await song();
  for (let i = 0; i < 3; i++) await requestRender({ ownerId: owner, projectId: s.projectId, versionId: s.versionId, format: 'mp3' });
  await expect(requestRender({ ownerId: owner, projectId: s.projectId, versionId: s.versionId, format: 'mp3' })).rejects.toBeInstanceOf(RenderLimitError);
  // someone else is not held up by it
  const other = (await ensureUser(kit().db, 'other@example.com')).id;
  const o = await song(other);
  await expect(requestRender({ ownerId: other, projectId: o.projectId, versionId: o.versionId, format: 'mp3' })).resolves.toHaveProperty('jobId');
});

test('a render whose worker died on its last try reads as failed (not running forever)', async () => {
  setup();
  const owner = kit().owner.id;
  const s = await song();
  const { jobId } = await requestRender({ ownerId: owner, projectId: s.projectId, versionId: s.versionId, format: 'mp3' });
  // the worker took it for its second and last try, then the process was killed: the lock went stale
  await kit().db.query(`update renders set status = 'running', attempts = 2 where id = $1`, [jobId]);
  await kit().db.query(`update jobs set attempts = 2, locked_at = now() - interval '2 hours' where id = (select job_id from renders where id = $1)`, [jobId]);
  const r = await getRender(jobId, owner);
  expect(r.status).toBe('failed');
  expect(r.error).toMatch(/stopped/);
});

test('renderStats: waiting, running and failed renders for monitoring', async () => {
  const deps = setup({ render: async () => { throw new Error('boom'); } });
  const owner = kit().owner.id;
  const s = await song();
  await requestRender({ ownerId: owner, projectId: s.projectId, versionId: s.versionId, format: 'mp3' });
  await requestRender({ ownerId: owner, projectId: s.projectId, versionId: s.versionId, format: 'mp3' });
  expect(await renderStats(kit().db)).toMatchObject({ queued: 2, running: 0, failed24h: 0 });
  await drain(deps, 10);
  expect(await renderStats(kit().db)).toMatchObject({ queued: 0, running: 0, failed24h: 2 });
});

test('a deploy stops the worker mid-render: the render goes back to the queue, its try not counted, and the next worker finishes it', async () => {
  let began!: () => void;
  const running = new Promise<void>((r) => { began = r; });
  const hang = async (_req: RenderServiceRequest, o: { signal?: AbortSignal }): Promise<RenderSummary> => {
    began();
    return new Promise((_ok, fail) => o.signal!.addEventListener('abort', () => fail(new Error('aborted'))));
  };
  const deps = setup({ render: hang });
  const owner = kit().owner.id;
  const s = await song();
  const { jobId } = await requestRender({ ownerId: owner, projectId: s.projectId, versionId: s.versionId, format: 'mp3' });
  const stop = startRenderWorker(deps);
  await running;
  expect((await getRender(jobId, owner)).status).toBe('running');
  await stop();
  expect(await getRender(jobId, owner)).toEqual({ status: 'queued' });
  expect((await kit().db.query('select j.attempts, j.locked_at from jobs j join renders r on r.job_id = j.id where r.id = $1', [jobId])).rows[0]).toEqual({ attempts: 0, locked_at: null });
  // the next server's worker
  const next = setup();
  await drain(next);
  expect((await getRender(jobId, owner)).status).toBe('done');
});

test('renderConfigFromEnv: 5 minutes by default, a try may take 2 minutes plus the length, two tries', () => {
  const c = renderConfigFromEnv({});
  expect(c.maxSeconds).toBe(300);
  expect(c.timeoutMs(300)).toBe(420_000);
  expect(c.maxAttempts).toBe(2);
  const e = renderConfigFromEnv({ SHAWARMA_RENDER_MAX_SECONDS: '60', SHAWARMA_RENDER_TIMEOUT_MS: '90000', SHAWARMA_RENDER_MAX_OPEN: 'x' });
  expect(e.maxSeconds).toBe(60);
  expect(e.timeoutMs(60)).toBe(90_000);
  expect(e.maxOpenPerOwner).toBe(3);
});

test('a song with the owner\'s own samples: the worker is told where to fetch them, with a signed token for that person only', async () => {
  const { sampleTokens } = await import('../auth/sessions');
  const tokens = sampleTokens('render-test-secret', 30 * 60_000);
  const render = tone();
  const deps = setup({ render, samples: { origin: 'http://server-blue:8787', host: 'shawarma.example', issue: (o) => tokens.issue(o) } });
  const owner = kit().owner.id;
  const plain = await song(owner, 'Plain');
  const withOwn = await song(owner, 'Own Kick');
  const dir = await kit().store.samplesDir(owner, withOwn.slug);
  await fs.mkdir(path.join(dir, 'kick'), { recursive: true });
  await fs.writeFile(path.join(dir, 'kick', 'kick.wav'), Buffer.from('RIFF0000WAVE'));
  await requestRender({ ownerId: owner, projectId: plain.projectId, versionId: plain.versionId, format: 'mp3' });
  await requestRender({ ownerId: owner, projectId: withOwn.projectId, versionId: withOwn.versionId, format: 'mp3' });
  await drain(deps);
  expect(render.calls).toHaveLength(2);
  expect(render.calls[0].samples).toBeUndefined();
  const s = render.calls[1].samples!;
  expect(s).toMatchObject({ origin: 'http://server-blue:8787', host: 'shawarma.example' });
  const m = /^\/samples\/([^/]+)\/own-kick$/.exec(s.base);
  expect(m).not.toBeNull();
  expect(tokens.verify(decodeURIComponent(m![1]))).toBe(owner);
});

test('a worker that sends more PCM than the render\'s length allows is stopped, as the song\'s fault', async () => {
  let pieces = 0;
  const flood = async (_req: RenderServiceRequest, o: { onPcm: (b: Buffer) => Promise<void> | void }): Promise<RenderSummary> => {
    for (let i = 0; i < 100; i++) { await o.onPcm(Buffer.alloc(1 << 20)); pieces++; }
    return { sampleRate: 48000, frames: 100 * (1 << 17), seconds: 0, cps: 0.5, truncated: false, missing: [] };
  };
  let alerts = 0;
  const deps = setup({ render: flood, alert: async () => { alerts++; } });
  const owner = kit().owner.id;
  const s = await song();
  const { jobId } = await requestRender({ ownerId: owner, projectId: s.projectId, versionId: s.versionId, format: 'wav', maxSeconds: 2 });
  await drain(deps);
  const r = await getRender(jobId, owner);
  expect(r.status).toBe('failed');
  expect(r.error).toMatch(/more sound/);
  expect(pieces).toBeLessThan(100);   // 2 s + 1 s is about 1.15 MB
  expect(alerts).toBe(0);
  expect(await fs.readdir(tmp)).toEqual([]);
});

test('a render of a track trashed while it waited fails plainly and never touches the new track that took its name', async () => {
  let alerts = 0;
  const render = tone();
  const deps = setup({ render, alert: async () => { alerts++; } });
  const owner = kit().owner.id;
  const old = await song(owner, 'Night Drive');
  const { jobId } = await requestRender({ ownerId: owner, projectId: old.projectId, versionId: old.versionId, format: 'mp3' });
  await kit().store.remove(owner, old.slug);
  const fresh = await song(owner, 'Night Drive');
  expect(fresh.slug).toBe(old.slug);
  const seq = Number(/^(\d+)-/.exec(old.versionId)![1]);
  const theirs = await kit().store.exportPath(owner, fresh.slug, `${old.slug}-v${seq}.mp3`);
  await fs.mkdir(path.dirname(theirs), { recursive: true });
  await fs.writeFile(theirs, 'the new track\'s own export');
  await drain(deps);
  expect(render.calls).toHaveLength(0);
  const r = await getRender(jobId, owner);
  expect(r.status).toBe('failed');
  expect(r.error).toMatch(/deleted/);
  expect(r.url).toBeUndefined();
  expect(await fs.readFile(theirs, 'utf8')).toBe('the new track\'s own export');
  expect(alerts).toBe(0);
});

test('renders whose job is spent stop counting as open; the queue watch marks them failed', async () => {
  setup();
  const owner = kit().owner.id;
  const s = await song();
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) ids.push((await requestRender({ ownerId: owner, projectId: s.projectId, versionId: s.versionId, format: 'mp3' })).jobId);
  // three renders whose worker died on the last try (two 'running', one left 'queued'), or whose job ended without them
  await kit().db.query(`update renders set status = 'running', attempts = 2 where id = any($1)`, [ids.slice(0, 2)]);
  await kit().db.query(`update jobs set attempts = 2, locked_at = now() - interval '2 hours' where id in (select job_id from renders where id = any($1))`, [ids.slice(0, 2)]);
  await kit().db.query(`update jobs set done_at = now() where id = (select job_id from renders where id = $1)`, [ids[2]]);
  await kit().db.query(`update renders set created_at = now() - interval '3 hours' where id = any($1)`, [ids]);
  expect(await renderStats(kit().db)).toMatchObject({ queued: 0, running: 0, oldestQueuedSec: null });
  // a new render is taken: the dead ones do not hold the person's slots
  await expect(requestRender({ ownerId: owner, projectId: s.projectId, versionId: s.versionId, format: 'mp3' })).resolves.toHaveProperty('jobId');
  // and the sweep settles them for good
  expect(await expireSpentRenders(kit().db, config)).toBe(3);
  const rows = (await kit().db.query(`select status, error from renders where id = any($1)`, [ids])).rows;
  expect(rows.every((x) => x.status === 'failed' && /stopped/.test(x.error))).toBe(true);
});

test('arrange() lengths of 0, below 0 or over the worker\'s limit never reach the worker as they are', async () => {
  for (const [given, sent] of [[0, 8], [-4, 8], [Number.NaN, 8], [200_000, 100_000]] as const) {
    const render = tone();
    const deps = setup({ render, inspect: async () => ({ cycles: given }) });
    const s = await song(kit().owner.id, `Weights ${sent} ${given}`);
    await requestRender({ ownerId: kit().owner.id, projectId: s.projectId, versionId: s.versionId, format: 'wav', maxSeconds: 1 });
    await drain(deps);
    expect(render.calls.map((c) => c.cycles)).toEqual([sent]);
  }
});

test('the worker refusing the request (400) is not retried; a 429 still is', async () => {
  let calls = 0;
  let alerts = 0;
  const deps = setup({ render: async () => { calls++; throw new RenderServiceError('cycles must be a positive number', 'http_400'); }, alert: async () => { alerts++; } });
  const owner = kit().owner.id;
  const s = await song();
  const { jobId } = await requestRender({ ownerId: owner, projectId: s.projectId, versionId: s.versionId, format: 'mp3' });
  await drain(deps);
  expect(calls).toBe(1);
  expect((await getRender(jobId, owner)).status).toBe('failed');
  expect(alerts).toBe(1);
});

test('a finished render of a track trashed later gives no link (its URL name may be a new track\'s)', async () => {
  const deps = setup();
  const owner = kit().owner.id;
  const old = await song(owner, 'Night Drive');
  const { jobId } = await requestRender({ ownerId: owner, projectId: old.projectId, versionId: old.versionId, format: 'mp3' });
  await drain(deps);
  expect((await getRender(jobId, owner)).status).toBe('done');
  await kit().store.remove(owner, old.slug);
  await song(owner, 'Night Drive');
  const r = await getRender(jobId, owner);
  expect(r.status).toBe('failed');
  expect(r.url).toBeUndefined();
});

test('a busy worker: a download waits its turn with no try spent and no alert, then is made; after half an hour of waiting it is a failure on our side', async () => {
  const ok = tone();
  const busy = { on: true };
  const alerts: string[] = [];
  const deps = setup({
    render: async (req: RenderServiceRequest, o: Parameters<typeof ok>[1]) => { if (busy.on) throw new RenderServiceError('busy with another render', 'busy'); return ok(req, o); },
    alert: async (m) => { alerts.push(m); },
  });
  const db = kit().db;
  const owner = kit().owner.id;
  const s = await song();
  const ask = async () => (await requestRender({ ownerId: owner, projectId: s.projectId, versionId: s.versionId, format: 'mp3' })).jobId;
  const due = () => db.query('update jobs set run_after = now() where done_at is null');
  const first = await ask();
  for (let i = 0; i < 4; i++) { await drain(deps); expect((await getRender(first, owner)).status).toBe('queued'); await due(); }
  busy.on = false;
  await drain(deps);
  expect((await getRender(first, owner)).status).toBe('done');
  expect(alerts).toEqual([]);

  busy.on = true;
  const second = await ask();
  await db.query(`update renders set created_at = now() - interval '31 minutes' where id = $1`, [second]);
  await drain(deps);
  expect((await getRender(second, owner)).status).toBe('failed');
  expect(alerts).toHaveLength(1);
});
