import { describe, expect, it } from 'vitest';
import type { TrackKey } from './gameFiles';
import type { NoteRow } from './partsPack';
import { leadSound, STINGERS, stingerBeat, stingersCode } from './stingers';

const D_HIJAZ: TrackKey = { tonic: 2, mode: 'hijaz', steps: [0, 1, 4, 5, 7, 8, 10] };
const row = (midi: number | null, sound: string): NoteRow => [0, 1, midi, sound, 1];

describe('stingers', () => {
  it('play only notes of the scale, one slot each', () => {
    const code = stingersCode(D_HIJAZ, 'oud', 0.5);
    const chords = [...code.matchAll(/\[([\d,]+)\]@/g)].flatMap((m) => m[1].split(',').map(Number));
    expect(chords.length).toBeGreaterThan(15);
    for (const n of chords) expect(D_HIJAZ.steps).toContain((n - 2 + 120) % 12);
    expect(code.match(/\[1, stack\(/g)).toHaveLength(STINGERS.length);
    // each slot is 32 quarter beats: its notes and its rests
    for (const [, p] of code.matchAll(/note\("\[(.+)\]"\)/g)) expect([...p.matchAll(/@(\d+)/g)].reduce((n, m) => n + Number(m[1]), 0)).toBe(32);
    expect(code).toContain('setcpm(15)');
  });
  it('win ends at home, lose ends low at home', () => {
    const code = stingersCode(D_HIJAZ, 'oud', 0.5);
    const line = (n: string) => [...new RegExp(`${n}Notes = note\\("\\[(.+)\\]"\\)`).exec(code)![1].matchAll(/\[([\d,]+)\]@/g)].map((m) => m[1].split(',').map(Number));
    expect(line('win').at(-1)!.some((n) => n % 12 === 2)).toBe(true);
    expect(Math.min(...line('lose').at(-1)!)).toBe(50);
  });
  it("uses the track's lead sound when it can play a short sound", () => {
    expect(leadSound([row(36, 'sawtooth'), row(72, 'oud'), row(60, 'piano'), row(null, 'bd')])).toBe('oud');
    expect(leadSound([row(80, 'gm_pad_warm'), row(30, 'sawtooth')])).toBe('triangle');
  });
  it('keeps a beat between .3 and .75 seconds', () => {
    expect(stingerBeat(0.5)).toBe(0.5);
    expect(stingerBeat(1)).toBe(0.5);
    expect(stingerBeat(0.25)).toBe(0.5);
  });
});
