// "The feel" on the page: the server drops a line that held only a name or a claim (ai/feel.ts), so a card may come
// with three or four lines; the chat's card and the home page's card leave the empty ones out.
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { asFeel } from './feel';
import { FeelCard } from './FeelCard';
import { feelHtml } from '../landing/tryBox';

const full = { tempo: '100 to 110 BPM, steady', groove: 'a kick on every beat', key: 'minor, a little dark', sounds: 'warm bass, soft pads', mood: 'calm, but it moves' };

test('a feel with a line left out is still a feel; fewer than three lines, or not strings, is none', () => {
  expect(asFeel(full)).toEqual(full);
  expect(asFeel({ ...full, mood: '' })).toEqual({ ...full, mood: '' });
  expect(asFeel({ ...full, mood: '', key: '' })).toEqual({ ...full, mood: '', key: '' });
  expect(asFeel({ ...full, mood: '', key: '', tempo: '  ' })).toBeNull();
  expect(asFeel({ ...full, mood: 7 })).toBeNull();
  expect(asFeel(null)).toBeNull();
});

test('both cards draw only the lines that are there', () => {
  const four = { ...full, mood: '' };
  const chat = renderToStaticMarkup(<FeelCard feel={four} actions={null} />);
  expect(chat.match(/data-feel-line=/g)).toHaveLength(4);
  expect(chat).not.toContain('data-feel-line="mood"');
  const home = feelHtml(four, false);
  expect(home.match(/data-feel-line=/g)).toHaveLength(4);
  expect(home).not.toContain('data-feel-line="mood"');
});
