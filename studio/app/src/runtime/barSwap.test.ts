import { expect, test, vi } from 'vitest';
import { createBarSwap, nextBarLine, onTurn, swapFadeSec, turnOfBus, SWAP_FADE_SEC } from './barSwap';

test('the next bar line is a whole cycle, far enough ahead for the scheduler', () => {
  expect(nextBarLine(3.2, 0.5)).toBe(4);
  expect(nextBarLine(3.0, 0.5)).toBe(4);            // on the line: the lead pushes it to the next one
  expect(nextBarLine(3.95, 0.5)).toBe(5);           // 0.05 of a bar is 0.1 s at 0.5 cps: too close
  expect(nextBarLine(3.5, 0.5, 0)).toBe(4);
  expect(nextBarLine(4, 0.5, 0)).toBe(4);
  expect(nextBarLine(-2, 0.5)).toBe(0);
});

test('the fade is over before the bar after the switch', () => {
  expect(swapFadeSec(0.5)).toBe(SWAP_FADE_SEC);
  expect(swapFadeSec(2)).toBeCloseTo(0.45);
  expect(swapFadeSec(0)).toBe(SWAP_FADE_SEC);
});

test('a turn moves a note to buses of its own, the duck bus with it', () => {
  expect(onTurn({ s: 'bd' }, 0)).toEqual({ s: 'bd' });
  expect(onTurn({ s: 'bd' }, 1)).toEqual({ s: 'bd', orbit: 1001 });
  expect(onTurn({ s: 'bd', orbit: 3, duckorbit: 2 }, 2)).toEqual({ s: 'bd', orbit: 2003, duckorbit: 2002 });
  expect(onTurn('bd', 2)).toBe('bd');
  expect([0, 1, 999, 1000, 1001, 2003].map(turnOfBus)).toEqual([0, 0, 0, 1, 1, 2]);
});

// a pattern stand-in that records what was done to it
type Fake = { name: string; ops: string[]; late(n: number): Fake; withValue(f: (v: unknown) => unknown): Fake; filterHaps(f: (h: any) => boolean): Fake; keep?: (h: any) => boolean; turn?: number };
const pat = (name: string, ops: string[] = []): Fake => ({
  name, ops,
  late(n) { return pat(name, [...ops, `late ${n}`]); },
  withValue(f) { const p = pat(name, [...ops, 'buses']); p.turn = turnOfBus((f({}) as { orbit?: number }).orbit ?? 0); return p; },
  filterHaps(f) { const p = pat(name, [...ops, 'filter']); p.keep = f; p.turn = this.turn; return p; },
});
const hap = (begin: number) => ({ whole: { begin: { valueOf: () => begin } } });
function rig(o: { playing: boolean; now: number; cps?: number }) {
  const gains = new Map<number, { value: number; cancelScheduledValues: ReturnType<typeof vi.fn>; setValueAtTime: ReturnType<typeof vi.fn>; linearRampToValueAtTime: ReturnType<typeof vi.fn> }>();
  const bus = (n: number) => { const g = { value: 1, cancelScheduledValues: vi.fn(), setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() }; gains.set(n, g); return { output: { gain: g } }; };
  const sch: any = { now: () => o.now, cps: o.cps ?? 0.5, pattern: o.playing ? pat('old') : null, num_cycles_at_cps_change: 0, seconds_at_cps_change: 0, latency: 0.1 };
  const nodes: Record<string, any> = { 1: bus(1), 1001: bus(1001), 2001: bus(2001) };
  const stacked: Fake[][] = [];
  const swap = createBarSwap({
    scheduler: () => sch, playing: () => o.playing, context: () => ({ currentTime: o.now / (o.cps ?? 0.5) }) as AudioContext,
    buses: () => nodes, stack: (...p: Fake[]) => { stacked.push(p); return pat('stack'); },
  });
  return { swap, sch, gains, stacked, o };
}

test('from silence a swap is a plain play: the code as it is, from the start', () => {
  const r = rig({ playing: false, now: 0 });
  const code = pat('new');
  r.swap.ask(true);
  expect(r.swap.edit(code)).toBe(code);
  expect(r.swap.place()).toEqual({ at: 0, fadeSec: 0 });
  expect(r.swap.live()).toBe(false);
});

