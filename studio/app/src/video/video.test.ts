import { describe, expect, test } from 'vitest';
import { checkLength, ClipError, clock } from './clipFile';
import { fitPlan } from '@shawarma/shared';
import { canvasSize, deviceVideoType } from './record';
import { ExactBuffer, framesOf } from './sound';
import { bpmOf, cutAt, namedCut, sectionSpans } from './words';

const SONG = [{ label: 'intro', cycles: 4 }, { label: 'lift', cycles: 8 }, { label: 'end', cycles: 4 }];

describe('the clip, read on the device', () => {
  test('a length is kept to the millisecond, between 3 and 60 seconds', () => {
    expect(checkLength(23.0231)).toBe(23.023);
    expect(checkLength(60.02)).toBe(60);   // a phone's 60 s clip runs a few frames long
    expect(() => checkLength(75)).toThrow(ClipError);
    expect(() => checkLength(2)).toThrow(ClipError);
    expect(checkLength(90, 180)).toBe(90);   // a length with no clip
    expect(() => checkLength(Number.POSITIVE_INFINITY)).toThrow(ClipError);
    try { checkLength(75); } catch (e) { expect((e as ClipError).kind).toBe('long'); expect((e as ClipError).seconds).toBe(75); }
  });
  test('clock', () => {
    expect(clock(7.6)).toBe('0:07');
    expect(clock(23)).toBe('0:23');
    expect(clock(65)).toBe('1:05');
  });
});

describe('saving the video on the device', () => {
  test('only a recorder that makes MP4 saves on the device; the rest get the track as a file', () => {
    const canvas = { prototype: { captureStream() {} } };
    const recorder = (kinds: string[]) => ({ isTypeSupported: (t: string) => kinds.includes(t) });
    expect(deviceVideoType({ MediaRecorder: recorder(['video/mp4;codecs=avc1,mp4a.40.2']), HTMLCanvasElement: canvas })).toBe('video/mp4;codecs=avc1,mp4a.40.2');
    expect(deviceVideoType({ MediaRecorder: recorder(['video/mp4']), HTMLCanvasElement: canvas })).toBe('video/mp4');
    // Firefox: WebM only
    expect(deviceVideoType({ MediaRecorder: recorder(['video/webm;codecs=vp8,opus', 'video/webm']), HTMLCanvasElement: canvas })).toBeNull();
    expect(deviceVideoType({ HTMLCanvasElement: canvas })).toBeNull();
    expect(deviceVideoType({ MediaRecorder: recorder(['video/mp4']), HTMLCanvasElement: { prototype: {} } })).toBeNull();
  });
  test('the picture keeps the clip’s shape, at most 1920 on its longer side, in even numbers', () => {
    expect(canvasSize(1080, 1920)).toEqual({ width: 1080, height: 1920 });
    expect(canvasSize(2160, 3840)).toEqual({ width: 1080, height: 1920 });
    expect(canvasSize(641, 361)).toEqual({ width: 642, height: 362 });
  });
  test('the sound is exactly the clip’s length: a longer render is cut, a shorter one ends in silence', () => {
    const b = new ExactBuffer(framesOf(0.5, 1000));
    expect(b.frames).toBe(500);
    b.push([new Float32Array(400).fill(1), new Float32Array(400).fill(-1)], 0);
    b.push([new Float32Array(400).fill(0.5), new Float32Array(400).fill(0.5)], 400);
    expect(b.channels[0][399]).toBe(1);
    expect(b.channels[1][0]).toBe(-1);
    expect(b.channels[0][499]).toBe(0.5);
    expect(b.channels[0].length).toBe(500);
    const short = new ExactBuffer(10);
    short.push([new Float32Array(4).fill(1)], 0);   // mono: both sides
    expect([...short.channels[1]]).toEqual([1, 1, 1, 1, 0, 0, 0, 0, 0, 0]);
  });
});

describe('the fit in words and on the timeline', () => {
  test('sections as fractions of the clip, the end as one of its own', () => {
    const r = fitPlan({ sections: SONG, cps: 0.5, seconds: 34.5 });   // 16 bars, then 2.5 s of the last chord
    if (!r.ok) throw new Error('no fit');
    const spans = sectionSpans(r.plan, SONG.map((s) => s.label), 'the end');
    expect(spans.map((x) => [x.label, x.cycle])).toEqual([['intro', 0], ['lift', 4], ['end', 12], ['the end', 16]]);
    expect(spans[3].at + spans[3].width).toBeCloseTo(1, 9);
    expect(spans[3].width).toBeCloseTo(2.5 / 34.5, 9);
  });
  test('the named cut: the section that starts on it, and whether it is on the cut', () => {
    const r = fitPlan({ sections: SONG, cps: 0.5, seconds: 32, marks: [8] });
    if (!r.ok) throw new Error('no fit');
    expect(namedCut(r.plan, SONG.map((s) => s.label))).toEqual({ section: 'lift', time: '0:08', cut: '0:08', hit: true });
    const off = fitPlan({ sections: SONG, cps: 0.5, seconds: 32, marks: [9] });
    if (!off.ok) throw new Error('no fit');
    expect(namedCut(off.plan, SONG.map((s) => s.label))).toMatchObject({ time: '0:10', cut: '0:09', hit: false });
    const none = fitPlan({ sections: SONG, cps: 0.5, seconds: 32 });
    expect(none.ok && namedCut(none.plan, [])).toBeNull();
  });
  test('a tap on the line is a cut at that time; outside the clip, none', () => {
    expect(cutAt(50, 200, 23)).toBe(5.75);
    expect(cutAt(0, 200, 23)).toBeNull();
    expect(cutAt(200, 200, 23)).toBeNull();
    expect(cutAt(10, 0, 23)).toBeNull();
  });
  test('BPM', () => {
    expect(bpmOf(9 / 23)).toBe('93.9');
    expect(bpmOf(0.4)).toBe('96');
  });
});
