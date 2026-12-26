import { describe, expect, test } from 'vitest';
import { arrangeInfo } from './ast';
import { closeChunk, closeEnd, endVoices, homeChord, soundChain, type EndVoice } from './ending';
import { partLanes } from './parts';
import type { NoteRow } from './partsPack';
import { writtenTempo } from './taps';
import { END_LABEL, fitCode, fitNoteRange, fitPlan, fitTrack, fittedSeconds, MARK_TOLERANCE_SEC, MAX_MARKS, MAX_NUDGE, OPEN_TRACK, ringLimits, type FitSection } from './fit';

const SONG: FitSection[] = [
  { label: 'intro', cycles: 4 }, { label: 'verse', cycles: 8 }, { label: 'drop', cycles: 8 }, { label: 'outro', cycles: 4 },
];
const LENGTHS = [7, 15, 23, 30, 60, 90];
const TEMPOS = [70, 96, 120, 140, 174];   // BPM, 4 beats a cycle
const cpsOf = (bpm: number) => bpm / 240;

describe('fitPlan: the track made to the clip by rule', () => {
  for (const bpm of TEMPOS) {
    for (const seconds of LENGTHS) {
      test(`${seconds} s at ${bpm} BPM: the exact length, tempo within ${MAX_NUDGE * 100}%, and an end that rings`, () => {
        const r = fitPlan({ sections: SONG, cps: cpsOf(bpm), seconds });
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        const p = r.plan, lim = ringLimits(seconds);
        expect(p.cycles / p.cps).toBeCloseTo(seconds, 6);
        expect(Math.abs(p.cps / cpsOf(bpm) - 1)).toBeLessThanOrEqual(MAX_NUDGE + 1e-9);
        // the pieces and the end fill the length exactly
        expect(p.pieces.reduce((s, x) => s + x.cycles, 0) + p.ring.cycles).toBeCloseTo(p.cycles, 9);
        expect(p.ring.seconds).toBeGreaterThanOrEqual(lim.min - 1e-6);
        expect(p.ring.seconds).toBeLessThanOrEqual(lim.max + 1e-6);
        // the end comes after the track's last section, played to its own end
        const last = p.pieces[p.pieces.length - 1];
        expect(last.from).toBe(SONG.length - 1);
        if (p.endsOnBar) { expect(last.skip + last.cycles).toBe(SONG[last.from].cycles); expect(Number.isInteger(p.pieces.reduce((s, x) => s + x.cycles, 0))).toBe(true); }
        for (const x of p.pieces) {
          expect(x.cycles).toBeGreaterThan(0);
          expect(x.skip).toBeGreaterThanOrEqual(0);
          expect(x.skip + x.cycles).toBeLessThanOrEqual(SONG[x.from].cycles + 1e-9);
        }
        if (p.cycles > SONG[3].cycles + 4) expect(p.pieces[0]).toMatchObject({ from: 0, skip: 0 });
      });
    }
  }

  test('most lengths keep the tempo as it is: the ring takes up what is left over', () => {
    let kept = 0, all = 0;
    for (const bpm of TEMPOS) for (const seconds of LENGTHS) { const r = fitPlan({ sections: SONG, cps: cpsOf(bpm), seconds }); all++; if (r.ok && r.plan.nudge === 0) kept++; }
    expect(kept / all).toBeGreaterThan(0.85);
  });

  test('a longer length repeats the middle sections before the last one', () => {
    const r = fitPlan({ sections: SONG, cps: 0.5, seconds: 82.5 });   // 40 bars and 2.5 s, from 24 bars
    expect(r.ok && r.plan.pieces.map((x) => x.from)).toEqual([0, 1, 2, 1, 2, 3]);
    expect(r.ok && r.plan.ring.seconds).toBeCloseTo(2.5, 6);
  });

  test('a short length keeps the last section and cuts the middle', () => {
    const r = fitPlan({ sections: SONG, cps: 0.5, seconds: 18.5 });   // 8 bars and 2.5 s
    expect(r.ok && r.plan.pieces).toEqual([{ from: 0, cycles: 4, skip: 0 }, { from: 3, cycles: 4, skip: 0 }]);
  });

  test('a cut near the end lands on the last chord', () => {
    const r = fitPlan({ sections: [{ label: 'a', cycles: 2 }, { label: 'b', cycles: 4 }], cps: 0.4, seconds: 7.5, marks: [4.9] });
    expect(r.ok && r.plan.marks).toEqual([{ at: 4.9, cycle: 2, landsAt: 5, hit: true }]);
    expect(r.ok && r.plan.pieces.reduce((n, p) => n + p.cycles, 0)).toBe(2);
  });
  test('a length under a long last section still opens with the track\'s start', () => {
    const r = fitPlan({ sections: [{ label: 'intro', cycles: 4 }, { label: 'full', cycles: 8 }, { label: 'out', cycles: 16 }], cps: 0.5, seconds: 18, marks: [] });
    expect(r.ok && r.plan.pieces.map((p) => [p.from, p.cycles, p.skip])).toEqual([[0, 4, 0], [2, 4, 12]]);
  });
  test('a length under the last section plays its last bars', () => {
    const r = fitPlan({ sections: SONG, cps: 0.5, seconds: 5.2 });   // 2 bars and 1.2 s
    expect(r.ok && r.plan.pieces).toEqual([{ from: 3, cycles: 2, skip: 2 }]);
  });

  test('a track with no sections plays on from its first bar, then ends', () => {
    const r = fitPlan({ sections: OPEN_TRACK, cps: 0.5, seconds: 30 });
    expect(r.ok && r.plan.pieces.map((x) => x.skip)).toEqual([0]);
    expect(r.ok && r.plan.cycles).toBeCloseTo(15, 9);
  });

  test('no sections, no length or an impossible tempo: no fit by rule', () => {
    expect(fitPlan({ sections: [], cps: 0.5, seconds: 20 })).toEqual({ ok: false, reason: 'no-sections' });
    expect(fitPlan({ sections: SONG, cps: 0.5, seconds: 0 })).toEqual({ ok: false, reason: 'length' });
    expect(fitPlan({ sections: SONG, cps: 0, seconds: 20 })).toEqual({ ok: false, reason: 'tempo' });
    // half a second holds no music and no end
    expect(fitPlan({ sections: SONG, cps: 40 / 240, seconds: 0.5 })).toEqual({ ok: false, reason: 'tempo' });
  });
});