test('a plain play while something plays is left alone', () => {
  const r = rig({ playing: true, now: 2.3 });
  const code = pat('new');
  expect(r.swap.edit(code)).toBe(code);
  expect(r.stacked).toEqual([]);
});

test('restart: the new code plays from its own start at the next bar line; what played stops there and its buses fade', () => {
  vi.useFakeTimers();
  const r = rig({ playing: true, now: 2.3 });
  r.swap.ask(true);
  r.swap.edit(pat('track'));
  expect(r.swap.place()).toEqual({ at: 3, fadeSec: SWAP_FADE_SEC });
  const [old, next] = r.stacked[0];
  expect(old.name).toBe('old');
  expect([2.9, 3, 3.5].map((b) => old.keep!(hap(b)))).toEqual([true, false, false]);
  expect(next.ops).toEqual(['late 3', 'buses', 'filter']);
  expect(next.turn).toBe(1);
  expect([2.9, 3, 3.5].map((b) => next.keep!(hap(b)))).toEqual([false, true, true]);
  // the old buses (turn 0) ramp to 0 from the bar line on the audio clock (cycle 3 at 0.5 cps = 6 s, + 0.1 s latency)
  const g = r.gains.get(1)!;
  expect(g.setValueAtTime).toHaveBeenCalledWith(1, 6.1);
  expect(g.linearRampToValueAtTime).toHaveBeenCalledWith(0, 6.1 + SWAP_FADE_SEC);
  // the new buses are open, and the third turn is not touched
  expect(r.gains.get(1001)!.setValueAtTime).toHaveBeenCalledWith(1, expect.any(Number));
  expect(r.gains.get(2001)!.linearRampToValueAtTime).not.toHaveBeenCalled();
  vi.useRealTimers();
});

test('new code at another tempo (a starter at 100 BPM, the track at 120): what went out fades at the bar line where the scheduler plays the new code, not before it', async () => {
  // The real scheduler. The new code's setcpm() changes its tempo at once, but its clock takes the new tempo from its
  // next tick on; a swap made between the two must place the fade where that tick will put the bar line. Before: the
  // fade used the old reference with the new tempo and came up to a bar early, a hole in the sound (fastSound.spec.ts).
  const { Cyclist } = await import('@strudel/core');
  let clock = 0;
  let tick: () => void = () => {};
  const sch: any = new Cyclist({ getTime: () => clock, onTrigger: () => {}, setInterval: (f: () => void) => { tick = f; return 1; }, clearInterval: () => {} });
  sch.setCps(100 / 4 / 60);
  sch.setPattern({ ...pat('starter'), queryArc: () => [] });
  await sch.start();
  for (let i = 0; i < 40; i++) { clock += 0.1; tick(); }   // the starter has played 4 s (1.7 bars)
  const g = { value: 1, cancelScheduledValues: vi.fn(), setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() };
  const swap = createBarSwap({
    scheduler: () => sch, playing: () => true, context: () => ({ currentTime: clock }) as AudioContext,
    buses: () => ({ 1: { output: { gain: g as unknown as AudioParam } } } as unknown as Record<string, { output?: GainNode }>), stack: (...p: Fake[]) => p[0],
  });
  sch.setCps(0.5);                                         // the track's setcpm(30), run by its evaluation
  swap.ask(true);
  swap.edit(pat('track'));
  const { at } = swap.place();
  const fadeAt = g.linearRampToValueAtTime.mock.calls[0][1] - SWAP_FADE_SEC;
  clock += 0.1; tick();                                    // the scheduler takes the new tempo
  const barLine = (at - sch.num_cycles_at_cps_change) / sch.cps + sch.seconds_at_cps_change + sch.latency;
  expect(fadeAt).toBeCloseTo(barLine, 6);
  sch.stop();
});

test('the same track with more parts is taken as it is (the app has put it at the track\'s place): only the buses turn', () => {
  vi.useFakeTimers();
  const r = rig({ playing: true, now: 2.3 });
  r.swap.ask(true);
  r.sch.pattern = r.swap.edit(pat('step 1'));
  r.o.now = 5.4;                                  // step 1 sounds since bar 3
  r.swap.ask(false);
  r.swap.edit(pat('step 2'));
  expect(r.swap.place()).toMatchObject({ at: 6 });
  const [old, next] = r.stacked[1];
  expect(old.name).toBe('step 1');                // only the part that sounds, not the whole stack again
  expect(next.ops).toEqual(['buses', 'filter']);
  expect(next.turn).toBe(2);
  vi.useRealTimers();
});

