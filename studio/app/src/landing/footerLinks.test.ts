// The footer (landing/footerLinks.ts): 12 plain links in 4 groups. The search pages (22 then, 18 now) left it for
// one list page, "What you can make" (/make), which reaches each of them once.
import { expect, test } from 'vitest';
import { defaultLinks, SOURCE_URL } from './contact';
import { footerGroups, HOME_ANCHORS, LIST_PATH, listGroups, MADE_FOR_PATHS } from './footerLinks';

const L = defaultLinks;
const flat = () => footerGroups(L).flatMap((g) => g.links);

test('there are 18 "Made for" pages and guides to place', () => {
  expect(MADE_FOR_PATHS).toHaveLength(18);
});

test('four groups, in sentence case: Make, Learn, Help, Legal', () => {
  expect(footerGroups(L).map((g) => g.title)).toEqual(['Make', 'Learn', 'Listen', 'Help']);
});

test('14 links, exactly the approved ones, in order, each address once', () => {
  expect(footerGroups(L).map((g) => g.links.map((l) => l.name))).toEqual([
    ['Make a track', 'What you can make', 'Pricing'],
    ['How it works', 'Learn the code', 'For developers'],
    ['Hear examples', 'Today’s track', 'Track library'],
    ['Questions', 'Contact', 'Privacy', 'Terms', 'Source code'],
  ]);
  const hrefs = flat().map((l) => l.href);
  expect(hrefs).toHaveLength(14);
  expect(new Set(hrefs).size).toBe(14);
  expect(hrefs).toEqual([
    `/#${HOME_ANCHORS.make}`, LIST_PATH, '/pricing',
    `/#${HOME_ANCHORS.how}`, '/learn', '/developers',
    `/#${HOME_ANCHORS.examples}`, '/daily', '/library',
    `/#${HOME_ANCHORS.questions}`, '/contact', '/privacy', '/terms', SOURCE_URL,
  ]);
});

test('no search page is in the footer; the list page is', () => {
  const hrefs = flat().map((l) => l.href);
  for (const p of MADE_FOR_PATHS) expect(hrefs, p).not.toContain(p);
  expect(hrefs).toContain('/make');
});

test('only the source code link leaves the site', () => {
  expect(flat().filter((l) => l.external).map((l) => l.href)).toEqual([SOURCE_URL]);
});

test('the list page: four groups reach all of them, each exactly once, with a line for each group', () => {
  const groups = listGroups();
  expect(groups.map((g) => g.title)).toEqual(['For videos', 'For games', 'Moods and styles', 'Tools and compare']);
  const all = groups.flatMap((g) => g.links.map((l) => l.href));
  expect(all).toHaveLength(19);   // the 18 and the game table
  for (const p of MADE_FOR_PATHS) expect(all.filter((h) => h === p), p).toHaveLength(1);
  for (const g of groups) expect(g.line.length, g.title).toBeGreaterThan(10);
  expect(groups[2].links.map((l) => l.href)).toContain('/make/arabic-music');
  // the Claude guide and the compare page sit under "Tools and compare"
  expect(groups[3].links.map((l) => l.href)).toEqual([
    '/tools/seamless-loop', '/tools/music-length', '/tools/loudness', '/tools/drum-pattern', '/tools/chord-progression', '/tools/loop-maker', '/make/music-with-stems',
    '/guides/claude-music', '/suno-alternative',
  ]);});
