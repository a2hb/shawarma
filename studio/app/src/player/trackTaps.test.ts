// A tap on the track's controls: the code changes at once, what plays follows, one saved version per tap, Undo.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createTrackTaps, isCodeError, SAVE_AFTER_MS, type TapsHost } from './trackTaps';

const TRACK = 'setcpm(120/4)\nconst beat = s("bd*4")\nconst bass = note("c2").s("sawtooth").gain(.3)\nstack(beat, bass)\n';

function rig(over: Partial<TapsHost> = {}) {
  const r = { code: TRACK, saved: TRACK as string | null, playing: true, swaps: [] as string[], saves: [] as [string, string][], errors: [] as string[] };
  const host: TapsHost = {
    projectId: () => 'p1',
    getCode: () => r.code,
    setCode: (c) => { r.code = c; },
    savedCode: () => r.saved,
    onSaved: (c) => { r.saved = c; },
    isPlaying: () => r.playing,
    swap: async (c) => { r.swaps.push(c); },
    check: async () => null,
    save: async (_id, c, m) => { r.saves.push([m, c]); },
    onError: (m) => { r.errors.push(m); },
    ...over,
  };
  return Object.assign(r, { taps: createTrackTaps(host) });
}
const settle = async (ms = SAVE_AFTER_MS + 10) => { await vi.advanceTimersByTimeAsync(ms); };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

test('a tap: the code at once, the sound, then one version named after it', async () => {
  const r = rig();
  r.taps.tap({ kind: 'tempo', bpm: 125 }, 'Tempo 125 BPM');
  expect(r.code).toContain('setcpm(125/4)');
  await settle();
  expect(r.swaps).toEqual([r.code]);
  expect(r.saves).toEqual([['Tempo 125 BPM', r.code]]);
  expect(r.saved).toBe(r.code);
});

test('quick taps on one control are one version, on two controls two; Undo goes back one tap at a time', async () => {
  const r = rig();
  r.taps.tap({ kind: 'tempo', bpm: 125 }, 'Tempo 125 BPM');
  r.taps.tap({ kind: 'tempo', bpm: 130 }, 'Tempo 130 BPM');
  r.taps.tap({ kind: 'mute', part: 'const:bass', on: true }, 'Bass off');
  await settle();
  expect(r.saves.map((s) => s[0])).toEqual(['Tempo 130 BPM', 'Bass off']);
  expect(r.taps.state().undo).toBe('Bass off');
  r.taps.undo();
  expect(r.code).toContain('setcpm(130/4)');
  expect(r.code).not.toContain('hush');
  r.taps.undo();
  r.taps.undo();
  expect(r.code).toBe(TRACK);
  expect(r.taps.state().undo).toBeNull();
  await settle();
  expect(r.saves.at(-1)![1]).toBe(TRACK);
});

test('a tap taken back before it was saved leaves no version', async () => {
  const r = rig();
  r.taps.tap({ kind: 'key', at: 2 }, 'Key +2');
  r.taps.undo();
  await settle();
  expect(r.saves).toEqual([]);
  expect(r.code).toBe(TRACK);
});

test('own unsaved edits become a version of their own first', async () => {
  const r = rig();
  r.code = TRACK.replace('.3', '.4');
  const own = r.code;
  r.taps.tap({ kind: 'tempo', bpm: 125 }, 'Tempo 125 BPM');
  await settle();
  expect(r.saves.map((s) => s[1])).toEqual([own, r.code]);
});

test('a playback the player starts itself: a swap that waits for its turn does not play over it', async () => {
  const r = rig();
  r.taps.tap({ kind: 'tempo', bpm: 125 }, 'Tempo 125 BPM');
  r.taps.tap({ kind: 'tempo', bpm: 130 }, 'Tempo 130 BPM');
  r.taps.started();
  await settle();
  expect(r.swaps).toHaveLength(1);
});

