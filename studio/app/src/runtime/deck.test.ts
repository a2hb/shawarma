import { expect, test } from 'vitest';
import { AHEAD_HIDDEN_SEC, createDeck, FADE_SEC, notesOf, type DeckScene, type DeckState } from './deck';
import { turnOfBus } from './barSwap';

/** A pattern stand-in: `hits` of [bar in the cycle, length, value], every bar. */
type Hit = [number, number, Record<string, unknown>];
const frac = (n: number) => ({ valueOf: () => n });
const pat = (hits: Hit[], every = 1) => ({
  queryArc(a: number, b: number) {
    const out: any[] = [];
    for (let c = Math.floor((a - 8) / every) * every; c < b; c += every) for (const [at, len, value] of hits) {
      const x = c + at;
      if (c >= 0 && x < b && x + len > a) out.push({ whole: { begin: frac(x), end: frac(x + len) }, value: { ...value } });
    }
    return out;
  },
});
const TAVERN = pat([[0, 0.25, { s: 'harp', note: 50 }], [0.5, 0.25, { s: 'harp', note: 57 }]]);
const FIGHT = pat([[0, 0.25, { s: 'bd' }], [0.25, 0.25, { s: 'sd' }], [0.5, 0.25, { s: 'bd' }], [0, 1, { s: 'brass', note: 38 }]]);
const scene = (id: string, p = TAVERN, cps = 0.5, strength: 1 | 2 | 3 | 4 = 3): DeckScene => ({ id, pat: p, cps, seed: 1, strength });

function rig(o: { hidden?: boolean; latency?: number } = {}) {
  let t = 100;
  const epoch0 = 1_000_000;
  const heard: { s: string; at: number; turn: number; sec: number }[] = [];
  const fades: { out: number | null; into: number | null; at: number; sec: number }[] = [];
  const states: DeckState[] = [];
  const flags = { hidden: o.hidden ?? false, drift: 0 };
  const deck = createDeck({
    now: () => t, latency: () => o.latency ?? 0, epoch: () => epoch0 + (t - 100) * 1000 + flags.drift, hidden: () => flags.hidden,
    sound: (v, at, sec) => { heard.push({ s: String(v.s), at, turn: turnOfBus(v.orbit as number), sec }); },
    fade: (out, into, at, sec) => { fades.push({ out, into, at, sec }); }, changed: (s) => states.push(s),
  });
  const run = (sec: number, step = 0.05) => { for (const end = t + sec; t < end - 1e-9;) { t += step; deck.tick(); } };
  const music = () => heard.filter((h) => h.s !== 'pink' && h.s !== 'sine');
  return { deck, heard, music, fades, states, flags, run, now: () => t, epoch0 };
}

test('from silence a scene sounds at once, and runs on past any loop', () => {
  const r = rig();
  const p = r.deck.play(scene('tavern'));
  expect(p.at - 100).toBeLessThan(0.1);
  r.run(20);
  const at = r.music().map((h) => +(h.at - p.at).toFixed(3));
  expect(at.slice(0, 5)).toEqual([0, 1, 2, 3, 4]);          // two notes a bar, two seconds a bar
  expect(new Set(at).size).toBe(at.length);                 // nothing handed over twice
  expect(r.states.at(-1)).toMatchObject({ scene: 'tavern', cps: 0.5 });
});

test('another scene comes in on the bar line, at its own tempo, while the old one fades', () => {
  const r = rig();
  const a = r.deck.play(scene('tavern'));
  r.run(4.7);
  const b = r.deck.play(scene('fight', FIGHT, 0.75));
  expect(b.at).toBeCloseTo(a.at + 6, 5);                    // the next line of a two-second bar
  expect(r.fades.at(-1)).toMatchObject({ at: b.at, sec: FADE_SEC });
  r.run(6);
  const after = r.music().filter((h) => h.at >= b.at - 1e-6);
  expect(after.some((h) => h.s === 'harp')).toBe(false);
  expect(after.filter((h) => h.s === 'brass').map((h) => +(h.at - b.at).toFixed(3)).slice(0, 3)).toEqual([0, 1.333, 2.667]);
  // up to the line the old scene plays on: no hole
  expect(r.music().filter((h) => h.s === 'harp').at(-1)!.at).toBeCloseTo(a.at + 5, 5);
});

