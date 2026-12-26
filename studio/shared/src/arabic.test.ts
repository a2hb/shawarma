import { expect, test } from 'vitest';
import {
  LEADS, MAQAMAT, RHYTHMS, arabicHint, arabicLine, checkMaqam, fixRequest, maqamNumbers, maqamOf, nextArabicIdeas,
  noteToNumber, pitchName, quarterTones, withArabicWords, moodOf, rhythmOf, tempoFor,
} from './arabic';

/** A maqam's notes as cents above its tonic. */
const cents = (id: string) => maqamOf(id)!.notes.map((x) => Math.round(x.step * 100));

test('each maqam has its exact degrees, in cents above the tonic (24-tone, quarter tones as written)', () => {
  expect(cents('rast')).toEqual([0, 200, 350, 500, 700, 900, 1050]);
  expect(cents('bayati')).toEqual([0, 150, 300, 500, 700, 800, 1000]);
  expect(cents('hijaz')).toEqual([0, 100, 400, 500, 700, 800, 1000]);
  expect(cents('saba')).toEqual([0, 150, 300, 400, 700, 800, 1000]);
  expect(cents('nahawand')).toEqual([0, 200, 300, 500, 700, 800, 1100]);
  expect(cents('kurd')).toEqual([0, 100, 300, 500, 700, 800, 1000]);
  // the tonic: C for Rast and Nahawand, D for the others
  expect(MAQAMAT.map((m) => [m.id, m.notes[0].en])).toEqual([['rast', 'C'], ['bayati', 'D'], ['hijaz', 'D'], ['saba', 'D'], ['nahawand', 'C'], ['kurd', 'D']]);
});

test("each maqam in the engine's notation: MIDI numbers, .5 for a quarter tone", () => {
  expect(maqamNumbers(maqamOf('bayati')!)).toEqual([62, 63.5, 65, 67, 69, 70, 72]);
  expect(maqamNumbers(maqamOf('rast')!)).toEqual([60, 62, 63.5, 65, 67, 69, 70.5]);
  expect(maqamNumbers(maqamOf('saba')!, 3)).toEqual([50, 51.5, 53, 54, 57, 58, 60]);
  expect(maqamNumbers(maqamOf('hijaz')!, 5)).toEqual([74, 75, 78, 79, 81, 82, 84]);
  // the quarter tones the picture marks
  expect(quarterTones(maqamOf('bayati')!).map((x) => x.en)).toEqual(['E half-flat']);
  expect(quarterTones(maqamOf('rast')!).map((x) => x.en)).toEqual(['E half-flat', 'B half-flat']);
  expect(quarterTones(maqamOf('hijaz')!)).toEqual([]);
  // every maqam has an Arabic name and a feel line in both languages
  for (const m of MAQAMAT) { expect(m.ar).toMatch(/\p{Script=Arabic}/u); expect(m.feel.en).toBeTruthy(); expect(m.feel.ar).toMatch(/\p{Script=Arabic}/u); }
});

test('the rhythms are written on the darbuka, with their counts', () => {
  const steps = (p: string) => p.split(' ').map((x) => (x === 'darbuka_doum' ? 'D' : x === 'darbuka_tek' ? 'T' : '-')).join('');
  expect(RHYTHMS.map((r) => [r.id, r.beats, steps(r.pattern)])).toEqual([
    ['maqsum', 4, 'DT-TD-T-'],
    ['saidi', 4, 'DT-DD-T-'],
    ['baladi', 4, 'DD-TD-T-'],
    ['malfuf', 2, 'D--T--T-'],
  ]);
  // only the library's two recorded lead instruments
  expect(LEADS.map((l) => l.sound)).toEqual(['oud', 'ney']);
});

test('the request words, in English and in Saudi Arabic', () => {
  const all = { maqam: 'bayati', rhythm: 'maqsum', lead: 'oud' } as const;
  expect(arabicLine(all)).toBe('Maqam Bayati on D, maqsum rhythm, oud in front.');
  expect(arabicLine(all, 'ar')).toBe('مقام بياتي على ري، إيقاع مقسوم والعود في المقدمة.');
  expect(arabicLine({ rhythm: 'malfuf' })).toBe('Malfuf rhythm.');
  expect(arabicLine({ lead: 'ney' }, 'ar')).toBe('الناي في المقدمة.');
  expect(arabicLine({ maqam: 'hijaz', rhythm: 'saidi' }, 'ar')).toBe('مقام حجاز على ري وإيقاع صعيدي.');
  expect(arabicLine({})).toBe('In an Arabic maqam.');
  expect(arabicLine({}, 'ar')).toBe('على مقام عربي.');
  expect(withArabicWords('a calm majlis evening, slow.', all)).toBe('a calm majlis evening, slow. Maqam Bayati on D, maqsum rhythm, oud in front.');
  expect(withArabicWords('سهرة في المجلس', { maqam: 'hijaz' }, 'ar')).toBe('سهرة في المجلس. مقام حجاز على ري.');
  expect(withArabicWords('  ', { maqam: 'hijaz' })).toBe('Maqam Hijaz on D.');
});

