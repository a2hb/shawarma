import { expect, test } from 'vitest';
import { surveyBand, type Note } from '@shawarma/shared';
import { inReach, loadAll, openingSounds, soundsOf, type PreloadDeps } from './preload';

const loads: string[] = [];
const deps: PreloadDeps = {
  getSound: (s) => (s === 'bd' ? { data: { type: 'sample', samples: ['a.wav'] } } : s.startsWith('gm_') ? { data: { type: 'soundfont', fonts: ['f0', 'f1'] } } as never : { data: { type: 'synth' } }),
  getSampleInfo: () => ({ url: 'a.wav', label: 'bd', playbackRate: 1 }), getLoadedBuffer: () => undefined,
  loadBuffer: (url) => { loads.push(url); return Promise.resolve(); },
  loadFont: (f, m) => { loads.push(`${f}:${m}`); return m === 74 ? Promise.reject(new Error('gone')) : Promise.resolve(); },
  indexOf: (n, count) => Number(n ?? 0) % count,
};
const notes: Note[] = [0, 1, 2, 3].flatMap((b) => [
  { bar: b, len: 0.2, value: { s: 'bd' } }, { bar: b, len: 0.2, value: { s: 'gm_flute', note: 'd4', n: 1 } }, { bar: b, len: 1, value: { s: 'sine', note: 40 } },
]);

test('each sound once: recordings by file, instruments by font and pitch with their octaves, synths not at all', async () => {
  const w = soundsOf(notes, surveyBand(notes, 1), deps);
  expect(w.map((x) => x.key).sort()).toEqual(['a.wav', 'f1:50', 'f1:62', 'f1:74']);
  const loaded = new Set<string>();
  const r = await loadAll(w, loaded);
  expect(r.failed).toEqual(['f1:74']);
  expect(soundsOf(notes, surveyBand(notes, 1), deps, loaded).map((x) => x.key)).toEqual(['f1:74']);
});

test('the opening: only the first bars, at the strength the scene opens at, with no octaves of the table\'s own moves', () => {
  const marked: Note[] = [{ bar: 0, len: 1, value: { s: 'gm_flute', note: 62, n: 0 } }, { bar: 1, len: 1, value: { s: 'gm_flute', note: 65, n: 0, heat: [3, 4] } }, { bar: 1, len: 1, value: { s: 'bd', heat: [1, 2] } }];
  expect(openingSounds(marked, 2, deps).map((x) => x.key).sort()).toEqual(['a.wav', 'f0:62']);
  expect(openingSounds(marked, 3, deps).map((x) => x.key).sort()).toEqual(['f0:62', 'f0:65']);
});

test('a load that hangs does not hold the scene longer than asked', async () => {
  const t = Date.now();
  await loadAll([{ key: 'x', load: () => new Promise(() => {}) }], new Set(), 40);
  expect(Date.now() - t).toBeLessThan(1000);
});

test('a pitch only the table\'s octave move asks for, and the instrument lacks, is no failure: the written note plays', async () => {
  const gone = new Set<string>(), loaded = new Set<string>();
  const r = await loadAll([{ key: 'font:33', moved: true, load: () => Promise.reject(new Error('no zone')) }, { key: 'font:45', load: () => Promise.resolve() }, { key: 'font:99', load: () => Promise.reject(new Error('net')) }], loaded, Infinity, 8, gone);
  expect(r.failed).toEqual(['font:99']);
  expect([...gone]).toEqual(['font:33']);
  const deps = { getSound: () => ({ data: { type: 'soundfont', fonts: ['font'] } }), indexOf: () => 0 } as unknown as PreloadDeps;
  expect(inReach({ s: 'gm_x', note: 33 }, gone, deps)).toEqual({ s: 'gm_x', note: 45 });
  expect(inReach({ s: 'gm_x', note: 45 }, gone, deps)).toEqual({ s: 'gm_x', note: 45 });
});

test('in the order they are heard, whatever part of the track they are in', () => {
  const byPart: Note[] = [{ bar: 0, len: 1, value: { s: 'gm_flute', note: 60, n: 0 } }, { bar: 1.5, len: 1, value: { s: 'gm_flute', note: 62, n: 0 } }, { bar: 0.25, len: 1, value: { s: 'gm_flute', note: 64, n: 0 } }];
  expect(soundsOf(byPart, surveyBand([], 0), deps).map((x) => x.key)).toEqual(['f0:60', 'f0:64', 'f0:62']);
});