test('a change of mind before the line: the scene tapped last comes in on the same line, the other never sounds', () => {
  const r = rig();
  const a = r.deck.play(scene('tavern'));
  r.run(2.5);
  r.deck.play(scene('fight', FIGHT));
  r.run(0.2);
  const c = r.deck.play(scene('rest', pat([[0, 1, { s: 'choir', note: 60 }]])));
  expect(c.at).toBeCloseTo(a.at + 4, 5);
  r.run(4);
  expect(r.music().some((h) => h.s === 'bd' || h.s === 'brass')).toBe(false);
  expect(r.music().some((h) => h.s === 'choir')).toBe(true);
});

test('strength moves on the bar line, and a long part that joins is heard from there', () => {
  const r = rig();
  const long = pat([[0, 4, { s: 'strings', note: 50, heat: [3, 4] }]], 4);
  const both = { queryArc: (a: number, b: number) => [...TAVERN.queryArc(a, b), ...long.queryArc(a, b)] };
  const p = r.deck.play(scene('dungeon', both, 0.5, 1));
  r.run(2.5);
  expect(r.music().some((h) => h.s === 'strings')).toBe(false);
  const s = r.deck.strength(3)!;
  expect(s.bar).toBe(2);
  r.run(3);
  const joined = r.music().filter((h) => h.s === 'strings');
  expect(joined).toHaveLength(1);
  expect(joined[0].at).toBeCloseTo(p.at + 4, 2);
  expect(joined[0].sec).toBeCloseTo(4, 2);                  // what is left of its four bars
});

test('in step with other browsers: a scene that began earlier is joined at its place, whatever the latency', () => {
  const host = rig();
  const a = host.deck.play(scene('fight', FIGHT));
  const late = rig({ latency: 0.05 });
  late.run(7.3);                                            // opened 7.3 s later
  const p = late.deck.play(scene('fight', FIGHT), { startMs: a.atMs });
  expect(p.at).toBeLessThan(late.now() + 0.1);
  late.run(4);
  host.run(12);
  // the same hits at the same moment of the page's clock (the late one sends them 50 ms sooner, for its slower output)
  const heardAt = (r: ReturnType<typeof rig>, lat: number) => r.music().filter((h) => h.s === 'bd' && h.at > late.now() - 2 && h.at < late.now()).map((h) => +(h.at + lat).toFixed(3));
  expect(heardAt(late, 0.05).length).toBeGreaterThan(1);
  expect(heardAt(host, 0)).toEqual(expect.arrayContaining(heardAt(late, 0.05)));
  // and the long note that was sounding is there from the start
  expect(late.music().filter((h) => h.s === 'brass')[0].at).toBeCloseTo(p.at, 2);
});

test('two clocks drift: a small difference goes little by little, a large one at once', () => {
  const r = rig();
  const a = r.deck.play(scene('fight', FIGHT), { startMs: r.epoch0 });
  r.run(2);
  r.flags.drift = 20;
  expect(Math.abs(r.deck.follow(a.atMs))).toBeGreaterThan(0.015);
  for (let i = 0; i < 20; i++) r.deck.follow(r.epoch0);
  expect(Math.abs(r.deck.follow(r.epoch0))).toBeLessThan(0.001);
  r.flags.drift = 5000;
  r.deck.follow(r.epoch0);
  expect(Math.abs(r.deck.follow(r.epoch0))).toBeLessThan(0.001);
});

