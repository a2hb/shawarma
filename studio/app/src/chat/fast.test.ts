import { describe, expect, test } from 'vitest';
import type { StarterGroove } from '@shawarma/shared';
import { fastAsk, fastRows, fastWords, newRun, partsOf, playable, soundingCode, soundTimes, styleLine, timesLine, type FastRun } from './fast';

const lofi: StarterGroove = { id: 'lofi', style: 'Lo-fi', bpm: 75, code: 'setcpm(75/4); s("bd ~ sd ~, hh*8").gain(.8)' };
const run = (o: Partial<FastRun> = {}): FastRun => ({ ...newRun({ sentAt: 1000, newTrack: true, before: 's("bd")' }), ...o });
const step = (n: number, summary: string[], at = 9000) => ({ n, summary, at });

describe('the parts a step names', () => {
  test('the sound each edit names, once each, in the order they came', () => {
    expect(partsOf(['drums with a snare', 'a low bass', 'busier drums'])).toEqual(['Drums', 'Bass']);
  });
  test('an edit that names no sound is shown in its own words, never as an invented part', () => {
    expect(partsOf(['faster', 'a low oud'])).toEqual(['Faster', 'Oud']);
    expect(partsOf([])).toEqual([]);
  });
});

describe('the words of the wait', () => {
  test('nothing of this reply sounds: no words here (the plain wait shows)', () => {
    expect(fastWords(run())).toBeNull();
    expect(fastWords(run({ starter: lofi }))).toBeNull();           // sent, but not playing (the sound was locked)
  });
  test('a starter plays and nothing of the person\'s yet: no part is named', () => {
    expect(fastWords(run({ starter: lofi, starterPlaying: true }))).toBe('A starter is playing. Your own parts are coming…');
  });
  test('parts that play are named from the steps the server sent', () => {
    expect(fastWords(run({ starter: lofi, starterPlaying: true, steps: [step(1, ['drums with a snare'])] }))).toBe('Now playing: drums. More is coming…');
    expect(fastWords(run({ steps: [step(1, ['drums']), step(2, ['drums', 'a low bass'])] }))).toBe('Now playing: drums and bass. More is coming…');
    expect(fastWords(run({ steps: [step(3, ['drums', 'a low bass', 'an oud line'])] }))).toBe('Now playing: drums, bass and oud. More is coming…');
    expect(fastWords(run({ steps: [step(1, ['faster'])] }))).toBe('The first change is in. More is coming…');
  });
});

describe('the list', () => {
  test('a starter: its style and tempo as the server sent them, the starter playing, the person\'s parts coming', () => {
    const rows = fastRows(run({ starter: lofi, starterPlaying: true, starterAt: 2000 }), 3000);
    expect(rows).toEqual([
      { key: 'style', label: 'Style: lo-fi, 75 BPM', state: 'done' },
      { key: 'starter', label: 'Starter groove', state: 'done', note: 'playing' },
      { key: 'more', label: 'Your own parts', state: 'now', note: 'coming' },
    ]);
  });
  test('the first step: the starter is struck out and fades, the part plays, more is coming', () => {
    const r = run({ starter: lofi, starterPlaying: true, starterAt: 2000, steps: [step(1, ['drums with a snare'], 8000)] });
    expect(fastRows(r, 8500)).toEqual([
      { key: 'style', label: 'Style: lo-fi, 75 BPM', state: 'done' },
      { key: 'starter', label: 'Starter groove', state: 'gone', note: 'fading out' },
      { key: 'part-0', label: 'Drums', state: 'done', note: 'playing' },
      { key: 'more', label: 'More parts', state: 'now', note: 'coming' },
    ]);
    // the fade is over: the starter is only struck out
    expect(fastRows(r, 12000)[1]).toEqual({ key: 'starter', label: 'Starter groove', state: 'gone' });
  });
  test('a change to a track (no starter): only the parts that play, and what is coming', () => {
    expect(fastRows(run({ newTrack: false, steps: [step(2, ['drums', 'a low bass'])] }), 9500)).toEqual([
      { key: 'part-0', label: 'Drums', state: 'done', note: 'playing' },
      { key: 'part-1', label: 'Bass', state: 'done', note: 'playing' },
      { key: 'more', label: 'More parts', state: 'now', note: 'coming' },
    ]);
  });
  test('nothing sounds: no list', () => {
    expect(fastRows(run({ starter: lofi }), 3000)).toEqual([]);
  });
  test('the simple beat is named as it is', () => {
    expect(styleLine({ id: 'beat', style: 'Simple beat', bpm: 120, code: '' })).toBe('Style: simple beat, 120 BPM');
    // a style this page has no name for: the server's own
    expect(styleLine({ id: 'new-one', style: 'Dabke', bpm: 110, code: '' })).toBe('Style: Dabke, 110 BPM');
  });
});