test('a second swap before the first came in takes its place: what sounds is still the old code, on its buses', () => {
  vi.useFakeTimers();
  const r = rig({ playing: true, now: 2.3 });
  r.swap.ask(true);
  r.sch.pattern = r.swap.edit(pat('step 1'));
  r.o.now = 2.5;                                  // bar 3 has not come yet
  r.swap.ask(false);
  r.swap.edit(pat('step 2'));
  const [old, next] = r.stacked[1];
  expect(old.name).toBe('old');
  expect(next.name).toBe('step 2');
  expect(next.turn).toBe(1);
  expect(r.swap.place()).toMatchObject({ at: 3 });
  vi.useRealTimers();
});

test('after a swap, a plain play opens the track\'s own buses again; a stop forgets the swap', () => {
  vi.useFakeTimers();
  const r = rig({ playing: true, now: 2.3 });
  r.swap.ask(true);
  r.sch.pattern = r.swap.edit(pat('step 1'));
  expect(r.swap.live()).toBe(true);
  const own = r.gains.get(1)!;
  own.setValueAtTime.mockClear();
  const code = pat('plain');
  expect(r.swap.edit(code)).toBe(code);
  expect(own.setValueAtTime).toHaveBeenCalledWith(1, expect.any(Number));
  expect(r.gains.get(1001)!.linearRampToValueAtTime).toHaveBeenCalledWith(0, expect.any(Number));
  expect(r.swap.live()).toBe(false);
  // a stop: the next swap is from silence
  r.swap.ask(true); r.sch.pattern = r.swap.edit(pat('again'));
  r.swap.reset();
  expect(r.swap.live()).toBe(false);
  vi.useRealTimers();
});

test('an evaluation that failed leaves no swap waiting for the next play', () => {
  const r = rig({ playing: true, now: 2.3 });
  r.swap.ask(true);
  r.swap.done();
  const code = pat('plain');
  expect(r.swap.edit(code)).toBe(code);
});

test('a board scene is a swap from its own start with its own fade; the track\'s own buses (turn 0) are never a swap\'s', () => {
  vi.useFakeTimers();
  const r = rig({ playing: true, now: 2.3, cps: 0.25 });
  r.swap.ask(true, 1.5);
  r.sch.pattern = r.swap.edit(pat('scene Fight'));
  expect(r.swap.place()).toEqual({ at: 3, fadeSec: 1.5 });   // a 4 s bar: the whole 1.5 s
  // scene after scene: the buses go round turns 1, 2, 3 and never back onto the track's own
  const turns: number[] = [r.stacked[0][1].turn!];
  for (const [i, now] of [6.4, 9.4, 12.4, 15.4].entries()) {
    r.o.now = now;
    r.swap.ask(true, 1.5);
    r.sch.pattern = r.swap.edit(pat(`scene ${i}`));
    turns.push(r.stacked.at(-1)![1].turn!);
  }
  expect(turns).toEqual([1, 2, 3, 1, 2]);
  // a fast bar keeps the fade inside it, as for any swap
  const quick = rig({ playing: true, now: 2.3, cps: 2 });
  quick.swap.ask(true, 1.5);
  quick.swap.edit(pat('scene'));
  expect(quick.swap.place().fadeSec).toBeCloseTo(0.45);
  vi.useRealTimers();
});

test('a scene switch and a reply\'s part never fight: the later one takes the place of one that has not come in yet', () => {
  vi.useFakeTimers();
  const r = rig({ playing: true, now: 2.3 });
  // the board asks for Boss; before its bar line a reply's part (the same helper) comes: Boss gives way, what sounds stays
  r.swap.ask(true, 1.5);
  r.sch.pattern = r.swap.edit(pat('scene Boss'));
  r.o.now = 2.6;
  r.swap.ask(false);
  r.sch.pattern = r.swap.edit(pat('part'));
  const [out, next] = r.stacked[1];
  expect(out.name).toBe('old');
  expect(next.name).toBe('part');
  expect(next.turn).toBe(1);
  expect(r.swap.place()).toEqual({ at: 3, fadeSec: SWAP_FADE_SEC });
  // and the other way: a part sounds, then a scene is asked: the scene comes in after the part, at the next bar line
  r.o.now = 3.4;
  r.swap.ask(true, 1.5);
  r.swap.edit(pat('scene Rest'));
  const [out2, next2] = r.stacked[2];
  expect(out2.name).toBe('part');
  expect(next2.ops).toEqual(['late 4', 'buses', 'filter']);
  expect(next2.turn).toBe(2);
  vi.useRealTimers();
});

