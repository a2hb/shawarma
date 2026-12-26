import { afterEach, expect, test, vi } from 'vitest';
import { Sandbox, SandboxBusyError, SandboxSupersededError, SandboxTimeoutError, defaultWorkers, fromProc, fromPs, schedSample } from './sandbox';

// The pool's scheduling: users in turn, capped queues, superseded checks dropped, wall-clock budgets.

const HANG = 'while (true) {}\ns("bd")';
const quick = (s: string) => `s("${s}")`;
const pools: Sandbox[] = [];
afterEach(() => { for (const p of pools.splice(0)) p.kill(); });

/** A pool with its spares started and ready; `pids` collects the pid of every child that ran a check. */
async function pool(opts: ConstructorParameters<typeof Sandbox>[0]) {
  const pids = new Set<number>();
  const p = new Sandbox({ ...opts, readRss: async (pid) => { pids.add(pid); return 50 * 1024 ** 2; }, pollMs: 50 });
  pools.push(p);
  p.prewarm();
  await Promise.all((p as unknown as { spares: Promise<unknown>[] }).spares);
  return { p, pids };
}
const inspect = (p: Sandbox, code: string, user: string, supersede?: string) =>
  p.call<{ sounds: string[] }>({ op: 'inspect', args: { code } }, { user, supersede });
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** Waits (on real time, also while setTimeout is faked) until `ok()` holds; the test's timeout bounds it. */
const realSetTimeout = globalThis.setTimeout;
const until = async (ok: () => boolean) => { while (!ok()) await new Promise((r) => realSetTimeout(r, 10)); };
const settle = <T>(pr: Promise<T>) => pr.then((v) => ({ ok: true as const, v, at: Date.now() }), (e: Error) => ({ ok: false as const, e, at: Date.now() }));

test('default workers: about half the cores, 1 to 3; CHECK_WORKERS wins', () => {
  expect(defaultWorkers({}, 1)).toBe(1);
  expect(defaultWorkers({}, 4)).toBe(2);
  expect(defaultWorkers({}, 16)).toBe(3);
  expect(defaultWorkers({ CHECK_WORKERS: '5' }, 4)).toBe(5);
  expect(defaultWorkers({ CHECK_WORKERS: 'x' }, 4)).toBe(2);
});

test('two workers: hanging songs from one user never delay another user', async () => {
  const { p } = await pool({ workers: 2, opTimeoutMs: 2000, maxTotalMs: 20_000 });
  const x = [settle(inspect(p, HANG, 'x')), settle(inspect(p, HANG, 'x')), settle(inspect(p, HANG, 'x'))];
  await new Promise((r) => setTimeout(r, 100));
  const t = Date.now();
  const y = await inspect(p, quick('sd'), 'y');
  expect(y.sounds).toEqual(['sd']);
  expect(Date.now() - t).toBeLessThan(1500); // x holds one worker at most: y got the other one at once
  for (const r of await Promise.all(x)) expect(!r.ok && r.e).toBeInstanceOf(SandboxTimeoutError);
}, 30_000);

test('one worker: another user waits for at most the one check already running', async () => {
  const { p } = await pool({ workers: 1, opTimeoutMs: 1500, maxTotalMs: 20_000 });
  const t = Date.now();
  const x1 = settle(inspect(p, HANG, 'x'));
  const x2 = settle(inspect(p, HANG, 'x'));
  const x3 = settle(inspect(p, HANG, 'x'));
  const y = await settle(inspect(p, quick('sd'), 'y'));
  expect(y.ok && y.v.sounds).toEqual(['sd']);
  expect(y.at - t).toBeLessThan(1500 + 1200); // x1, then y (users in turn), not x2 and x3 first
  const [r1, r2, r3] = await Promise.all([x1, x2, x3]);
  expect(r1.at).toBeLessThan(y.at);
  expect(r2.at).toBeGreaterThan(y.at);
  expect(r3.at).toBeGreaterThan(r2.at);
}, 30_000);

test('a newer check with the same key replaces the waiting one; other checks stay', async () => {
  const { p } = await pool({ workers: 1, opTimeoutMs: 1000, maxTotalMs: 20_000 });
  const busy = settle(inspect(p, HANG, 'x'));               // holds the worker
  await new Promise((r) => setTimeout(r, 50));
  const kept = settle(inspect(p, quick('kept'), 'x'));       // e.g. a save check: no key
  const a = settle(inspect(p, quick('a'), 'x', 'typing'));
  const b = settle(inspect(p, quick('b'), 'x', 'typing'));
  const other = settle(inspect(p, quick('o'), 'y', 'typing')); // another user's key is separate
  expect(p.queued('x')).toBe(2);
  const c = await inspect(p, quick('c'), 'x', 'typing');
  expect(c.sounds).toEqual(['c']);
  for (const r of [await a, await b]) expect(!r.ok && r.e).toBeInstanceOf(SandboxSupersededError);
  expect((await kept).ok).toBe(true);
  expect((await other).ok).toBe(true);
  expect((await busy).ok).toBe(false);
}, 30_000);

