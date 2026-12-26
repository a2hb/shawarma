// Arabic mode's note check runs on the returned code in the real check service (check/globalSetup.ts starts it).
import { expect, test } from 'vitest';
import { arabicCard, arabicFallback, checkLine } from './arabicCheck';

const PICKS = { maqam: 'bayati', rhythm: 'maqsum', lead: 'oud' } as const;
const DRUMS = 's("darbuka_doum darbuka_tek ~ darbuka_tek darbuka_doum ~ darbuka_tek ~")';

test('inside: every note of the oud line is in Bayati (the quarter tone as a number, two octaves); drums are not checked', async () => {
  const code = `setcpm(25)\narrange([4, stack(${DRUMS}, note("50 51.5 53 55 57 58 60 62 63.5").s("oud"), note("38 45").s("sawtooth"))])`;
  const card = await arabicCard(code, PICKS);
  expect(card.used).toEqual({ lead: true, rhythm: true });
  // 4 cycles of 9 oud notes and 2 bass notes
  expect(card.check).toEqual({ notes: 44, outside: [], complete: true, clash: expect.any(Number) });
  expect(checkLine(card, 'en')).toBe('Every note is inside the maqam.');
  expect(arabicFallback(card, 'en')).toBe('Maqam Bayati on D, maqsum rhythm, oud in front. Every note is inside the maqam.');
  expect(arabicFallback(card, 'ar')).toBe('مقام بياتي على ري، إيقاع مقسوم والعود في المقدمة. كل النوتات داخل المقام.');
});

test('outside: E natural (not E half-flat) and B natural are named once each, by pitch; note names count too', async () => {
  const code = `setcpm(25)\narrange([2, stack(${DRUMS}, note("d3 e3 f3 b3 e4 64").s("oud"))])`;
  const card = await arabicCard(code, PICKS);
  expect(card.check).toEqual({ notes: 12, outside: [4, 11], complete: true, clash: expect.any(Number) });
  expect(checkLine(card, 'en')).toBe('2 notes are outside the maqam.');
  expect(checkLine(card, 'ar')).toBe('نوتتين برا المقام.');
});

test('a track with more notes than one listing holds is read to the end (pages)', async () => {
  const code = 'setcpm(60)\narrange([20, note("50*16").s("oud")], [1, note("52").s("ney")])';
  const card = await arabicCard(code, { maqam: 'bayati', lead: 'ney' });
  expect(card.check).toEqual({ notes: 321, outside: [4], complete: true, clash: expect.any(Number) });
  expect(card.used).toEqual({ lead: true, rhythm: false });
});

test('the default synth (a note with no sound) is checked too; a code that does not run, or no maqam, has no check', async () => {
  expect((await arabicCard('note("62 64")', PICKS)).check?.outside).toEqual([4]);
  expect(await arabicCard('this is not code(', PICKS)).toEqual({ picks: PICKS, used: null, check: null });
  expect(await arabicCard(`note("62 64").s("oud")`, { rhythm: 'saidi', lead: 'oud' })).toEqual({ picks: { rhythm: 'saidi', lead: 'oud' }, used: { lead: true, rhythm: false }, check: null });
});

test('a check service that cannot answer gives no check line, and the reply still gets its card', async () => {
  const down = async () => { throw new Error('check service unavailable'); };
  expect(await arabicCard('note("62").s("oud")', PICKS, {}, { inspect: down })).toEqual({ picks: PICKS, used: null, check: null });
  const card = await arabicCard('note("62").s("oud")', PICKS, {}, { queryEvents: down });
  expect(card).toEqual({ picks: PICKS, used: { lead: true, rhythm: false }, check: null });
  expect(checkLine(card, 'en')).toBeNull();
  expect(arabicFallback(card, 'en')).toBe('Maqam Bayati on D, maqsum rhythm, oud in front.');
});

test('one check asks for at most 12 listings; a track it could not read to the end says only what it read', async () => {
  let calls = 0;
  const { queryEvents } = await import('../check/client');
  const counting: typeof queryEvents = (...a) => { calls++; return queryEvents(...a); };
  const code = 'setcpm(60)\narrange([200, note("50*16").s("oud")])';
  const card = await arabicCard(code, PICKS, {}, { queryEvents: counting });
  expect(calls).toBe(12);
  expect(card.check).toMatchObject({ outside: [], complete: false });
  expect(checkLine(card, 'en')).toMatch(/^The first [\d,]+ notes are inside the maqam\.$/);
});

test('a check service that hangs is given up after the deadline: no line, or only what was read', async () => {
  const hang = () => new Promise<never>(() => {});
  const t0 = Date.now();
  expect(await arabicCard('note("62").s("oud")', PICKS, {}, { inspect: hang, deadlineMs: 200 })).toEqual({ picks: PICKS, used: null, check: null });
  expect(Date.now() - t0).toBeLessThan(2000);
  // the first listing answers, the next one hangs: what was read is said as "the first N notes"
  const { queryEvents } = await import('../check/client');
  let n = 0;
  const once: typeof queryEvents = (...a) => (n++ === 0 ? queryEvents(...a) : hang());
  const card = await arabicCard('setcpm(60)\narrange([20, note("50*16").s("oud")])', PICKS, {}, { queryEvents: once, deadlineMs: 3000 });
  expect(card.check).toMatchObject({ outside: [], complete: false });
  expect(checkLine(card, 'en')).toMatch(/^The first [\d,]+ notes are inside the maqam\.$/);
});
