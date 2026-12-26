import { expect, test } from 'vitest';
import { SNIPPETS } from '../landing/learn/snippets';
import { noteGameAsk, openExampleHref, openSpecial, takeGameAsk, openRequest, openSnippetHref, triedPlaysOnOpen } from './openLink';
import { TEMPLATES } from './templates';

const search = (href: string) => new URL(href, 'https://x.invalid').search;

test('an example opens as its template, by name', () => {
  for (const t of TEMPLATES) {
    const href = openExampleHref(t.id);
    expect(href.startsWith('/open?')).toBe(true);
    expect(openRequest('/open', search(href))).toEqual({ name: t.name, code: t.code });
  }
});

test('a snippet opens with its code', () => {
  expect(openRequest('/open', search(openSnippetHref('first')))).toEqual({ name: 'Guide example', code: `${SNIPPETS.first}\n` });
});

test('anything else opens nothing: unknown ids, prototype names, code in the address, other pages', () => {
  for (const q of ['?example=nope', '?snippet=nope', '?snippet=__proto__', '?snippet=constructor', '?example=constructor', '?code=s("bd")', '', '?example=']) {
    expect(openRequest('/open', q), q).toBeNull();
  }
  expect(openRequest('/', search(openExampleHref('house')))).toBeNull();
  expect(openRequest('/open/', search(openExampleHref('house')))).toBeNull();
});

test('a ready game table opens as a track with its scenes marked in the code', async () => {
  const { READY } = await import('../table/ready');
  const { findScenes } = await import('@shawarma/shared');
  for (const t of READY) {
    const r = openRequest('/open', search(openExampleHref(`table-${t.id}`)))!;
    expect(r.code).toBe(t.code);
    expect(r.name.length).toBeGreaterThan(0);
    expect(findScenes(r.code)).toHaveLength(t.scenes.length);
  }
  expect(openRequest('/open', '?example=table-nope')).toBeNull();
});

test('an Arabic game set opens with its five scenes, named in the page\'s language', async () => {
  const { ARABIC_SETS } = await import('./sets');
  const { findScenes } = await import('@shawarma/shared');
  for (const s of ARABIC_SETS) {
    const r = openRequest('/open', search(openExampleHref(s.id)))!;
    expect(r).toEqual({ name: s.name.en, code: s.code });
    expect(findScenes(r.code).map((x) => x.name)).toEqual(['Menu', 'Level', 'Boss', 'Win', 'Lose']);
  }
});

test('a "Made for" page song opens as itself, by name', async () => {
  const { MADE_SONGS } = await import('../landing/made/pages');
  expect(MADE_SONGS.length).toBeGreaterThan(0);
  for (const m of MADE_SONGS) expect(openRequest('/open', search(openExampleHref(m.id))), m.id).toEqual({ name: m.name, code: m.code });
});

test('an agent\'s "open in the app" link (/open?song=<id>) opens that song of the account', async () => {
  const { openSpecial } = await import('./openLink');
  expect(openSpecial('/open', '?song=boss-hall')).toEqual({ song: 'boss-hall' });
  expect(openSpecial('/open', '?song=%D8%A3%D8%BA%D9%86%D9%8A%D8%A9')).toEqual({ song: 'أغنية' });
  for (const q of ['?song=', '?song=../x', '?song=a/b', '?song=-x', `?song=${'a'.repeat(65)}`]) expect(openSpecial('/open', q), q).toBeNull();
});

test("an /open?try link plays at once only for this browser's own track; anyone else's waits for Play", () => {
  expect(triedPlaysOnOpen('abc123def456', 'abc123def456')).toBe(true);    // made here, kept here
  expect(triedPlaysOnOpen('abc123def456', 'zzz999yyy888')).toBe(false);   // another visitor's track from a link
  expect(triedPlaysOnOpen('abc123def456', null)).toBe(false);             // another device, or nothing waiting here
});

test('a come-back mail\'s link may ask for a version of the track to preview (/open?song=<id>&version=<id>)', async () => {
  const { openSpecial } = await import('./openLink');
  expect(openSpecial('/open', '?song=tavern-night&version=p_Ab12-cd_9')).toEqual({ song: 'tavern-night', version: 'p_Ab12-cd_9' });
  // a version that is not an id is dropped; the track still opens
  for (const v of ['', '../x', 'a b', '<b>', 'x'.repeat(81)]) expect(openSpecial('/open', `?song=tavern-night&version=${encodeURIComponent(v)}`), v).toEqual({ song: 'tavern-night' });
  // only with a track of the account
  expect(openSpecial('/open', '?version=abc')).toBeNull();
});

test('"For games" on a shared page: the same open link, and the ask is taken once', () => {
  expect(openSpecial('/open', '?share=k3x9ab&for=game')).toEqual({ share: 'k3x9ab' });
  noteGameAsk('?share=k3x9ab');
  expect(takeGameAsk()).toBe(false);
  noteGameAsk('?share=k3x9ab&for=game');
  expect([takeGameAsk(), takeGameAsk()]).toEqual([true, false]);
});
