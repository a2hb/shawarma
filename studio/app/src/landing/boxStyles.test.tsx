// The home box's style chips: a tap plays 5 seconds of a real recording and writes a full request the visitor can
// edit; the button makes the track.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, expect, test } from 'vitest';
import { loadLang, tIn } from '../i18n';
import { BOX_STYLE_SECONDS, boxStyles, chipWords, FIRST_IDEAS, requestChips, surpriseChip } from './homeScrollLogic';
import { CLIP_FILES, clipSrc } from './learn/audio';
import { SongBox } from './SongBox';

const PUBLIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public');
beforeAll(async () => { await loadLang('ar'); });

test('three ideas stand in the box, by what brings visitors here; the others and "Surprise me" are behind "More"', () => {
  expect(FIRST_IDEAS).toBe(3);
  const html = renderToStaticMarkup(<SongBox styles={boxStyles('en')} />);
  const at = html.indexOf('<details');
  const ids = (h: string) => [...h.matchAll(/data-style="([a-z]+)"/g)].map((m) => m[1]);
  expect(ids(html.slice(0, at))).toEqual(['game', 'tavern', 'lofi']);
  expect(ids(html.slice(at))).toEqual(['maqsum', 'house']);
  expect(html.slice(at)).toContain('data-try-chip="surprise"');
  expect(html).toMatch(/<summary[^>]*>More<\/summary>/);
  // in Arabic the Arabic groove comes first
  expect(boxStyles('ar').slice(0, 3).map((s) => s.id)).toEqual(['maqsum', 'game', 'lofi']);
});

test('only styles that have a real recording to preview, each long enough for its 5 seconds', () => {
  const styles = boxStyles('en');
  expect(styles.map((s) => s.id)).toEqual(['game', 'tavern', 'lofi', 'maqsum', 'house']);
  for (const s of styles) {
    const src = clipSrc(s.clip);
    expect(src, s.id).not.toBeNull();
    expect(existsSync(path.join(PUBLIC, src!)), s.id).toBe(true);
    expect(CLIP_FILES[s.clip].seconds, s.id).toBeGreaterThanOrEqual(BOX_STYLE_SECONDS);
  }
});

test('a preview is 5 seconds', () => {
  expect(BOX_STYLE_SECONDS).toBe(5);
  const html = renderToStaticMarkup(<SongBox styles={boxStyles('en')} />);
  expect(html.match(/data-listen-seconds="5"/g)).toHaveLength(5);
  expect(tIn('en', 'site.box.styleHint')).toContain('5 seconds');
  expect(tIn('ar', 'site.box.styleHint')).toContain('5');
});

test('each style writes a full request the server takes, in both languages, and says its own style', () => {
  const said: Record<string, RegExp> = { maqsum: /maqsum/i, lofi: /lofi/i, house: /house/i, game: /game|boss/i, tavern: /tavern/i };
  for (const s of boxStyles('en')) {
    expect(s.ask, s.id).toMatch(said[s.id]);
    // a full request: several words, inside the box's and the server's limits (3 to 300 characters)
    expect(s.ask.split(/\s+/).length, s.id).toBeGreaterThanOrEqual(6);
    expect(s.ask.length, s.id).toBeLessThanOrEqual(300);
    expect(s.ask, s.id).not.toMatch(/\b(song|royalty)/i);
  }
  const ar = boxStyles('ar');
  expect(ar.map((s) => s.id).sort()).toEqual(boxStyles('en').map((s) => s.id).sort());
  for (const s of ar) {
    expect(s.name, s.id).toMatch(/[ء-ي]/);
    expect(s.ask, s.id).toMatch(/[ء-ي]/);
    expect(s.ask.length, s.id).toBeGreaterThan(20);
  }
});

test('a chip previews and writes; its first tap never makes the track (a second tap on it, or the button, does)', () => {
  const html = renderToStaticMarkup(<SongBox styles={boxStyles('en')} />);
  const chips = html.match(/<button[^>]*data-style="[^"]+"[^>]*>/g) ?? [];
  expect(chips).toHaveLength(5);
  for (const c of chips) {
    expect(c).toContain('type="button"');
    expect(c).toMatch(/data-listen="\/learn-audio\//);
    expect(c).toMatch(/data-style-ask="[^"]{20,}"/);
    expect(c).not.toContain('data-try-chip');
  }
  // an empty box still makes a track: the first style's request
  expect(html).toContain(`data-try-default="${boxStyles('en')[0].ask}"`);
  // two submits: "Make my track", and "Surprise me"
  expect(html.match(/type="submit"/g)).toHaveLength(2);
});

test('at most one style is marked New: a flag in the list, shown on its chip and in the line under them', () => {
  expect(boxStyles('en').filter((s) => s.isNew).length).toBeLessThanOrEqual(1);
  const plain = renderToStaticMarkup(<SongBox styles={boxStyles('en').map((s) => ({ ...s, isNew: false }))} />);
  expect(plain).not.toContain('hm-new');
  const flagged = renderToStaticMarkup(<SongBox styles={boxStyles('en').map((s) => ({ ...s, isNew: s.id === 'house' }))} />);
  expect(flagged.match(/class="hm-new"/g)).toHaveLength(1);
  expect(flagged).toContain('New style this week: House.');
});

test('"Surprise me" in the style box: a one-tap request (a submit) whose words are one of the three requests, in the page\'s language', () => {
  const html = renderToStaticMarkup(<SongBox styles={boxStyles('en')} />);
  const tags = html.match(/<button[^>]*data-try-chip="[^"]*"[^>]*>[^<]*<\/button>/g) ?? [];
  expect(tags).toHaveLength(1);
  const tag = tags[0] ?? '';
  expect(tag).toContain('type="submit"');
  expect(tag).toContain('data-try-chip="surprise"');
  expect(tag).toMatch(/>Surprise me<\/button>$/);
  const asks = JSON.parse((tag.match(/data-try-asks="([^"]*)"/)![1] ?? '').replace(/&quot;/g, '"')) as string[];
  expect(asks).toEqual(requestChips('en').map((c) => c.text));
  // it comes after the five style chips
  expect(html.indexOf('data-try-chip="surprise"')).toBeGreaterThan(html.lastIndexOf('data-style="'));
  expect(surpriseChip('ar')).toEqual({ id: 'surprise', text: 'فاجئني', asks: requestChips('ar').map((c) => c.text) });
  expect(tIn('en', 'site.box.styleHint')).toMatch(/second tap makes it/);
});

test('the words a one-tap chip sends: its own words, or one of "Surprise me"\'s requests', () => {
  const asks = ['Lofi to study', 'Boss fight', 'Khaleeji groove'];
  const surprise = { textContent: 'Surprise me', dataset: { tryAsks: JSON.stringify(asks) } };
  expect(chipWords(surprise, () => 0)).toBe('Lofi to study');
  expect(chipWords(surprise, () => 0.5)).toBe('Boss fight');
  expect(chipWords(surprise, () => 0.9999)).toBe('Khaleeji groove');
  expect(chipWords({ textContent: 'Boss fight', dataset: {} })).toBe('Boss fight');
  // a broken list is the chip's own words, never an empty request
  expect(chipWords({ textContent: 'Surprise me', dataset: { tryAsks: '[' } })).toBe('Surprise me');
  expect(chipWords({ textContent: 'x', dataset: { tryAsks: '[""]' } })).toBe('x');
});