describe('what a step plays', () => {
  const base = 'setcpm(30)\ns("bd")\n';
  const stepCode = 'setcpm(30)\ns("bd sd")\n';
  test('the step on the code as it is now', () => {
    expect(playable({ baseCode: base, code: stepCode }, base)).toEqual({ code: stepCode, own: false });
  });
  test('the person\'s own edits since asking stay in, and that code needs its own check', () => {
    const mine = 'setcpm(40)\ns("bd")\n';
    expect(playable({ baseCode: base, code: stepCode }, mine)).toEqual({ code: 'setcpm(40)\ns("bd sd")\n', own: true });
  });
  test('the person edited the same line: the step is not played', () => {
    expect(playable({ baseCode: base, code: stepCode }, 'setcpm(30)\ns("hh")\n')).toBeNull();
  });
  test('nothing new in it: not played', () => {
    expect(playable({ baseCode: base, code: base }, base)).toBeNull();
  });
});

describe('the two times', () => {
  test('first sound from the request to the starter; finished when the change was kept', () => {
    const r = run({ starter: lofi, starterPlaying: true, firstSoundAt: 2900, steps: [step(1, ['drums'])] });
    expect(soundTimes(r, 25200, true)).toEqual({ newTrack: true, firstSoundMs: 1900, finishedMs: 24200, steps: 1 });
  });
  test('nothing played before the end: the first sound is the kept change itself, when it plays', () => {
    expect(soundTimes(run({ newTrack: false }), 30000, true)).toEqual({ newTrack: false, firstSoundMs: 29000, finishedMs: 29000, steps: 0 });
    expect(soundTimes(run({ newTrack: false }), 30000, false)).toEqual({ newTrack: false, firstSoundMs: null, finishedMs: 29000, steps: 0 });
  });
  test('times stay inside what the server takes', () => {
    expect(soundTimes(run({ firstSoundAt: 500 }), 99_000_000, true)).toEqual({ newTrack: true, firstSoundMs: 0, finishedMs: 600000, steps: 0 });
  });
  test('the line says whole seconds, at least one', () => {
    expect(timesLine({ firstSoundMs: 1900, finishedMs: 24200 })).toEqual({ line: 'First sound after 2 seconds. Finished in 24 seconds.', first: '2 seconds' });
    expect(timesLine({ firstSoundMs: 300, finishedMs: 1400 })?.line).toBe('First sound after 1 second. Finished in 1 second.');
    expect(timesLine({ firstSoundMs: null, finishedMs: 1400 })).toBeNull();
  });
});

describe('what a request asks for, and what Play plays during the wait', () => {
  test('an iPhone before its first tap (no sound can start) asks for neither the starter nor the steps', () => {
    expect(fastAsk({ hasPlayer: true, newTrack: true, playing: false, needsTap: false })).toEqual({ starter: true, steps: true });
    expect(fastAsk({ hasPlayer: true, newTrack: true, playing: false, needsTap: true })).toEqual({});
    expect(fastAsk({ hasPlayer: true, newTrack: false, playing: true, needsTap: true })).toEqual({});
    expect(fastAsk({ hasPlayer: true, newTrack: false, playing: true, needsTap: false })).toEqual({ steps: true });
    expect(fastAsk({ hasPlayer: true, newTrack: false, playing: false, needsTap: false })).toEqual({});
    expect(fastAsk({ hasPlayer: false, newTrack: true, playing: false, needsTap: false })).toEqual({});
  });
  test('Play after a pause in the wait plays what was sounding: the last step, or the starter; else the track', () => {
    const starter: StarterGroove = { id: 'lofi', style: 'Lo-fi', bpm: 80, code: 'starter()' };
    const run = newRun({ sentAt: 0, newTrack: true, before: 'blank()' });
    expect(soundingCode(null)).toBeNull();
    expect(soundingCode(run)).toBeNull();
    expect(soundingCode({ ...run, starter, starterPlaying: true })).toBe('starter()');
    expect(soundingCode({ ...run, starter, starterPlaying: true, steps: [{ n: 1, summary: ['drums'], at: 1 }], sounding: 'step1()' })).toBe('step1()');
    expect(soundingCode({ ...run, starter, starterPlaying: true }, true)).toBeNull();   // the reply is over: the track's own
  });
});
