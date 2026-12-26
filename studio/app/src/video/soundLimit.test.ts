import { afterEach, describe, expect, test, vi } from 'vitest';
import { SoundTooSlow, soundLimitMs, withSoundLimit } from './sound';

// The sound now has a time limit (then a plain error, and Save works again), and says how far it is.
describe('the fitted sound\'s time limit', () => {
  afterEach(() => vi.useRealTimers());
  test('a bound that grows with the clip: half a minute, plus a few times the clip', () => {
    expect(soundLimitMs(8)).toBe(30_000 + 4 * 8_000);
    expect(soundLimitMs(60)).toBe(30_000 + 4 * 60_000);
  });
  test('a sound that never comes ends in SoundTooSlow at the limit; one that comes in time is passed on', async () => {
    vi.useFakeTimers();
    const never = withSoundLimit(new Promise<number>(() => {}), 1000);
    const caught = never.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(999);
    let settled = false; void caught.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await caught).toBeInstanceOf(SoundTooSlow);
    await expect(withSoundLimit(Promise.resolve(7), 1000)).resolves.toBe(7);
    await expect(withSoundLimit(Promise.reject(new Error('x')), 1000)).rejects.toThrow('x');
  });
});
