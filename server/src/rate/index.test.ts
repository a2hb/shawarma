import { beforeEach, expect, it, vi } from 'vitest';
const check = vi.hoisted(() => ({ inspect: vi.fn(), queryNotes: vi.fn() }));
vi.mock('../check/client', () => check);
import { acceptTrack, rateTrack } from './index';

const sections = [{ startCycle: 0, cycles: 4, label: 'a' }, { startCycle: 4, cycles: 4, label: 'b' }];
const roots = [48, 45, 41, 43];
const notes = Array.from({ length: 8 }, (_, b) => [
  [b, b + 1, roots[b % 4], 'piano', 0.4], [b, b + 1, roots[b % 4] + 7, 'piano', 0.4], ...(b >= 4 ? [[b, b + 0.2, null, 'bd', 1], [b + 0.5, b + 0.7, null, 'sd', 1]] : []),
]).flat();
const RATE = 8000;
/** 16 s of a changing tone as the render worker sends it: interleaved float32, in chunks that do not end on a frame. */
const render = vi.fn(async (req: any, o: any) => {
  const n = Math.round(req.maxSeconds * RATE), b = Buffer.alloc(n * 8);
  for (let i = 0; i < n; i++) { const t = i / RATE, x = 0.2 * Math.sin(2 * Math.PI * [110, 146, 196, 130][Math.floor(t / 2) % 4] * t) + 0.12 * Math.sin(2 * Math.PI * 900 * t); b.writeFloatLE(x, i * 8); b.writeFloatLE(x, i * 8 + 4); }
  for (let at = 0; at < b.length; at += 1001) await o.onPcm(b.subarray(at, at + 1001));
  return { sampleRate: RATE, seconds: req.maxSeconds, missing: missing.slice() } as any;
});
let missing: string[] = [];
const who = { user: 't' }, track = { code: 's("bd")', request: 'a calm beat' };
beforeEach(() => {
  missing = [];
  check.inspect.mockResolvedValue({ ok: true, map: { sections }, issues: [] });
  check.queryNotes.mockResolvedValue({ cps: 0.5, notes, clipped: false });
  render.mockClear();
});

it('rates the notes alone: the sound and the fit stay unknown', async () => {
  const r = await rateTrack(track, { who });
  expect(r.scores.harmony).toBeGreaterThan(8);
  expect([r.scores.mix, r.scores.fit]).toEqual([null, null]);
});
it('renders the whole track and accepts a clean one', async () => {
  const v = await acceptTrack(track, { who, render });
  expect(render.mock.calls[0][0]).toMatchObject({ cycles: 8, maxSeconds: 16 });
  expect(v).toMatchObject({ ok: true, why: [] });
  expect(v.rating.scores.mix).not.toBeNull();
});
it('refuses a track that does not run, without rendering it', async () => {
  check.inspect.mockResolvedValue({ ok: false, error: 'x is not defined', map: null, issues: [] });
  expect(await acceptTrack(track, { who, render })).toMatchObject({ ok: false, why: ['x is not defined'], rating: { total: 0 } });
  expect(render).not.toHaveBeenCalled();
});
it('refuses missing sounds, and a layer that is never heard', async () => {
  missing = ['zurna'];
  expect((await acceptTrack(track, { who, render })).why.join()).toContain('zurna');
  expect((await acceptTrack({ ...track, code: 's("bd*4")\nnote("c3").s("piano")' }, { who })).why.join()).toMatch(/line 1 .*never heard/);
});
