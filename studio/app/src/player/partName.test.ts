import { afterEach, expect, test } from 'vitest';
import { songParts } from '@shawarma/shared';
import { registerCatalogue, setLang } from '../i18n';
import { ar } from '../i18n/ar';
import { nameWords, partName, partNames } from './partName';

registerCatalogue('ar', ar);
afterEach(() => setLang('en'));

const full = (name: string, sound?: string) => partName({ name, ...(sound ? { sound } : {}) }).full;

test('code names split into words: camelCase, snake_case, digits, gm_ sounds', () => {
  expect(nameWords('oudMelodyInMaqamHijazLow')).toEqual(['oud', 'melody', 'in', 'maqam', 'hijaz', 'low']);
  expect(nameWords('sub_bass-2')).toEqual(['sub', 'bass', '2']);
  expect(nameWords('gm_acoustic_guitar')).toEqual(['acoustic', 'guitar']);
  expect(nameWords('TB303Line')).toEqual(['tb', '303', 'line']);
});

test('English: the sound first, then the rest of the code words', () => {
  expect(full('oudMelodyInMaqamHijazLow')).toBe('Oud — melody in maqam hijaz low');
  expect(full('darbukaMaqsumDumAndTekGroove')).toBe('Darbuka — maqsum dum and tek groove');
  expect(full('closedHatsSixteenths')).toBe('Closed hats — sixteenths');
  expect(full('subBassSineFollowingTheRoot')).toBe('Sub bass — sine following the root');
  expect(full('supersawLeadForTheBigDrop')).toBe('Supersaw lead — for the big drop');
  expect(full('squarePluckCounterMelody')).toBe('Pluck — counter melody');
  // the sound named later in the name still leads
  expect(full('warmPadDroneUnderEverything')).toBe('Pad — warm drone under everything');
  expect(full('whiteNoiseRiserBeforeDrop')).toBe('Noise riser — white before drop');
  expect(full('reverseCymbalFxAndImpact')).toBe('Reverse cymbal — fx and impact');
});

test('a name with no sound in it takes the sound it plays; a role word only when nothing names a sound', () => {
  expect(full('groove', 'darbuka_doum')).toBe('Darbuka — groove');
  expect(full('tomfillsLastBar', 'drums')).toBe('Drums — tomfills last bar');
  expect(full('melody', 'oud')).toBe('Oud — melody');
  expect(full('melodyLine')).toBe('Melody — line');
  expect(full('myCoolThing')).toBe('My cool thing');
});

test('one-word sounds, numbered twins and "Part N" from the parts finder', () => {
  expect(full('drums')).toBe('Drums');
  expect(full('sawtooth 2')).toBe('Saw synth 2');
  expect(full('Part 3')).toBe('Part 3');
  expect(partName({ name: 'kick' })).toEqual({ sound: 'Kick', what: '', full: 'Kick' });
  expect(partName({ name: 'rain' })).toEqual({ sound: 'Rain', what: '', full: 'Rain' });
  expect(full('softRainBed')).toBe('Rain — soft bed');
});

test('Arabic: the sound alone, never a half-English line', () => {
  setLang('ar');
  expect(full('oudMelodyInMaqamHijazLow')).toBe('عود');
  expect(full('riqJinglesOnTheOffbeats')).toBe('رق');
  expect(partName({ name: 'neyAnswer' })).toEqual({ sound: 'ناي', what: '', full: 'ناي' });
  expect(full('Part 2')).toBe('جزء 2');
  expect(full('drums 2')).toBe('طبول 2');
  expect(full('rainLight')).toBe('مطر');
});

test('Arabic lists: a repeated sound is numbered in order; a name with no known sound is «جزء N», not English', () => {
  setLang('ar');
  const list = partNames(['oudMelody', 'darbukaGroove', 'oudChordStabs', 'myCoolThing', 'oudEcho', 'drums 2', 'drums 3'].map((name) => ({ name })));
  expect(list.map((p) => p.full)).toEqual(['عود', 'دربوكة', 'عود 2', 'جزء 4', 'عود 3', 'طبول', 'طبول 2']);
  expect(list.every((p) => !/[a-z]/i.test(p.full) && p.what === '')).toBe(true);
  // every name stays different (they label Mute and Solo for a screen reader)
  expect(new Set(list.map((p) => p.full)).size).toBe(list.length);
});

test('English lists are the plain names, with no numbers added', () => {
  expect(partNames([{ name: 'oudMelody' }, { name: 'oudEcho' }]).map((p) => p.full)).toEqual(['Oud — melody', 'Oud — echo']);
});

test('the parts finder gives each part its sound, so every part of a real track gets a readable name', () => {
  const code = `const groove = s("darbuka_doum ~ darbuka_tek ~")\nconst line = note("d3 eb3").s("oud")\nconst subBass = note("d1").s("sine")\narrange([4, stack(groove, line, subBass)])\n`;
  const parts = songParts(code);
  expect(parts.map((p) => p.sound)).toEqual(['darbuka_doum', 'oud', 'sine']);
  expect(parts.map((p) => partName(p).full)).toEqual(['Darbuka — groove', 'Oud — line', 'Sub bass']);
});