test("a user's waiting checks are capped; more are refused as busy", async () => {
  const { p } = await pool({ workers: 1, opTimeoutMs: 800, maxQueuedPerUser: 2, maxTotalMs: 20_000 });
  const running = settle(inspect(p, HANG, 'x'));
  await new Promise((r) => setTimeout(r, 50));
  const q = [settle(inspect(p, quick('a'), 'x')), settle(inspect(p, quick('b'), 'x'))];
  await expect(inspect(p, quick('c'), 'x')).rejects.toBeInstanceOf(SandboxBusyError);
  expect((await inspect(p, quick('y'), 'y')).sounds).toEqual(['y']); // other users are not affected
  for (const r of await Promise.all(q)) expect(r.ok).toBe(true);
  await running;
}, 30_000);

test('the run limit kills the child', async () => {
  const { p, pids } = await pool({ workers: 1, opTimeoutMs: 800, maxTotalMs: 20_000 });
  const t = Date.now();
  await expect(inspect(p, HANG, 'x')).rejects.toBeInstanceOf(SandboxTimeoutError);
  expect(Date.now() - t).toBeLessThan(800 + 1000);
  expect(pids.size).toBe(1);
  await new Promise((r) => setTimeout(r, 100));
  for (const pid of pids) expect(alive(pid)).toBe(false);
}, 30_000);

// A busy machine is not a hanging song, and a song that waits is (review of eb984f7). The run limit gets more time
// only while the machine really holds the child back: on Linux the time the child waited for a CPU
// (/proc/<pid>/schedstat run_delay), elsewhere a child that is runnable (state R) but did not get the CPU. At most
// one limit more. Code that waits without the CPU (a promise that never settles, a long timer, Atomics.wait) is
// stopped at the limit as hanging, as before eb984f7.
const WAITS: [string, string][] = [
  ['a promise that never settles', 'await new Promise(() => {})\ns("bd")'],
  ['a long timer', 'await new Promise((r) => setTimeout(r, 60000))\ns("bd")'],
  ['Atomics.wait', 'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000)\ns("bd")'],
  ['a wait, then an endless loop', 'await new Promise((r) => setTimeout(r, 7000)); while (true) {}\ns("bd")'],
];
/** The production settings: pre-flight 3 s in an 8 s budget, check 6 s in a 30 s budget. Real children, real readings. */
for (const [op, limitMs, maxTotalMs] of [['precheck', 3000, 8000], ['inspect', 6000, 30_000]] as const) {
  test(`${op}: a song that waits without the CPU is a hanging song, stopped within the limit plus at most one more`, async () => {
    const p = new Sandbox({ workers: WAITS.length, maxTotalMs });
    pools.push(p);
    p.prewarm();
    await Promise.all((p as unknown as { spares: Promise<unknown>[] }).spares);
    const t = Date.now();
    const got = await Promise.all(WAITS.map(([, code], i) => settle(p.call({ op, args: { code } }, { user: `w${i}` }))));
    got.forEach((r, i) => {
      expect(!r.ok && r.e, WAITS[i][0]).toBeInstanceOf(SandboxTimeoutError);
      expect(r.at - t, WAITS[i][0]).toBeLessThan(2 * limitMs + 1000);
    });
  }, 45_000);
}

/** A reader of the child's scheduling as the kernel would report it; times run from the reader's first reading. */
const sched = (f: (sinceMs: number) => { state: string; cpuMs: number; runDelayMs: number | null } | null) => {
  const first = new Map<number, number>();
  return async (pid: number) => {
    if (!first.has(pid)) first.set(pid, Date.now());
    return f(Date.now() - first.get(pid)!);
  };
};
// 550 ms of real work: over a 400 ms limit on the clock, inside the limit plus one more
const WORK = 'const t0 = Date.now(); while (Date.now() - t0 < 550) {}\ns("bd")';
// covered by injection only: what the kernel says (run delay, state). The children and the clock are real.
test('a child the machine holds back (it waited for a CPU) is checked, not refused: Linux run delay, and runnable elsewhere', async () => {
  const shapes = {
    linux: sched((ms) => ({ state: 'R', cpuMs: 0, runDelayMs: ms })),
    other: sched(() => ({ state: 'R', cpuMs: 0, runDelayMs: null })),
  };
  for (const [name, readSched] of Object.entries(shapes)) {
    const p = new Sandbox({ workers: 1, opTimeoutMs: 400, maxTotalMs: 20_000, readSched });
    pools.push(p);
    const r = await settle(p.call<{ sounds: string[] }>({ op: 'inspect', args: { code: WORK } }, { user: 'x' }));
    expect(r.ok && r.v.sounds, name).toEqual(['bd']);
  }
}, 30_000);