test('a hidden page works seconds ahead, so timers at one a second leave no hole', () => {
  const r = rig({ hidden: true });
  const p = r.deck.play(scene('tavern'));
  r.run(20, 1.5);
  const at = r.music().map((h) => Math.round((h.at - p.at) * 100) / 100).sort((x, y) => x - y);
  for (let i = 1; i < 15; i++) expect(at[i] - at[i - 1]).toBeCloseTo(1, 1);
  // a scene asked for now waits for the first line that was not handed over yet
  const b = r.deck.play(scene('fight', FIGHT));
  expect(b.at).toBeGreaterThan(r.now() + AHEAD_HIDDEN_SEC - 2);
  r.run(8, 1.5);
  expect(r.music().filter((h) => h.s === 'harp').every((h) => h.at < b.at + 1e-6)).toBe(true);
});

test('a tune laid over the scene starts on a bar line and goes with it when the scene changes', () => {
  const r = rig();
  const a = r.deck.play(scene('tavern'));
  r.run(1);
  const l = r.deck.lay('villain', [{ bar: 0, len: 1, value: { s: 'horn', note: 45 } }, { bar: 5, len: 1, value: { s: 'horn', note: 46 } }])!;
  expect(l.bar).toBe(1);
  r.run(3);
  expect(r.music().filter((h) => h.s === 'horn').map((h) => h.at - a.at)).toEqual([expect.closeTo(2, 3)]);
  r.deck.play(scene('fight', FIGHT));
  r.run(10);
  expect(r.music().filter((h) => h.s === 'horn')).toHaveLength(1);
});

test('an ending plays alone: the scene is silent under it and then goes on', () => {
  const r = rig();
  const a = r.deck.play(scene('fight', FIGHT));
  r.run(1);
  expect(r.deck.lay('win', [{ bar: 0, len: 2, value: { s: 'horn', note: 60 } }], 2)!.bar).toBe(1);
  r.run(9);
  const kicks = r.music().filter((h) => h.s === 'bd').map((h) => Math.floor((h.at - a.at) / 2 + 1e-6));
  expect(kicks).toContain(0);
  expect(kicks).not.toContain(1);
  expect(kicks).not.toContain(2);
  expect(kicks).toContain(3);
});

test('together: a change is told well before it is heard, from silence too, and the host keeps to the page clock', () => {
  const r = rig();
  r.deck.together(0.7);
  const a = r.deck.play(scene('fight', FIGHT));
  expect(a.at).toBeGreaterThanOrEqual(0.7);
  r.run(a.at + 1.5);
  const now = r.deck.state().startMs;
  const b = r.deck.play(scene('calm', FIGHT));
  expect(b.at - (a.at + 1.5)).toBeGreaterThanOrEqual(0.69);
  expect(now).toBeGreaterThan(0);
  expect(r.deck.follow(r.deck.state().startMs + 3)).toBeCloseTo(0.003, 3);
});

test('off: the scene plays on under the fade, then nothing more is handed over', () => {
  const r = rig();
  r.deck.play(scene('tavern'));
  r.run(3);
  r.deck.stop(2.5);
  expect(r.deck.playing()).toBe(false);
  expect(r.states.at(-1)!.scene).toBeNull();
  const off = r.now();
  r.run(6);
  const last = r.music().at(-1)!.at;
  expect(last).toBeGreaterThan(off + 1.4);
  expect(last).toBeLessThan(off + 2.5);
  expect(r.deck.busy()).toBe(false);
  expect(r.fades.at(-1)).toMatchObject({ into: null, sec: 2.5 });
});

test('notesOf: what starts in the window, and with `held` what still sounds', () => {
  const p = pat([[0, 2, { s: 'pad', note: 40 }]], 2);
  expect(notesOf(p, 1, 2)).toEqual([]);
  expect(notesOf(p, 1, 1.0001, true)).toEqual([{ bar: 1, len: 1, value: { s: 'pad', note: 40 } }]);
});

test('a scene tapped while the last one still fades out starts at once', () => {
  const r = rig();
  r.deck.play(scene('tavern'));
  r.run(4);
  r.deck.stop(2.5);
  r.run(0.5);
  const p = r.deck.play(scene('fight', FIGHT));
  expect(p.at - r.now()).toBeLessThan(0.1);
  r.run(3);
  expect(r.states.at(-1)?.scene).toBe('fight');
  expect(r.music().some((h) => h.s === 'bd' && h.at >= p.at)).toBe(true);
});
