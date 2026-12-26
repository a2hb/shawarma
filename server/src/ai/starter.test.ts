import { expect, test } from 'vitest';
import { inspect } from '../check/client';
import { arabicHint, rhythmOf, tempoFor } from '@shawarma/shared';
import { ASKS_ARABIC, GROOVES, grooveFor } from './prompt';
import { STARTERS, SIMPLE_BEAT, pickStarter } from './starter';

const id = (request: string) => pickStarter(request).id;

test('a request that names a shipped style gets that style', () => {
  expect(id('Rainy lo-fi to study')).toBe('lofi');
  expect(id('a LoFi beat')).toBe('lofi');
  expect(id('Gulf wedding beat')).toBe('maqsum');
  expect(id('Oud and hand drums')).toBe('maqsum');
  expect(id('deep house for a club')).toBe('house');
  expect(id('dark trap with 808s')).toBe('trap');
  expect(id('old school hip hop')).toBe('boombap');
  expect(id('salsa with congas')).toBe('latin');
  expect(id('saidi rhythm')).toBe('saidi');
});

test('Arabic requests are matched too', () => {
  expect(id('إيقاع عرس خليجي')).toBe('maqsum');
  expect(id('عود وطبول')).toBe('maqsum');
  expect(id('لوفاي ومطر للمذاكرة')).toBe('lofi');
  expect(id('موسيقى قهوة هادية')).toBe('lofi');
  expect(id('إيقاع صعيدي')).toBe('saidi');
});

test('no shipped style in the words: the simple beat (at the mood\'s tempo)', () => {
  // at the tempo of the model's groove idea for the same words, which a slow request keeps at 100 BPM or under
  const slow = pickStarter('Slow tavern music');
  expect(slow).toMatchObject({ id: 'beat', bpm: grooveFor('Slow tavern music').bpm });
  expect(slow.bpm).toBeLessThanOrEqual(100);
  expect(slow.code).toContain(`setcpm(${slow.bpm}/4)`);
  expect(pickStarter('Surprise me')).toMatchObject({ id: 'beat', bpm: grooveFor('Surprise me').bpm });
  expect(id('Surprise me')).toBe('beat');
  expect(id('')).toBe('beat');
  expect(id('make something')).toBe('beat');
});

test('a word inside another word is no match', () => {
  expect(id('a household chore tune')).toBe('beat');      // not "house"
  expect(id('strapped for time')).toBe('beat');           // not "trap"
  expect(id('a chilly morning')).toBe('beat');            // not "chill"
});

test('the first style named in the request wins, and the same words give the same starter', () => {
  expect(id('lofi that turns into house')).toBe('lofi');
  expect(id('house that turns into lofi')).toBe('house');
  expect(pickStarter('Gulf wedding beat')).toEqual(pickStarter('Gulf wedding beat'));
});

test('every starter is a shipped groove (or the simple beat) with its tempo, and it plays', async () => {
  expect(STARTERS.map((s) => s.id)).toEqual(['beat', 'maqsum', 'saidi', 'boombap', 'house', 'trap', 'latin', 'lofi']);
  for (const s of STARTERS) {
    if (s.id !== 'beat') expect(GROOVES.some((g) => g.code === s.code && g.bpm === s.bpm), s.id).toBe(true);
    const rep = await inspect(s.code);
    expect(rep.ok, `${s.id}: ${rep.error}`).toBe(true);
    expect(rep.issues.filter((i) => i.kind === 'unknown_sound' || i.kind === 'eval_error'), s.id).toEqual([]);
  }
});

test('a starter carries no words of the request', () => {
  const s = pickStarter('lofi for my friend Sam at 12 Main Street');
  expect(JSON.stringify(s)).not.toMatch(/Sam|Main/);
});

// Maqam Saba on D, malfuf rhythm, ney in front.") played the 120 BPM simple beat as its starter (no style word
// matched: "ney" and "maqam" were in the model's Arabic word list, not the starter's), then a malfuf track: a jump
// between the two. The starter and the first track now agree: the same Arabic words, the picked rhythm, and the
// mood's tempo.
test('Arabic mode: the starter is the picked rhythm at the tempo of the request\'s mood', () => {
  const sad = 'sad music for a quiet evening. Maqam Saba on D, malfuf rhythm, ney in front.';
  const s = pickStarter(sad, { maqam: 'saba', rhythm: 'malfuf', lead: 'ney' });
  expect(s).toMatchObject({ id: 'malfuf', bpm: tempoFor(rhythmOf('malfuf')!, 'slow') });
  expect(s.code).toContain(rhythmOf('malfuf')!.pattern);
  expect(s.code).toContain(`setcpm(${s.bpm}/2)`);
  // the hint the model gets names the same tempo
  expect(arabicHint({ maqam: 'saba', rhythm: 'malfuf', lead: 'ney' }, sad)).toContain(`about ${s.bpm} BPM`);
  // without the mode, a request that asks for Arabic music gets an Arabic starter, as the model gets an Arabic groove
  for (const r of ['a ney over soft hand drums', 'maqam hijaz for a desert scene', sad]) {
    expect(ASKS_ARABIC.test(r)).toBe(true);
    expect(['maqsum', 'saidi', 'baladi', 'malfuf']).toContain(pickStarter(r).id);
  }
  // a named rhythm wins, at the mood's tempo
  expect(pickStarter(sad)).toMatchObject({ id: 'malfuf', bpm: 76 });
});

test('the groove idea the model gets is the starter that plays (same style, same tempo)', () => {
  for (const r of ['old school hip hop', 'deep house for a club', 'Gulf wedding beat', 'sad malfuf at night', 'Surprise me', 'Slow tavern music']) {
    const s = pickStarter(r);
    const g = grooveFor(r, s);
    // the simple beat is a neutral placeholder: the idea keeps its own style, at the beat's tempo
    if (s.id === 'beat') expect(g.bpm, r).toBe(s.bpm);
    else expect([g.style, g.bpm], r).toEqual([s.style, s.bpm]);
  }
});