// The scheduler had already handed B's first notes to the audio clock (its query ran past the bar line): B has
// started. C must follow B, not take its place "as pending" (B's downbeat would sound over A, A would play one more
// bar, then C)
test('a swap whose bar line the scheduler already queried past has started: the next one follows it', () => {
  vi.useFakeTimers();
  const r = rig({ playing: true, now: 2.3 });
  r.swap.ask(true);
  r.sch.pattern = r.swap.edit(pat('B'));
  expect(r.swap.place()).toMatchObject({ at: 3 });
  // 0.1 s before bar 3: the last query ended past it (B's downbeat is on the audio clock)
  r.o.now = 2.95;
  r.sch.lastEnd = 3.05;
  r.swap.ask(true);
  r.swap.edit(pat('C'));
  const [out, next] = r.stacked[1];
  expect(out.name).toBe('B');                     // B goes on until C's bar line
  expect(out.keep!(hap(3.5))).toBe(true);
  expect(out.keep!(hap(4))).toBe(false);
  expect(next.ops).toEqual(['late 4', 'buses', 'filter']);
  expect(next.turn).toBe(2);
  expect(r.swap.place()).toMatchObject({ at: 4 });
  // the same tap while the query has NOT reached bar 3: B is still pending and C takes its place over A
  const p = rig({ playing: true, now: 2.3 });
  p.swap.ask(true);
  p.sch.pattern = p.swap.edit(pat('B'));
  p.o.now = 2.6;
  p.sch.lastEnd = 2.7;
  p.swap.ask(true);
  p.swap.edit(pat('C'));
  expect(p.stacked[1][0].name).toBe('old');
  expect(p.stacked[1][1].turn).toBe(1);
  vi.useRealTimers();
});

test('a swap to another tempo: what plays keeps its own tempo up to the bar line, the new one starts there (a tap on the tempo)', async () => {
  const { Cyclist, pure, note, stack } = await import('@strudel/core') as any;
  let clock = 0;
  let tick: () => void = () => {};
  const heard: { bar: number; sec: number }[] = [];
  const sch: any = new Cyclist({
    getTime: () => clock, setInterval: (f: () => void) => { tick = f; return 1; }, clearInterval: () => {},
    onTrigger: (hap: any, _d: number, _l: number, _c: number, t: number) => { if (hap.value.note !== undefined) heard.push({ bar: Number(hap.whole.begin), sec: t }); },
  });
  const beat = note(60).fast(4);
  sch.setCps(0.5);
  sch.setPattern(beat);
  await sch.start();
  const run = (sec: number) => { for (let i = 0; i < sec * 10; i++) { clock += 0.1; tick(); } };
  run(3);
  const swap = createBarSwap({
    scheduler: () => sch, playing: () => true, context: () => ({ currentTime: clock }) as AudioContext, buses: () => ({}),
    stack: (...p: any[]) => stack(...p), tempo: (cps, at) => pure({ cps }).filterHaps((h: any) => Number(h.whole.begin) === at),
  });
  swap.ask(false);
  sch.setCps(0.25);                    // the new code's setcpm(15), run by its evaluation
  sch.setPattern(swap.edit(beat));
  const { at } = swap.place();
  expect(swap.cps()).toBe(0.25);       // what the code says, for the app
  expect(sch.cps).toBe(0.5);           // what still plays
  run(8);
  const gaps = heard.slice(1).map((h, i) => ({ bar: h.bar, sec: h.sec - heard[i].sec }));
  // (the scheduler takes a new tempo at the end of its 0.05 s step: that much of the first note's gap, here at half tempo)
  for (const g of gaps) expect(Math.abs(g.sec - (g.bar <= at ? 0.5 : 1)), `before bar ${g.bar}`).toBeLessThan(0.051);
  expect(gaps.filter((g) => g.bar > at).length).toBeGreaterThan(3);
  expect(heard.map((h) => h.bar)).toEqual(heard.map((_, i) => i / 4));   // no note lost or said twice
  sch.stop();
});
