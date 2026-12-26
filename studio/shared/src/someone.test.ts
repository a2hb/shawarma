import { expect, test } from 'vitest';
import { isSomeoneOccasion, isSomeoneRelation, someoneFor, someoneLine, SOMEONE_OCCASIONS, SOMEONE_RELATIONS } from './someone';

test('the four occasions and the fixed relation words', () => {
  expect(SOMEONE_OCCASIONS).toEqual(['birthday', 'graduation', 'eid', 'friend']);
  expect(SOMEONE_RELATIONS).toEqual(['friend', 'mum', 'dad', 'sister', 'brother', 'family']);
});

test('only the listed values pass; anything else (a name, markup, another type) is refused', () => {
  expect(isSomeoneOccasion('graduation')).toBe(true);
  expect(isSomeoneRelation('mum')).toBe(true);
  for (const bad of ['wedding', 'Graduation', '<b>x</b>', '', ' eid', null, undefined, 3, {}, ['eid'], 'toString', '__proto__']) {
    expect(isSomeoneOccasion(bad)).toBe(false);
    expect(isSomeoneRelation(bad)).toBe(false);
  }
  expect(someoneFor('eid', 'family')).toEqual({ occasion: 'eid', relation: 'family' });
  expect(someoneFor('eid', null)).toBeNull();
  expect(someoneFor(null, 'family')).toBeNull();
  expect(someoneFor('eid', 'Sara')).toBeNull();
});

test('the line: "Made for a friend · Graduation", and no occasion for "A friend"', () => {
  expect(someoneLine('en', { occasion: 'graduation', relation: 'friend' })).toBe('Made for a friend · Graduation');
  expect(someoneLine('en', { occasion: 'birthday', relation: 'mum' })).toBe('Made for my mum · Birthday');
  expect(someoneLine('en', { occasion: 'friend', relation: 'sister' })).toBe('Made for my sister');
  expect(someoneLine('ar', { occasion: 'graduation', relation: 'friend' })).toBe('لحن لصديق · تخرّج');
  expect(someoneLine('ar', { occasion: 'friend', relation: 'family' })).toBe('لحن لأهلي');
});

test('every line, in both languages: short, no placeholder, no markup, the word list ("track", never "song")', () => {
  for (const occasion of SOMEONE_OCCASIONS) {
    for (const relation of SOMEONE_RELATIONS) {
      const en = someoneLine('en', { occasion, relation });
      const ar = someoneLine('ar', { occasion, relation });
      for (const s of [en, ar]) {
        expect(s).not.toMatch(/[{}<>]|undefined|null/);
        expect(s.split(/\s+/).length).toBeLessThanOrEqual(6);
      }
      expect(en).toMatch(/^Made for /);
      expect(en).not.toMatch(/\bsongs?\b/i);
      expect(ar).toMatch(/^لحن /);
      expect(ar).not.toMatch(/[أا]غني|[أا]غان|[A-Za-z]/);
    }
  }
});
