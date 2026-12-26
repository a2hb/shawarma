import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { expect, test } from 'vitest';
import { replyText } from './replyText';

/** The nodes as text: bold as <b>, lists as <ul>/<ol> with <li>. */
const node = (n: ReactNode): string => {
  if (!isValidElement(n)) return String(n);
  const el = n as ReactElement<{ children: ReactNode }>;
  const kids = ([] as ReactNode[]).concat(el.props.children ?? []).map(node).join('');
  const tag = el.type === 'strong' ? 'b' : String(el.type);
  return `<${tag}>${kids}</${tag}>`;
};
const flat = (t: string) => replyText(t).map(node).join('');

test('bold markers become bold, headings lose their #, plain text stays as written', () => {
  expect(flat('## Changes\nMore reverb.')).toBe('Changes\nMore reverb.');
  expect(flat('2 * 3 and a ** lone star')).toBe('2 * 3 and a ** lone star');
  expect(flat('A **big** hit.')).toBe('A <b>big</b> hit.');
});

test('lines starting "- " or "1. " become a list, with bold inside', () => {
  expect(flat('Ideas:\n- **Flute:** a bansuri vibrato.\n- More reverb\n\nPick one.')).toBe('Ideas:<ul><li><b>Flute:</b> a bansuri vibrato.</li><li>More reverb</li></ul>Pick one.');
  expect(flat('1. Drums\n2. Bass')).toBe('<ol><li>Drums</li><li>Bass</li></ol>');
});

test('the same words give the same nodes, so a re-render of the chat (each key in the change box) skips them', () => {
  const text = 'I made the kick **louder**.\n\n- The kick is up\n- The snare has more room';
  expect(replyText(text)).toBe(replyText(text));
  expect(replyText(`${text}!`)).not.toBe(replyText(text));
});
