import { expect, test } from 'vitest';
import type { SlashCommand } from '@shawarma/shared';
import { findCommand, findSection, inMenuOrder, slashMatches } from './slash';

const cmd = (name: string, group: string, hint = ''): SlashCommand => ({ name, group, hint, example: `/${name}`, runs: 'chat' });
const list = [cmd('review', 'Listen', 'Listen to the song'), cmd('fix', 'Listen'), cmd('vary', 'Write', 'A new take on one part'), cmd('export', 'App')];

test('the menu opens while the name is typed, closes at the first space', () => {
  expect(slashMatches('/', list)?.map((c) => c.name)).toEqual(['review', 'fix', 'vary', 'export']);
  expect(slashMatches('/re', list)?.map((c) => c.name)).toEqual(['review']);
  expect(slashMatches('/take', list)?.map((c) => c.name)).toEqual(['vary']);   // found by its help
  expect(slashMatches('/review ', list)).toBeNull();
  expect(slashMatches('make it 1/4', list)).toBeNull();
});

test('a message starting with a listed command is that command; anything else is plain text', () => {
  expect(findCommand('/review drop', list)?.name).toBe('review');
  expect(findCommand('/Fix', list)?.name).toBe('fix');
  expect(findCommand('/nothing here', list)).toBeNull();
  expect(findCommand('play 1/4 notes', list)).toBeNull();
});

test('the menu order follows the groups', () => {
  expect(inMenuOrder([cmd('a', 'X'), cmd('b', 'Y'), cmd('c', 'X')]).map((c) => c.name)).toEqual(['a', 'c', 'b']);
});

test('sections by name, by the start of a name, or by number', () => {
  const s = [{ label: 'intro' }, { label: 'Drop A' }, { label: 'outro' }];
  expect(findSection(s, 'the drop a')).toBe(s[1]);
  expect(findSection(s, 'drop')).toBe(s[1]);
  expect(findSection(s, 'section 3')).toBe(s[2]);
  expect(findSection(s, '1')).toBe(s[0]);
  expect(findSection(s, 'bridge')).toBeNull();
});