test('the hint for the model names the exact numbers, the pattern and the sound, and says to stay inside', () => {
  const h = arabicHint({ maqam: 'bayati', rhythm: 'maqsum', lead: 'oud' });
  expect(h).toContain('ARABIC MODE');
  // the oud's octave (D3 up), the quarter tone as a number
  expect(h).toContain('50 51.5 53 55 57 58 60');
  expect(h).toContain('E half-flat is a quarter tone');
  expect(h).toContain('s("darbuka_doum darbuka_tek ~ darbuka_tek darbuka_doum ~ darbuka_tek ~")');
  expect(h).toContain('setcpm(100/4)');
  expect(h).toContain('.s("oud")');
  expect(h).toMatch(/Stay inside the maqam/);
  // the ney's octave
  expect(arabicHint({ maqam: 'rast', lead: 'ney' })).toContain('72 74 75.5 77 79 81 82.5');
  expect(arabicHint({ maqam: 'rast' })).toContain('B flat (70)');
  // no maqam: the model chooses one; no lead or rhythm lines
  const loose = arabicHint({});
  expect(loose).toContain('maqam of your choice');
  expect(loose).not.toContain('darbuka');
  expect(loose).not.toContain('Lead instrument');
  expect(h).not.toMatch(/\bsongs?\b/i);
});

test('note values: numbers, names with accidentals, the default octave', () => {
  expect(noteToNumber(63.5)).toBe(63.5);
  expect(noteToNumber('63.5')).toBe(63.5);
  expect(noteToNumber('d4')).toBe(62);
  expect(noteToNumber('D3')).toBe(50);
  expect(noteToNumber('eb4')).toBe(63);
  expect(noteToNumber('f#2')).toBe(42);
  expect(noteToNumber('c')).toBe(48);
  expect(noteToNumber('x')).toBeNull();
  expect(noteToNumber(undefined)).toBeNull();
});

test('the maqam check: inside, outside, mixed octaves, drums ignored', () => {
  const oud = (...notes: (string | number)[]) => notes.map((note) => ({ sound: 'oud', note }));
  // inside: Bayati in three octaves, numbers and names, the quarter tone as written
  expect(checkMaqam(oud(50, 51.5, 53, 'g3', 69, 70, 'c5', 87.5, 38), 'bayati')).toEqual({ notes: 9, outside: [] });
  // outside: E (a semitone, not the quarter tone) and B natural, each named once though played twice
  expect(checkMaqam(oud(62, 64, 65, 'e3', 71, 'b2'), 'bayati')).toEqual({ notes: 6, outside: [4, 11] });
  // E flat is not E half-flat either
  expect(checkMaqam(oud('eb4'), 'bayati').outside).toEqual([3]);
  // a quarter tone that is not the maqam's (Hijaz has none)
  expect(checkMaqam(oud(63.5), 'hijaz').outside).toEqual([3.5]);
  // drums (with n numbers or notes), and sound numbers, are not checked
  const drums = [
    { sound: 'darbuka_doum' }, { sound: 'darbuka', note: 4 }, { sound: 'riq_jingle', note: 64 }, { sound: 'bd', note: 2 },
    { sound: 'hh' }, { sound: 'voice_words', note: 3 }, { sound: 'gm_acoustic_guitar_nylon', note: 2 },
    { sound: 'rain', note: 61 }, { sound: 'rain_light', note: 66 },
  ];
  expect(checkMaqam([...drums, ...oud(62)], 'bayati')).toEqual({ notes: 1, outside: [] });
  // Rast's B flat on the way down is inside; Nahawand's leading tone too
  expect(checkMaqam(oud(70, 70.5), 'rast').outside).toEqual([]);
  expect(checkMaqam(oud(71, 70), 'nahawand').outside).toEqual([]);
});