test('typed between two quick taps: the tap, the typing and the next tap are three versions', async () => {
  const r = rig();
  r.taps.tap({ kind: 'tempo', bpm: 125 }, 'Tempo 125 BPM');
  r.code += '// mine\n';
  r.taps.tap({ kind: 'tempo', bpm: 130 }, 'Tempo 130 BPM');
  await settle();
  expect(r.saves.map((s) => s[0])).toEqual(['Tempo 125 BPM', 'Your own edits', 'Tempo 130 BPM']);
});

test('the code changed by other hands since: no Undo of a tap over it', () => {
  const r = rig();
  r.taps.tap({ kind: 'tempo', bpm: 125 }, 'Tempo 125 BPM');
  r.code += '// mine\n';
  expect(r.taps.state().undo).toBeNull();
  const now = r.code;
  r.taps.undo();
  expect(r.code).toBe(now);
});

test('code that does not run is taken back and never saved', async () => {
  const r = rig({ check: async () => 'broken' });
  r.taps.tap({ kind: 'tempo', bpm: 125 }, 'Tempo 125 BPM');
  await settle();
  expect(r.code).toBe(TRACK);
  expect(r.saves).toEqual([]);
  expect(r.errors).toHaveLength(1);
});

test('a save that fails says so and keeps the change in the editor', async () => {
  const r = rig({ save: async () => { throw new Error('no net'); } });
  r.taps.tap({ kind: 'tempo', bpm: 125 }, 'Tempo 125 BPM');
  await settle();
  expect(r.code).toContain('125');
  expect(r.saved).toBe(TRACK);
  expect(r.errors).toHaveLength(1);
});

test('stopped: nothing starts to play; solo is only what is heard, taps go on under it', async () => {
  const r = rig();
  r.taps.solo('const:bass');
  await settle(0);
  expect(r.swaps.at(-1)).toContain('const beat = silence');
  expect(r.code).toBe(TRACK);
  r.taps.tap({ kind: 'tempo', bpm: 125 }, 'Tempo 125 BPM');
  await settle(0);
  expect(r.swaps.at(-1)).toContain('const beat = silence');
  expect(r.swaps.at(-1)).toContain('setcpm(125/4)');
  expect(r.code).not.toContain('silence');
  r.taps.solo(null);
  await settle(0);
  expect(r.swaps.at(-1)).toBe(r.code);
  r.playing = false;
  const n = r.swaps.length;
  r.taps.tap({ kind: 'tempo', bpm: 130 }, 'Tempo 130 BPM');
  await settle();
  expect(r.swaps).toHaveLength(n);
});

test('while a swap is on its way only the newest code follows it', async () => {
  const waits: (() => void)[] = [];
  const seen: string[] = [];
  const r = rig({ swap: (c) => new Promise<void>((done) => { seen.push(c); waits.push(done); }) });
  for (const bpm of [125, 130, 135]) r.taps.tap({ kind: 'tempo', bpm }, `Tempo ${bpm} BPM`);
  waits.shift()!();
  await settle(0);
  expect(seen).toHaveLength(2);
  expect(seen[1]).toContain('135');
});

test('another track: no Undo and no solo from the one before, its last tap still saved to it', async () => {
  let id = 'p1';
  const saved: string[] = [];
  const r = rig({ projectId: () => id, save: async (p, _c, m) => { saved.push(`${p}: ${m}`); } });
  r.taps.solo('const:bass');
  r.taps.tap({ kind: 'tempo', bpm: 125 }, 'Tempo 125 BPM');
  id = 'p2';
  r.taps.opened();
  expect(r.taps.state()).toMatchObject({ undo: null, solo: null });
  await settle();
  expect(saved).toEqual(['p1: Tempo 125 BPM']);
});

test('a check that could not be made is not an error of the code: the tap stays', async () => {
  const { RuntimeError } = await import('../runtime/errors');
  const { uncheckedMessage } = await import('../runtime/client');
  expect(isCodeError(new RuntimeError({ message: uncheckedMessage() }))).toBe(false);
  expect(isCodeError(new Error('the runtime was reloaded'))).toBe(false);
  expect(isCodeError(new RuntimeError({ message: 'x is not defined' }))).toBe(true);
});