test('a child held back for ever ends as busy after the limit plus one more, never as a hanging song', async () => {
  for (const readSched of [sched((ms) => ({ state: 'R', cpuMs: 0, runDelayMs: ms })), sched(() => ({ state: 'R', cpuMs: 0, runDelayMs: null }))]) {
    const p = new Sandbox({ workers: 1, opTimeoutMs: 400, maxTotalMs: 20_000, readSched });
    pools.push(p);
    const t = Date.now();
    const r = await settle(p.call({ op: 'inspect', args: { code: HANG } }, { user: 'x' }));
    expect(!r.ok && r.e).toBeInstanceOf(SandboxBusyError);
    expect(r.at - t).toBeLessThan(2 * 400 + 1000);
  }
}, 30_000);

test('a waiting child (Linux: no run delay, state S) is hanging at the limit; an unreadable reading leaves it to the clock', async () => {
  const readers = [
    sched(() => ({ state: 'S', cpuMs: 0, runDelayMs: 0 })),
    sched(() => ({ state: 'S', cpuMs: 0, runDelayMs: null })),
    sched(() => null),
  ];
  for (const readSched of readers) {
    const p = new Sandbox({ workers: 1, opTimeoutMs: 400, maxTotalMs: 20_000, readSched });
    pools.push(p);
    const t = Date.now();
    const r = await settle(p.call({ op: 'inspect', args: { code: WAITS[0][1] } }, { user: 'x' }));
    expect(!r.ok && r.e).toBeInstanceOf(SandboxTimeoutError);
    expect(r.at - t).toBeLessThan(400 + 600);
  }
}, 30_000);

test('scheduling readings: /proc stat and schedstat on Linux, ps elsewhere; null when they cannot be read', async () => {
  // a real /proc/<pid>/stat line (the name in brackets may hold spaces and brackets): state R, utime 123, stime 45 ticks
  expect(fromProc('4242 (node (x) y) R 1 4242 4242 0 -1 4194560 3000 0 0 0 123 45 0 0 20 0 11 0 99 1000 2000', '81234567 2500000000 77\n'))
    .toEqual({ state: 'R', cpuMs: 1680, runDelayMs: 2500 });
  expect(fromProc('4242 (node) S 1 4242 4242 0 -1 4194560 3000 0 0 0 1 2 0 0 20 0 11 0 99 1000 2000', null)).toEqual({ state: 'S', cpuMs: 30, runDelayMs: null });
  expect(fromProc(null, '1 2 3')).toBeNull();
  expect(fromProc('garbage', null)).toBeNull();
  expect(fromPs('R+     0:00.08\n')).toEqual({ state: 'R', cpuMs: 80, runDelayMs: null });
  expect(fromPs('S   1:02.50')).toEqual({ state: 'S', cpuMs: 62_500, runDelayMs: null });
  expect(fromPs('Ss  01:00:01.00')).toEqual({ state: 'S', cpuMs: 3_601_000, runDelayMs: null });
  expect(fromPs('R 1-00:00:00')).toEqual({ state: 'R', cpuMs: 86_400_000, runDelayMs: null });
  expect(fromPs('')).toBeNull();
  const own = await schedSample(process.pid);
  expect(own?.state).toMatch(/^[A-Z]$/);   // (it waits for ps while it asks: S here)
  expect(own!.cpuMs).toBeGreaterThan(0);
  expect(await schedSample(2 ** 22 + 12345)).toBeNull();   // no such process
});

// The budget is a setTimeout in this process, so it runs on fake time here: the test decides when 1 s has
// passed, and how slowly children start or run on a busy machine changes nothing (CI run 3520: the last
// check, which needs a freshly started child, took over the 1 s budget on the shared runner and failed
// as busy). Children, IPC and the memory poll (setInterval) stay real.
test('the wall-clock budget answers busy in time, for a running check (child killed) and a waiting one', async () => {
  const { p, pids } = await pool({ workers: 1, opTimeoutMs: 10_000, maxTotalMs: 1000 });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const running = settle(inspect(p, HANG, 'x'));
    const waiting = settle(inspect(p, quick('w'), 'y'));
    let answered = 0;
    void running.then(() => answered++);
    void waiting.then(() => answered++);
    // the hanging song is running in its child (the memory poll has seen it), the other check waits
    await until(() => pids.size === 1);
    expect(p.queued('y')).toBe(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(answered).toBe(0);
    // the budget runs out: both answer busy at once, long before the 10 s run limit
    await vi.advanceTimersByTimeAsync(1);
    const [r, w] = await Promise.all([running, waiting]);
    expect(!r.ok && r.e).toBeInstanceOf(SandboxBusyError);
    expect(!w.ok && w.e).toBeInstanceOf(SandboxBusyError);
    expect(p.queued('y')).toBe(0);
    // its child is killed (and reaped): waited for, not assumed after a fixed pause
    await until(() => [...pids].every((pid) => !alive(pid)));
    // the pool goes on (this check's own budget only runs on fake time, so a slow child start is fine)
    expect((await inspect(p, quick('after'), 'y')).sounds).toEqual(['after']);
  } finally {
    vi.useRealTimers();
  }
}, 30_000);