describe('cut marks: section changes on the cuts where the bar grid allows', () => {
  const startsOf = (pieces: { cycles: number }[]) => pieces.reduce<number[]>((a, x) => [...a, a[a.length - 1] + x.cycles], [0]);
  test('a cut on a bar line gets a section change exactly there', () => {
    // 96 BPM: a bar is 2.5 s; a cut at 7.5 s is bar 3
    const r = fitPlan({ sections: SONG, cps: 0.4, seconds: 22.5, marks: [7.5] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(startsOf(r.plan.pieces)).toContain(3);
    expect(r.plan.marks).toEqual([{ at: 7.5, cycle: 3, landsAt: 7.5, hit: true }]);
  });

  test('the tempo moves (within the nudge) so a cut falls on a bar line', () => {
    // 96 BPM: bar 2 is at 5.0 s, 0.22 s from a cut at 5.22 s
    const r = fitPlan({ sections: SONG, cps: 0.4, seconds: 60, marks: [5.22] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.marks[0]).toMatchObject({ cycle: 2, hit: true });
    expect(Math.abs(r.plan.marks[0].landsAt - 5.22)).toBeLessThanOrEqual(MARK_TOLERANCE_SEC);
    expect(r.plan.cycles / r.plan.cps).toBeCloseTo(60, 6);
  });

  test('a cut that no tempo within the nudge can reach goes to the nearest bar and says it missed', () => {
    const r = fitPlan({ sections: SONG, cps: 0.4, seconds: 22.5, marks: [3.75] });   // between bars 1 and 2 (2.5 s, 5 s)
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.marks[0].hit).toBe(false);
    expect([1, 2]).toContain(r.plan.marks[0].cycle);
  });

  test('each section after a cut starts on that cut, and the track still ends on its ending', () => {
    const r = fitPlan({ sections: SONG, cps: 0.5, seconds: 40, marks: [8, 24] });   // bars 4 and 12 of 20
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const starts = startsOf(r.plan.pieces);
    expect(starts).toEqual(expect.arrayContaining([4, 12]));
    expect(r.plan.pieces[r.plan.pieces.length - 1].from).toBe(3);
    // the piece after each cut is a different section from the one before it
    for (const c of [4, 12]) {
      const i = starts.indexOf(c);
      expect(r.plan.pieces[i].from).not.toBe(r.plan.pieces[i - 1].from);
    }
  });

  test(`at most ${MAX_MARKS} cuts; cuts outside the clip or on the same bar count once`, () => {
    const r = fitPlan({ sections: SONG, cps: 0.5, seconds: 60, marks: [-1, 0, 2, 2.1, 10, 20, 30, 40, 50, 60, 70] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.marks.length).toBeLessThanOrEqual(MAX_MARKS);
    expect(new Set(r.plan.marks.map((m) => m.cycle)).size).toBe(r.plan.marks.length);
    for (const m of r.plan.marks) { expect(m.at).toBeGreaterThan(0); expect(m.at).toBeLessThan(60); }
  });
});

const CODE = `// Beach day
setcpm(96/4)
const drums = s("bd ~ sd ~").bank("909")
const bass = note("c2 ~ g1 ~").s("sawtooth")
const keys = note("<c4 e4 g4 b4>").s("piano")
arrange(
  [4, stack(bass)],               // intro
  [8, stack(drums, bass, keys)],  // lift
  [4, stack(drums, bass)],        // end
).velocity(0.6)
`;

const SECTIONS: FitSection[] = [{ label: 'intro', cycles: 4 }, { label: 'lift', cycles: 8 }, { label: 'end', cycles: 4 }];
// what the check service reads from CODE's last section: A minor, a low bass, one line on the piano, drums
const ROWS: NoteRow[] = Array.from({ length: 16 }, (_, b): NoteRow[] => [
  [b, b + 0.25, null, 'bd', 1], [b + 0.5, b + 0.75, null, 'sd', 1],
  [b, b + 0.25, 36, 'sawtooth', 1], [b + 0.5, b + 0.75, 31, 'sawtooth', 1], [b, b + 1, [60, 64, 67, 71][b % 4], 'piano', 1],
]).flat();
const VOICES: EndVoice[] = [{ sound: 'piano', notes: [60, 64, 67], chain: '.gain(0.4)' }, { sound: 'bd', notes: [], chain: '.gain(0.8)' }];
const plan = (seconds: number, sections = SECTIONS, cps = 0.4) => { const r = fitPlan({ sections, cps, seconds }); if (!r.ok) throw new Error('no fit'); return r.plan; };

describe('fitCode: the fitted track as code (only played and rendered, never saved by itself)', () => {
  test('writes the pieces and the end into the arrange() call, keeps the labels and the chain', () => {
    const p = plan(43);
    const code = fitCode(CODE, p, VOICES)!;
    expect(code).toContain('.velocity(0.6)');
    expect(code).toContain('// Beach day');
    const info = arrangeInfo(code);
    expect(info.calls).toBe(1);
    expect(info.labels!.length).toBe(p.pieces.length + 1);
    expect(info.labels![0]).toBe('intro');
    expect(info.labels!.slice(-2)).toEqual(['end', END_LABEL]);
    expect(p.cycles / (writtenTempo(code)!.bpm / 240)).toBeCloseTo(43, 3);
    expect(partLanes(code).parts.map((x) => x.name)).toEqual(expect.arrayContaining(['drums', 'bass', 'keys']));
    expect(fittedSeconds(code)).toBe(43);
    expect(fittedSeconds(CODE)).toBeNull();
  });

  test('the tempo is not touched when the length needs no change', () => {
    const p = plan(23);
    expect(p.nudge).toBe(0);
    expect(fitCode(CODE, p, VOICES)).toContain('setcpm(96/4)');
  });

  test('a moved tempo is written where the code writes its own: setcpm, setcps, or a first line', () => {
    const p = { ...plan(23), nudge: 0.05, cps: 0.42 };
    expect(writtenTempo(fitCode(CODE, p, VOICES)!)!.bpm).toBeCloseTo(100.8, 3);
    expect(fitCode(CODE.replace('setcpm(96/4)', 'setcps(0.4)'), p, VOICES)).toMatch(/setcps\(0\.42/);
    expect(writtenTempo(fitCode(CODE.replace('setcpm(96/4)\n', ''), p, VOICES)!)!.bpm).toBeCloseTo(100.8, 3);
  });

  test('a trimmed last section plays its own last bars (early)', () => {
    expect(fitCode(CODE, plan(6.2), VOICES)).toMatch(/\[2, \(stack\(drums, bass\)\)\.early\(2\)\],\s*\/\/ end/);
  });

  test('a track with no sections is played for the length, then ends', () => {
    const p = plan(30, OPEN_TRACK, 0.5);
    const code = fitCode('setcpm(30)\nnote("c3 e3").s("piano")', p, VOICES)!;
    expect(code).toMatch(/arrange\(\n {2}\[\d+, note\("c3 e3"\)\.s\("piano"\)\],\n {2}\[[\d.]+, theEnd\],/);
    const blocks = fitCode('setcpm(30)\n$: s("bd*4")\nbass: note("c2").s("sawtooth")', p, VOICES)!;
    expect(blocks).toMatch(/all\(x => arrange\(/);
  });

  test('a tempo written as a name is kept, never guessed', () => {
    const named = CODE.replace('setcpm(96/4)', 'const bpm = 96\nsetcpm(bpm/4)');
    expect(fitCode(named, plan(23), VOICES)).toContain('setcpm(bpm/4)');
    expect(fitCode(named, { ...plan(23), nudge: 0.05 }, VOICES)).toBeNull();
    const r = fitTrack({ code: named, sections: SECTIONS, cps: 0.4, seconds: 23, rows: ROWS });
    expect(r.ok && r.plan.nudge).toBe(0);
  });

  test('a name the track already uses is not written twice', () => {
    expect(fitCode(CODE.replace('const keys', 'const theEnd = 1\nconst keys'), plan(23), VOICES)).toContain('const theEnd2 =');
  });

  test('no fit by rule when the code hides its sections', () => {
    const p = plan(23);
    expect(fitCode(CODE.replace('arrange(', 'arrange(...parts, '), p, VOICES)).toBeNull();
    // the plan was made for another arrangement (three sections here, two there)
    expect(fitCode(CODE.replace('  [4, stack(drums, bass)],        // end\n', ''), p, VOICES)).toBeNull();
  });
});

describe('the end: who plays it, and what', () => {
  test('the home note in the bass, the lead lands on the home chord, the track\'s own kick with a crash', () => {
    const v = endVoices(CODE, ROWS, 12, 16);
    const of = (s: string) => v.find((x) => x.sound === s);
    expect(of('sawtooth')!.notes).toEqual([36]);
    expect([0, 4, 7]).toContain(of('piano')!.notes[0] % 12);
    expect(of('bd')).toMatchObject({ notes: [], chain: expect.stringContaining('.bank("909")') });
    expect(of('cr')).toBeDefined();
  });

  test('no drums where the track ends: no hit', () => {
    expect(endVoices(CODE, ROWS.filter((r) => r[2] !== null || r[0] < 12), 12, 16).some((x) => !x.notes.length)).toBe(false);
  });

  test('a maqam with quarter tones gets an open fifth, never a third', () => {
    const rast: NoteRow[] = [60, 62, 63.5, 65, 67, 69, 70.5, 60].map((m, i) => [i / 8, (i + 1) / 8, m, 'oud', 1]);
    expect(homeChord(rast, 0)).toEqual([0, 7]);
  });

  test('a hand drum ends on its own low stroke', () => {
    const rows: NoteRow[] = [[0, 0.1, null, 'darbuka_doum', 1], [0.5, 0.6, null, 'riq_tek', 1]];
    expect(endVoices('s("darbuka_doum riq_tek")', rows, 0, 1).map((x) => x.sound)).toEqual(['darbuka_doum', 'riq_jingle']);
  });

  test('each sound keeps the settings of its part; a moving gain is read, a wet room is dried', () => {
    const code = 'const keys = note("c4").s("piano").gain("0.2 0.45").lpf(900).room(.9).delay(.5)\nstack(keys, s("bd").bank("808").gain(.7))';
    expect(soundChain(code, 'piano')).toBe('.gain(0.45).lpf(900).room(0.35)');
    expect(soundChain(code, 'bd')).toContain('.bank("808").gain(0.7)');
    expect(soundChain(code, 'oud')).toBe('.gain(0.4)');
  });

  test('the notes are read from the last bars of a long track, from the start of one with no sections', () => {
    expect(fitNoteRange([{ label: '', cycles: 200 }])).toEqual({ from: 136, to: 200 });
    expect(fitNoteRange(OPEN_TRACK)).toEqual({ from: 0, to: 16 });
  });

  test('closeEnd brings the last samples to zero and leaves the rest', () => {
    const x = new Float32Array(48000).fill(1);
    closeEnd([x], 48000);
    expect(x[47999]).toBeCloseTo(0, 6);
    expect(x[40000]).toBe(1);
    // made in pieces, it is the same file
    const y = new Float32Array(48000).fill(1);
    for (let a = 0; a < 48000; a += 7000) closeChunk([y.subarray(a, a + 7000)], a, 48000, 48000);
    expect(y).toEqual(x);
  });
});
