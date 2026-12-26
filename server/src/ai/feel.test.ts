import { expect, test } from 'vitest';
import { claimsLikeness, cleanFeel, FEEL_FIELDS, namesIn } from './feel';

const feel = { tempo: '100 to 110 BPM, steady', groove: 'a kick on every beat, light shakers', key: 'minor, a little dark', sounds: 'warm bass, bright plucks, soft pads', mood: 'calm, but it moves' };

test('the five fields, in the card\'s order', () => {
  expect(FEEL_FIELDS).toEqual(['tempo', 'groove', 'key', 'sounds', 'mood']);
});

test('a clean feel passes as it is; anything but five plain lines is no feel', () => {
  expect(cleanFeel(feel, 'something like the Copper Owls, for a night drive')).toEqual(feel);
  // (three of five lines at least, below)
  expect(cleanFeel({ ...feel, mood: '' }, 'x')).toEqual({ ...feel, mood: '' });
  expect(cleanFeel({ ...feel, key: 7 }, 'x')).toBeNull();
  expect(cleanFeel(null, 'x')).toBeNull();
  expect(cleanFeel('fast', 'x')).toBeNull();
  const { mood: _, ...four } = feel;
  expect(cleanFeel(four, 'x')).toBeNull();
});

test('the capitalised words of a request: its names, not the words every request starts with', () => {
  expect(namesIn('something like the Copper Owls, for a night drive')).toEqual(['Copper', 'Owls']);
  expect(namesIn('Make it like Daft Punk but I want it slower')).toEqual(['Daft', 'Punk']);
  expect(namesIn('The Legend of Zelda overworld, in 8-bit')).toEqual(['Legend', 'Zelda']);
  expect(namesIn('more bass')).toEqual([]);
});

test('a name the model put in a field is taken out, with the words that lean on it', () => {
  const request = 'something like the Copper Owls, for a night drive';
  const out = cleanFeel({
    tempo: '100 to 110 BPM, steady, as the Copper Owls play it',
    groove: 'a kick on every beat, like the Copper Owls',
    key: 'minor, a little dark',
    sounds: 'Copper Owls-style warm bass, bright plucks',
    mood: 'calm, in the style of The Copper Owls',
  }, request)!;
  for (const f of FEEL_FIELDS) {
    expect(out[f], f).not.toMatch(/copper|owls/i);
    expect(out[f], f).not.toMatch(/\b(like|style of|as)\s*$/i);
    expect(out[f], f).not.toMatch(/^[\s,;:-]|[\s,;:-]$/);
  }
  expect(out.groove).toBe('a kick on every beat');
  expect(out.mood).toBe('calm');
  expect(out.sounds).toBe('warm bass, bright plucks');
});

test('a field that was only the name is dropped; with fewer than three lines left there is no card at all', () => {
  expect(cleanFeel({ ...feel, mood: 'Copper Owls' }, 'like Copper Owls')).toEqual({ ...feel, mood: '' });
  expect(cleanFeel({ ...feel, mood: 'Copper Owls', key: 'Copper Owls', sounds: 'like the Copper Owls' }, 'like Copper Owls')).toBeNull();
});

test('no claim of likeness in a field, with a name or without', () => {
  const out = cleanFeel({ ...feel, mood: 'sounds like a famous band, calm' }, 'like that band')!;
  expect(out.mood).not.toMatch(/sounds like/i);
});

test('each line is short and one line', () => {
  const out = cleanFeel({ ...feel, sounds: `warm bass\n${'pads '.repeat(60)}` }, 'x')!;
  expect(out.sounds.length).toBeLessThanOrEqual(90);
  expect(out.sounds).not.toMatch(/\n/);
});

test('a sentence of the reply that claims likeness to a name of the request is dropped; others stay', () => {
  const names = namesIn('something like the Copper Owls');
  expect(claimsLikeness('Here is a groove that sounds like the Copper Owls.', names)).toBe(true);
  expect(claimsLikeness('A night drive in the style of Copper Owls.', names)).toBe(true);
  expect(claimsLikeness('The bass now sounds like a deep sub.', names)).toBe(false);
  expect(claimsLikeness('A steady kick with warm bass.', names)).toBe(false);
  expect(claimsLikeness('It sounds like them.', [])).toBe(false);
});

test('a name the model brought itself is taken out of its line, with "-style" and what leans on it', () => {
  const out = cleanFeel({ ...feel, sounds: 'Hans Zimmer-style church organ, deep strings', mood: 'vast, like a Christopher Nolan film' }, 'music like Interstellar')!;
  expect(out.sounds).toBe('church organ, deep strings');
  expect(out.mood).toBe('vast');
  for (const f of FEEL_FIELDS) expect(out[f], f).not.toMatch(/zimmer|hans|nolan|christopher|interstellar/i);
});

test('a request in small letters: the model\'s capitalised names still go', () => {
  const out = cleanFeel({ ...feel, groove: 'a four-on-the-floor kick, Daft Punk energy', mood: 'upbeat, inspired by Daft Punk' }, 'something like daft punk for my video')!;
  expect(out.groove).toBe('a four-on-the-floor kick, energy');
  expect(out.mood).toBe('upbeat');
  expect(JSON.stringify(out)).not.toMatch(/daft|punk/i);
});

test('ordinary words stay: a capital at the line\'s start, keys, modes, drum machines, BPM', () => {
  const plain = { tempo: 'Steady 120 BPM', groove: 'Swung hats over a TR-808 kick', key: 'D minor, Dorian colour', sounds: 'Warm bass, soft pads', mood: 'Calm, but it moves' };
  expect(cleanFeel(plain, 'x')).toEqual(plain);
});

test('a claim of likeness goes in every form: -style, in the style of, inspired by, à la, reminiscent of, and in Arabic', () => {
  const out = cleanFeel({
    tempo: 'slow, in the style of an old western',
    groove: 'à la old film scores, a slow pulse',
    key: 'minor, reminiscent of rain',
    sounds: 'على طريقة أفلام الغرب، عود هادي',
    mood: 'مستوحى من موسيقى قديمة، هادي',
  }, 'x')!;
  expect(out).toEqual({ tempo: 'slow', groove: 'a slow pulse', key: 'minor', sounds: 'عود هادي', mood: 'هادي' });
});

test('a line left under 3 characters is dropped; fewer than 3 of 5 lines left: no card', () => {
  expect(cleanFeel({ ...feel, mood: 'ok' }, 'x')).toEqual({ ...feel, mood: '' });
  expect(cleanFeel({ ...feel, mood: 'ok', key: 'Copper Owls', tempo: '' }, 'Copper Owls')).toBeNull();
});
