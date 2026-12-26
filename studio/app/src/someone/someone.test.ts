// "A track for someone": the request sentence made from the answers (every occasion × answer, in both languages), the
// track's name, and what this browser remembers (only the two fixed values).
import { describe, expect, test } from 'vitest';
import { ar } from '../i18n/ar';
import { registerCatalogue } from '../i18n';
import { ASK_MAX } from '../projects/AskFirst';
import {
  DEFAULTS, previewLine, rememberSomeone, someoneOf, someoneRequest, someoneTrackName, SOMEONE_FEELS, SOMEONE_OCCASIONS, SOMEONE_RELATIONS, SOMEONE_SOUNDS,
  type SomeoneAnswers,
} from './someone';

registerCatalogue('ar', ar);

const ALL: SomeoneAnswers[] = SOMEONE_OCCASIONS.flatMap((occasion) => SOMEONE_RELATIONS.flatMap((relation) => SOMEONE_FEELS.flatMap((feel) => SOMEONE_SOUNDS.map((sound) => ({ occasion, relation, feel, sound })))));

/** The copy rules a request must pass (i18n/copy.test.ts, the glossary): applied to each sentence. */
const RULES_EN: [string, RegExp][] = [
  ['a placeholder left', /[{}]|undefined|null|NaN/],
  ['"song"', /\bsongs?\b/i],
  ['the engine\'s name', /strudel|tidal/i],
  ['"royalty-free"', /royalty/i],
  ['"open source"', /open[ -]source/i],
  ['a name or markup', /[<>]/],
];
const RULES_AR: [string, RegExp][] = [
  ['a placeholder left', /[{}]|undefined|null|NaN/],
  ['«أغنية»', /[أا]غني|[أا]غان/],
  ['Latin letters', /[A-Za-z]/],
  ['office Arabic', /يُ?رجى|قم بـ?|لاحقًا|لاحقاً/],
  ['Eastern digits', /[٠-٩]/],
];

describe('the request sentence', () => {
  test('there are 4 occasions × 6 relations × 4 feels × 4 sounds = 384 answer sets', () => {
    expect(ALL).toHaveLength(384);
  });
  test.each(['en', 'ar'] as const)('every answer set makes one sentence that passes the copy rules (%s)', (l) => {
    const rules = l === 'en' ? RULES_EN : RULES_AR;
    const seen = new Set<string>();
    for (const a of ALL) {
      const s = someoneRequest(a, l);
      for (const [why, re] of rules) expect(re.test(s), `${why}: ${s}`).toBe(false);
      expect(s.length).toBeGreaterThan(30);
      expect(s.length).toBeLessThanOrEqual(ASK_MAX);
      // the request says the track's occasion, who and the sound in words the chat reads
      if (l === 'en') expect(s).toMatch(/^A [a-z]+ .*track for (a friend|my [a-z]+), led by [a-z ]+\./);
      else expect(s).toMatch(/^لحن /);
      seen.add(s);
    }
    // each answer set makes its own sentence
    expect(seen.size).toBe(ALL.length);
  });
  test('the example, word for word', () => {
    expect(someoneRequest({ occasion: 'graduation', relation: 'friend', feel: 'proud', sound: 'strings' }, 'en'))
      .toBe('A proud graduation track for a friend, led by warm strings. Start small and build to a big ending.');
    expect(someoneRequest({ occasion: 'eid', relation: 'family', feel: 'calm', sound: 'oud' }, 'ar'))
      .toBe('لحن عيد هادي لأهلي، يقوده العود والطبول. دافي وفيه فرحة، مثل صباح العيد مع الأهل.');
  });
  test('each occasion has its one-tap answers ready (Graduation is "Proud")', () => {
    expect(DEFAULTS.graduation.feel).toBe('proud');
    for (const o of SOMEONE_OCCASIONS) { expect(SOMEONE_FEELS).toContain(DEFAULTS[o].feel); expect(SOMEONE_SOUNDS).toContain(DEFAULTS[o].sound); }
  });
});

describe('the track and its page', () => {
  test.each(['en', 'ar'] as const)('the track is named after the occasion, never anything typed (%s)', (l) => {
    const names = SOMEONE_OCCASIONS.map((o) => someoneTrackName(o, l));
    expect(new Set(names).size).toBe(4);
    for (const n of names) { expect(n).toMatch(/[\p{L}]/u); expect(n.length).toBeLessThanOrEqual(60); expect(n).not.toMatch(/[{}<>]|\bsong/i); }
    expect(someoneTrackName('graduation', 'en')).toBe('Graduation day');
  });
  test('the note shows the line the page will carry', () => {
    expect(previewLine({ occasion: 'graduation', relation: 'friend' }, 'en')).toBe('Made for a friend · Graduation');
  });
});

describe('what this browser remembers', () => {
  const memory = (): Storage => {
    const m = new Map<string, string>();
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, v); }, removeItem: (k) => { m.delete(k); }, clear: () => m.clear(), key: () => null, get length() { return m.size; } };
  };
  test('only the two fixed values per track, and nothing for any other track', () => {
    const s = memory();
    rememberSomeone('graduation-day', { occasion: 'graduation', relation: 'friend' }, s);
    expect(someoneOf('graduation-day', s)).toEqual({ occasion: 'graduation', relation: 'friend' });
    expect(someoneOf('night-drive', s)).toBeNull();
    expect(JSON.parse(s.getItem('shawarma.someone')!)).toEqual({ 'graduation-day': { occasion: 'graduation', relation: 'friend' } });
  });
  test('a value off the lists (an old or edited entry) is read as nothing', () => {
    const s = memory();
    s.setItem('shawarma.someone', JSON.stringify({ a: { occasion: 'wedding', relation: 'friend' }, b: { occasion: 'eid', relation: 'Sara' }, c: 'x' }));
    expect(someoneOf('a', s)).toBeNull();
    expect(someoneOf('b', s)).toBeNull();
    expect(someoneOf('c', s)).toBeNull();
    s.setItem('shawarma.someone', 'not json');
    expect(someoneOf('a', s)).toBeNull();
  });
  test('keeps the newest 50 tracks', () => {
    const s = memory();
    for (let i = 0; i < 60; i++) rememberSomeone(`t${i}`, { occasion: 'eid', relation: 'mum' }, s);
    expect(someoneOf('t9', s)).toBeNull();
    expect(someoneOf('t10', s)).not.toBeNull();
    expect(someoneOf('t59', s)).not.toBeNull();
  });
});
