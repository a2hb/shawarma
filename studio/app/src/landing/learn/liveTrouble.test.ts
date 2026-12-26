// What the guides' live editor says when the code does not run: plain words first, never nothing, never only raw words.
import { expect, test } from 'vitest';
import { RuntimeError } from '../../runtime/errors';
import { runtimeSentences } from '../../runtime/content/words';
import { missingSound, troubleOf } from './liveTrouble';

test('a mistake with a line names the line; without one, plain words and the details', () => {
  expect(troubleOf(new RuntimeError({ message: 'Unexpected token (2:5)', line: 2, col: 6 }))).toEqual({ text: 'Something is wrong on line 2.' });
  expect(troubleOf(new RuntimeError({ message: 'x.rooom is not a function' }))).toEqual({ text: 'Something is wrong in the code. The details:', details: 'x.rooom is not a function' });
});
test('the engine\'s own sentences stay; anything else is said plainly', () => {
  const own = runtimeSentences()[0];
  expect(troubleOf(new RuntimeError({ message: own }))).toEqual({ text: own });
  expect(troubleOf(new Error('boom')).text).not.toContain('boom');
});
test('a sound that does not exist is found in the engine\'s line', () => {
  expect(missingSound('[getTrigger] error: sound pianno not found! Is it loaded?')).toBe('pianno');
  expect(missingSound('hello')).toBeNull();
});