test('names of outside notes, the fix request and the next ideas', () => {
  expect(pitchName(4)).toBe('E');
  expect(pitchName(3.5)).toBe('E half-flat');
  expect(pitchName(3.5, 'ar')).toBe('مي نص بيمول');
  expect(pitchName(11, 'ar')).toBe('سي');
  const card = { picks: { maqam: 'bayati', rhythm: 'maqsum', lead: 'oud' } as const, used: { lead: true, rhythm: true }, check: { notes: 6, outside: [4, 11], complete: true } };
  expect(fixRequest(card)).toBe('Move the notes outside maqam Bayati (E, B) onto its notes: D, E half-flat, F, G, A, B flat, C.');
  expect(fixRequest(card, 'ar')).toBe('انقل النوتات اللي برا مقام بياتي (مي، سي) على نوتاته: ري، مي نص بيمول، فا، صول، لا، سي بيمول، دو.');
  expect(nextArabicIdeas(card.picks)).toEqual([
    { kind: 'maqam', id: 'hijaz', picks: { maqam: 'hijaz', rhythm: 'maqsum', lead: 'oud' } },
    { kind: 'rhythm', id: 'saidi', picks: { maqam: 'bayati', rhythm: 'saidi', lead: 'oud' } },
    { kind: 'lead', id: 'ney', picks: { maqam: 'bayati', rhythm: 'maqsum', lead: 'ney' } },
  ]);
});

// Tempo (engine-math fixes): malfuf was fixed at 120 BPM, 1.6 times too fast for "sad"; each rhythm now has a slow,
// a usual and a fast tempo, picked by the mood of the person's words.
test('tempo per rhythm and mood: a sad malfuf is slow, a wedding maqsum is fast', () => {
  expect(moodOf('sad music for a quiet evening')).toBe('slow');
  expect(moodOf('موسيقى حزينة في ليل ممطر')).toBe('slow');
  expect(moodOf('a wedding party, people dancing')).toBe('fast');
  expect(moodOf('إيقاع عرس سريع')).toBe('fast');
  expect(moodOf('a track for my brother')).toBe('usual');
  const malfuf = rhythmOf('malfuf')!;
  expect(tempoFor(malfuf, 'usual')).toBe(120);
  expect(tempoFor(malfuf, 'slow')).toBeLessThanOrEqual(80);
  for (const r of RHYTHMS) {
    expect(tempoFor(r, 'slow')).toBeLessThan(tempoFor(r, 'usual'));
    expect(tempoFor(r, 'usual')).toBeLessThan(tempoFor(r, 'fast'));
    expect(tempoFor(r, 'usual')).toBe(r.bpm);
  }
  // the hint gives the tempo of the person's mood
  const sad = arabicHint({ maqam: 'saba', rhythm: 'malfuf', lead: 'ney' }, 'sad music for a quiet evening');
  expect(sad).toContain(`about ${tempoFor(malfuf, 'slow')} BPM (setcpm(${tempoFor(malfuf, 'slow')}/2))`);
  expect(arabicHint({ rhythm: 'malfuf' })).toContain('about 120 BPM');
});

test('the hint: a quarter-tone maqam asks for open-fifth pads; the picks are a rule for notes, a shape for the rhythm', () => {
  const saba = arabicHint({ maqam: 'saba', rhythm: 'malfuf' });
  expect(saba).toMatch(/open fifth/);
  expect(saba).toMatch(/no third/);
  // a maqam without quarter tones may keep its triads
  expect(arabicHint({ maqam: 'kurd' })).not.toMatch(/open fifth/);
  // no "follow them exactly": the textbook rhythm is the basic shape a player varies
  expect(saba).not.toMatch(/follow them exactly/);
  expect(saba).toMatch(/basic shape/);
  // every pitched part on one shared chord cycle
  expect(saba).toMatch(/chord cycle/);
});

test('the maqam check also counts notes that clash when they sound together', () => {
  const ney = [74, 75.5, 77, 78, 77, 75.5, 74, 75.5].map((m, i) => ({ sound: 'ney', note: m, begin: i / 8, end: (i + 1) / 8 }));
  const triad = [62, 65, 69].map((m) => ({ sound: 'sawtooth', note: m, begin: 0, end: 1 }));
  const fifth = [62, 69].map((m) => ({ sound: 'sawtooth', note: m, begin: 0, end: 1 }));
  const bad = checkMaqam([...ney, ...triad], 'saba');
  expect(bad.outside).toEqual([]);            // every note alone is inside Saba...
  expect(bad.clash).toBeGreaterThanOrEqual(0.4);   // ...but together they beat
  expect(checkMaqam([...ney, ...fifth], 'saba').clash).toBe(0);
  // events without timing (an older caller): no clash number
  expect(checkMaqam([{ sound: 'ney', note: 74 }], 'saba').clash).toBeUndefined();
  const card = { picks: { maqam: 'saba' as const }, used: null, check: { ...bad, complete: true } };
  expect(fixRequest(card)).toMatch(/open fifth/);
});

test('the oud is played as an oud: clip(1), risha tremolo for long notes, no long glides or drone', () => {
  const h = arabicHint({ maqam: 'bayati', lead: 'oud' });
  expect(h).toContain('.s("oud").clip(1)');
  expect(h).toMatch(/risha tremolo/);
  expect(h).toMatch(/no drone pad/);
  expect(arabicHint({ maqam: 'bayati', lead: 'ney' })).not.toMatch(/tremolo/);
});
