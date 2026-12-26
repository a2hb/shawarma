import { describe, expect, test } from 'vitest';
import { RIGHTS_OWN } from './rights';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  creditsText, loopFrames, midiFile, midiTracks, PACK_MAX_PARTS, PACK_RIGHTS, packFileStem, packPlan, pickLoop, soloCode, soundCreditsNeeded, type NoteRow,
} from './partsPack';
import { buildSongMap } from './songmap';

const SONG = `setcpm(30)
const drums = s("bd*2, hh*4").bank("808")
const bass = note("c2 e2").s("sawtooth")
const oudMelody = note("c4 e4 g4").s("oud")
arrange([4, stack(drums, bass)], [8, stack(drums, bass, oudMelody)], [4, oudMelody])
`;

describe('file names', () => {
  test('a name becomes a safe file-name piece: no path characters, no dots, lower case, words joined by "-"', () => {
    expect(packFileStem('Tavern night', 'track')).toBe('tavern-night');
    expect(packFileStem('../../etc/passwd', 'track')).toBe('etc-passwd');
    expect(packFileStem('a\\b:c*d?"e<f>g|h', 'track')).toBe('a-b-c-d-e-f-g-h');
    expect(packFileStem('...', 'track')).toBe('track');
    expect(packFileStem('', 'track')).toBe('track');
    expect(packFileStem('oudMelodyLow', 'part')).toBe('oud-melody-low');
    expect(packFileStem('gm_flute 2', 'part')).toBe('gm-flute-2');
    expect(packFileStem('x'.repeat(200), 'track').length).toBeLessThanOrEqual(40);
    for (const bad of ['con', 'NUL', 'com1', 'lpt9', 'aux', 'prn']) expect(packFileStem(bad, 'track')).toBe(`track-${bad.toLowerCase()}`);
    for (const n of ['a/b', 'a\0b', ' .hidden ', 'x..y']) expect(packFileStem(n, 'track')).not.toMatch(/[\\/\0.]|^$/);
  });

  test('an Arabic name stays readable: its letters are kept as they are', () => {
    expect(packFileStem('ليلة في الحانة', 'track')).toBe('ليلة-في-الحانة');
    expect(packFileStem('لحني ٣', 'track')).toBe('لحني-٣');
    expect(packFileStem('دربوكة/عود', 'part')).toBe('دربوكة-عود');
  });

  test('the plan lists each part, the whole track, the MIDI file, the loop file and the credits, in that order', () => {
    const p = packPlan(SONG, 'Tavern night');
    expect(p.files.map((f) => f.file)).toEqual(['drums.wav', 'bass.wav', 'oud-melody.wav', 'tavern-night.wav', 'tavern-night.mid', 'tavern-night-loop.wav', 'credits.txt']);
    expect(p.files.map((f) => f.kind)).toEqual(['part', 'part', 'part', 'mix', 'midi', 'loop', 'credits']);
    expect(p.zip).toBe('tavern-night-parts.zip');
    expect(p.parts.map((x) => x.id)).toEqual(['const:drums', 'const:bass', 'const:oudMelody']);
    expect(packPlan(SONG, 'Tavern night', { midi: false }).files.map((f) => f.kind)).not.toContain('midi');
  });

  test('no two files share a name, whatever the track and its parts are called', () => {
    const p = packPlan('const drums = s("bd")\nconst Drums = s("hh")\nconst credits = s("cp")\nstack(drums, Drums, credits)', 'Drums');
    const names = p.files.map((f) => f.file.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain('drums.wav');
    expect(names).toContain('credits.txt');
    const loopy = packPlan('const beatLoop = s("bd")\nconst beat = s("hh")\nstack(beatLoop, beat)', 'Beat');
    const l = loopy.files.map((f) => f.file.toLowerCase());
    expect(new Set(l).size).toBe(l.length);
  });

  test('a track of one part has no part files; more parts than the cap is said', () => {
    const one = packPlan('note("c e g").s("piano")', 'Solo');
    expect(one.files.map((f) => f.kind)).toEqual(['mix', 'midi', 'loop', 'credits']);
    expect(one.parts).toEqual([]);
    const many = Array.from({ length: PACK_MAX_PARTS + 2 }, (_, i) => `const p${i} = s("bd")`).join('\n') + `\nstack(${Array.from({ length: PACK_MAX_PARTS + 2 }, (_, i) => `p${i}`).join(', ')})`;
    expect(packPlan(many, 'Many').tooMany).toBe(PACK_MAX_PARTS + 2);
    expect(packPlan(SONG, 'x').tooMany).toBeNull();
  });

  test('the code for one part alone is the track with every other part muted (the player\'s own mute)', () => {
    const alone = soloCode(SONG, 'const:bass');
    expect(alone).toContain('const drums = silence');
    expect(alone).toContain('const oudMelody = silence');
    expect(alone).toContain('const bass = note("c2 e2").s("sawtooth")');
    expect(alone).toContain('arrange(');
  });
});

describe('the loop', () => {
  const map = buildSongMap([4, 8, 4], ['intro', 'full', 'end'], 0.5)!;
  test('it is the section where the most parts play, whole bars from its start', () => {
    const plays = [[true, true, false], [true, true, false], [false, true, true]];
    expect(pickLoop(map, plays, [10, 40, 5])).toEqual({ startCycle: 4, cycles: 8, section: 1 });
  });
  test('a tie goes to the section with more notes, then to the earlier one', () => {
    const plays = [[true, true, true]];
    expect(pickLoop(map, plays, [10, 40, 50])).toEqual({ startCycle: 12, cycles: 4, section: 2 });
    expect(pickLoop(map, plays, [10, 10, 10])).toEqual({ startCycle: 0, cycles: 4, section: 0 });
  });
  test('a silent section is never the loop; a long section gives its first bars (a power of two)', () => {
    expect(pickLoop(map, [[true, true, true]], [0, 0, 7])?.section).toBe(2);
    const long = buildSongMap([64, 2], null, 0.5)!;
    expect(pickLoop(long, [[true, true]], [100, 1], { maxSeconds: 40 })).toEqual({ startCycle: 0, cycles: 16, section: 0 });
  });
  test('a track with no sections loops its fixed length from the start', () => {
    expect(pickLoop(null, [], [12], { fallbackCycles: 8 })).toEqual({ startCycle: 0, cycles: 8, section: null });
  });
  test('the cut is on the bar: whole cycles, to the sample', () => {
    expect(loopFrames(8, 0.5, 48000)).toBe(768000);
    expect(loopFrames(4, 26 / 60, 48000)).toBe(Math.round((4 / (26 / 60)) * 48000));
  });
});

describe('MIDI', () => {
  const rows: NoteRow[] = [[0, 0.5, 60, 'piano', 1], [0.5, 1, 64.5, 'piano', 0.5], [0, 0.25, null, 'bd', 1], [0.5, 0.75, null, 'darbuka_doum', 1]];
  test('pitched notes keep their key, drums go to the drum channel on their standard keys, other hits to one key', () => {
    const { tracks, rounded } = midiTracks([{ name: 'keys', rows }]);
    expect(tracks).toHaveLength(1);
    const n = tracks[0].notes;
    expect(n.find((x) => x.begin === 0 && x.channel !== 9)).toMatchObject({ midi: 60, velocity: 100 });
    expect(n.find((x) => x.begin === 0.5 && x.midi === 65)).toMatchObject({ velocity: 50 });   // 64.5: the nearest key
    expect(n.find((x) => x.channel === 9)).toMatchObject({ midi: 36, begin: 0 });
    expect(n.find((x) => x.begin === 0.5 && x.midi === 60)).toBeTruthy();   // a hit the standard drum keys do not name
    expect(rounded).toBe(1);
  });

  test('the file is a format 1 MIDI file: a tempo track, then one track per part, in ticks from the cycle', () => {
    const { tracks } = midiTracks([{ name: 'keys', rows: rows.slice(0, 2) }, { name: 'drums', rows: rows.slice(2, 3) }]);
    const bytes = midiFile(tracks, { cps: 0.5, title: 'Tavern night', cycles: 2 });
    const b = Buffer.from(bytes);
    expect(b.toString('latin1', 0, 4)).toBe('MThd');
    expect(b.readUInt32BE(4)).toBe(6);
    expect(b.readUInt16BE(8)).toBe(1);        // format 1
    expect(b.readUInt16BE(10)).toBe(3);       // tempo track + 2 parts
    expect(b.readUInt16BE(12)).toBe(480);     // ticks per quarter note
    // every track chunk is whole and ends with End of Track
    let o = 14; let n = 0;
    while (o < b.length) {
      expect(b.toString('latin1', o, o + 4)).toBe('MTrk');
      const len = b.readUInt32BE(o + 4);
      expect([...b.subarray(o + 8 + len - 3, o + 8 + len)]).toEqual([0xff, 0x2f, 0x00]);
      o += 8 + len; n++;
    }
    expect(o).toBe(b.length);
    expect(n).toBe(3);
    // tempo: 0.5 cycles a second, 4 beats a cycle = 120 BPM = 500000 microseconds a beat
    const tempo = b.indexOf(Buffer.from([0xff, 0x51, 0x03]));
    expect(b.readUIntBE(tempo + 3, 3)).toBe(500000);
    // the first note: on at tick 0 (key 60, velocity 100), off a quarter cycle... half a cycle = 960 ticks later
    const on = b.indexOf(Buffer.from([0x90, 60, 100]));
    expect(on).toBeGreaterThan(0);
    expect(b.indexOf(Buffer.from([0x87, 0x40, 0x80, 60, 0]))).toBeGreaterThan(on);   // delta 960 = 0x87 0x40, note off
  });

  test('a note never ends after the track does, and never has no length', () => {
    const { tracks } = midiTracks([{ name: 'a', rows: [[1.5, 9, 60, 'piano', 1], [1, 1, 62, 'piano', 1]] }]);
    const b = Buffer.from(midiFile(tracks, { cps: 1, title: 't', cycles: 2 }));
    expect(b.indexOf(Buffer.from([0x90, 62, 100, 0x01, 0x80, 62, 0]))).toBeGreaterThan(0);   // one tick long
    expect(b.includes(Buffer.from([0x80, 60, 0]))).toBe(true);
  });
});

describe('credits', () => {
  test('only the sounds the track uses that ask for a credit are listed', () => {
    const c = soundCreditsNeeded(['piano', 'bd', 'gm_flute', 'ney', 'mridangam_ta', 'sawtooth', 'vibraphone'], 'hosted');
    expect(c.map((x) => x.author)).toEqual(expect.arrayContaining(['Alexander Holm', 'ajaysm (Freesound)']));
    expect(c.some((x) => /General MIDI/.test(x.title))).toBe(true);
    expect(c.some((x) => /Mridangam/.test(x.title))).toBe(true);
    expect(c).toHaveLength(4);
    expect(soundCreditsNeeded(['bd', 'sawtooth', 'darbuka_doum', 'oud'], 'hosted')).toEqual([]);
    expect(soundCreditsNeeded(['ney:3'], 'hosted')).toHaveLength(1);
  });

  test('credits.txt names the track, the credits, how the loop was picked and the right-to-use line', () => {
    const text = creditsText({
      track: 'Tavern night', termsUrl: 'https://example.test/terms', credits: soundCreditsNeeded(['piano'], 'hosted'),
      files: packPlan(SONG, 'Tavern night').files, loop: { startCycle: 4, cycles: 8, section: 1, label: 'full' }, midi: { rounded: 0 },
    });
    expect(text).toContain('Tavern night');
    expect(text).toContain('Salamander Grand Piano V3');
    expect(text).toContain('Alexander Holm');
    expect(text).toContain('CC BY 3.0');
    expect(text).toContain(PACK_RIGHTS);
    expect(text).toContain('https://example.test/terms#use-by-plan');
    expect(text).toContain('tavern-night-loop.wav');
    expect(text).toMatch(/bars 5 to 12/);
    expect(text).not.toMatch(/royalty|stems?\b/i);
    const none = creditsText({ track: 'x', termsUrl: 'https://example.test/terms', credits: [], files: packPlan(SONG, 'x', { midi: false }).files, loop: { startCycle: 0, cycles: 8, section: null }, midi: null, noMidiWhy: 'the notes could not be read' });
    expect(none).toContain('No sound in this track asks for a credit.');
    expect(none).toContain('the notes could not be read');
    expect(none).not.toMatch(/royalty|stems?\b/i);
  });

  test('the right-to-use line is the Terms page\'s own sentence', () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const terms = readFileSync(path.join(here, '../../app/src/landing/legal/terms.en.tsx'), 'utf8');
    expect(terms).toContain('{RIGHTS_OWN.en}');
    expect(RIGHTS_OWN.en).toContain(PACK_RIGHTS.replace(/\.$/, ''));
  });
});
