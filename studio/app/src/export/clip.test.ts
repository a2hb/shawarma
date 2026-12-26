import { expect, test } from 'vitest';
import { Envelope, ivfFrame, ivfHeader, rollRows } from './clip';

test('roll rows: the pitches used, high to low, then drums', () => {
  const rows = rollRows([{ t: 0, d: 1, sound: 'saw', note: 'c2' }, { t: 0, d: 1, sound: 'tri', note: 'c4' }, { t: 0, d: 1, sound: 'bd' }, { t: 0, d: 1, sound: 'hh' }]);
  expect(rows.count).toBe(4);
  expect(rows.rowOf({ t: 0, d: 1, sound: 'tri', note: 'c4' })).toBe(0);
  expect(rows.rowOf({ t: 0, d: 1, sound: 'saw', note: 'c2' })).toBe(1);
  expect(rows.rowOf({ t: 0, d: 1, sound: 'hh' })).toBe(3);
});

test('loudness per frame, normalised to the loudest', () => {
  const e = new Envelope(3, 2);
  e.push([new Float32Array([0.5, 0.5, 1, 1, 0, 0]), new Float32Array([0.5, 0.5, 1, 1, 0, 0])]);
  expect([...e.normalised()]).toEqual([0.5, 1, 0]);
});

test('IVF: 32-byte header with the codec, size and rate; 12 bytes before each frame', () => {
  const h = ivfHeader('VP80', 1080, 1920, 30, 450);
  const v = new DataView(h.buffer);
  expect(String.fromCharCode(...h.slice(0, 4))).toBe('DKIF');
  expect(String.fromCharCode(...h.slice(8, 12))).toBe('VP80');
  expect([v.getUint16(12, true), v.getUint16(14, true), v.getUint32(16, true), v.getUint32(24, true)]).toEqual([1080, 1920, 30, 450]);
  const f = ivfFrame(new Uint8Array([7, 8, 9]), 5);
  expect([...f]).toEqual([3, 0, 0, 0, 5, 0, 0, 0, 0, 0, 0, 0, 7, 8, 9]);
});
