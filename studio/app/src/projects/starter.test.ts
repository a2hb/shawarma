import { expect, test } from 'vitest';
import { BLANK_TEMPLATE, TEMPLATES } from './templates';
import { STARTERS, starterName } from './starter';

test('the chooser offers every template but the simple beat as a card, each with a plain line of how it sounds', () => {
  expect(STARTERS.map((t) => t.id)).toEqual(TEMPLATES.filter((t) => t !== BLANK_TEMPLATE).map((t) => t.id));
  for (const t of TEMPLATES) {
    expect(t.sound.length).toBeGreaterThan(10);
    expect(t.sound.length).toBeLessThan(80);   // one line on a phone card
    expect(t.sound).not.toMatch(/BPM|arrange|stack|\bcode\b/);   // what you hear, not how it is written
  }
});

test('a new project from a template takes its name, numbered when that name is taken', () => {
  expect(starterName('House groove', [])).toBe('House groove');
  expect(starterName('House groove', ['house groove', 'Other'])).toBe('House groove 2');
  expect(starterName('House groove', ['House groove', 'House groove 2'])).toBe('House groove 3');
});
