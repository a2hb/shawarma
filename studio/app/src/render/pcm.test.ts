import { describe, expect, test } from 'vitest';
import { fadeOutTail, interleave, planLength, toBase64 } from './pcm';

describe('planLength', () => {
  test('a song shorter than the cap renders whole', () => {
    expect(planLength(16, 0.5, 240)).toEqual({ cycles: 16, truncated: false });
  });
  test('a longer song is cut at the cap, at its own tempo', () => {
    // 0.5 cycles per second: 60 s are 30 cycles
    expect(planLength(400, 0.5, 60)).toEqual({ cycles: 30, truncated: true });
  });
  test('no tempo or no length is an error, not a silent file', () => {
    expect(() => planLength(8, 0, 60)).toThrow(/tempo/);
    expect(() => planLength(0, 0.5, 60)).toThrow(/0 cycles/);
  });
});

test('interleave puts left and right side by side', () => {
  expect([...interleave(new Float32Array([1, 2]), new Float32Array([3, 4]))]).toEqual([1, 3, 2, 4]);
});

test('fadeOutTail fades only the last frames, across pieces', () => {
  // 10 frames in all, a 4-frame fade, delivered as two pieces of 5 frames
  const a = new Float32Array(10).fill(1);
  const b = new Float32Array(10).fill(1);
  fadeOutTail(a, 2, 0, 10, 4);
  fadeOutTail(b, 2, 5, 10, 4);
  const left = [...a, ...b].filter((_, i) => i % 2 === 0);
  expect(left.slice(0, 6)).toEqual([1, 1, 1, 1, 1, 1]);
  expect(left.slice(6)).toEqual([1, 0.75, 0.5, 0.25]);
});

test('toBase64 is the raw little-endian float32 bytes', () => {
  const b = Buffer.from(toBase64(new Float32Array([0.5, -1])), 'base64');
  expect(b.readFloatLE(0)).toBe(0.5);
  expect(b.readFloatLE(4)).toBe(-1);
});
