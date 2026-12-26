// "Change this beat by asking" on the Learn pages (ChangeExample.tsx, exampleChange.ts, tryExamples.ts) and the players of
// /learn/examples (ExamplePlayer.tsx): every example has Play and the box, the server's list has the pages' code, and the box
// asks once and shows the changed track or the way on.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, vi } from 'vitest';
import { loadLang, setLang, type Lang } from '../../i18n';
import { TEMPLATES } from '../../projects/templates';
import { pageMarkdown } from '../../seo/markdown';
import { renderPage, ALL_PUBLIC_ROUTES } from '../../seo/render';
import { CLIP_FILES, exampleKey } from './audio';
import { peaksOf, wavePath } from './ExamplePlayer';
import { SNIPPETS } from './snippets';
import { canChangeExample, tryExamples } from './tryExamples';

vi.mock('../../runtime/client', () => ({ getRuntime: () => ({}), setSoundPacks: () => {} }));

const TEMPLATE = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../site', ['index', 'html'].join('.')), 'utf8');
const route = (p: string) => ALL_PUBLIC_ROUTES.find((r) => r.path === p)!;
const page = (p: string) => renderPage(TEMPLATE, route(p), 'https://shawarma.example', { fontHref: '/a.woff2', arFonts: { text: ['/b.woff2'], hero: ['/c.woff2'] } });
const boxes = (html: string) => [...html.matchAll(/data-example-change="([^"]+)"/g)].map((m) => m[1]);

test.each([['en', '/learn/examples'], ['ar', '/ar/learn/examples']] as [Lang, string][])('%s examples page: each track has its player with a waveform and an open box', async (l, p) => {
  await loadLang(l);
  const html = page(p);
  setLang('en');
  expect(boxes(html)).toEqual(TEMPLATES.map((x) => exampleKey(x.id)));
  expect(html.match(/<details class="ld-change-ex"[^>]* open=""/g)).toHaveLength(TEMPLATES.length);
  expect(html.match(/data-change-chip="faster"/g)).toHaveLength(TEMPLATES.length);
  for (const x of TEMPLATES) expect(html).toContain(`data-listen="/learn-audio/${CLIP_FILES[exampleKey(x.id)].file}"`);
  expect(html.match(/class="ld-explay"/g)).toHaveLength(TEMPLATES.length);
});

test('the guides: every example that plays has a closed box, and the server knows each of them', () => {
  const known = tryExamples();
  for (const p of ['/learn/tutorial', '/learn/drum-patterns', '/learn']) {
    const html = page(p);
    const got = boxes(html);
    expect(got.length, p).toBeGreaterThan(4);
    expect(html, p).not.toMatch(/<details class="ld-change-ex"[^>]* open/);
    // one box for each Listen button with its text (the icon-only ones are links to other sounds)
    expect(got.length, p).toBe([...html.matchAll(/class="ld-listen-text"/g)].length);
    for (const k of got) expect(known[k]?.code, `${p}: ${k}`).toBeTruthy();
  }
});

test('the list for the server: the code of the pages, a name in both languages, keys the server accepts', () => {
  const list = tryExamples();
  expect(Object.keys(list).length).toBeGreaterThan(Object.keys(SNIPPETS).length);
  for (const [key, e] of Object.entries(list)) {
    expect(key).toMatch(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/);
    expect(canChangeExample(key)).toBe(true);
    expect(e.code.trim()).not.toBe('');
    expect(e.name.en && e.name.ar, key).toBeTruthy();
  }
  expect(list['example-house'].code).toBe(TEMPLATES.find((x) => x.id === 'house')!.code.trimEnd());
  expect(canChangeExample('constructor')).toBe(false);
});

test('the markdown copy for AI readers has the code and not the box', () => {
  const md = pageMarkdown(route('/learn/examples'), 'https://shawarma.example');
  expect(md).toContain('setcpm');
  expect(md).not.toContain('Change this beat by asking');
});

test('every example has a waveform of its present recording (else run scripts/learn-peaks.mjs)', () => {
  for (const x of TEMPLATES) {
    const p = peaksOf(exampleKey(x.id));
    expect(p, x.id).toHaveLength(64);
    expect(Math.max(...p!)).toBe(1);
  }
  expect(wavePath([0, 1])).toBe('M0 46h2.4v8h-2.4zM4 0h2.4v100h-2.4z');
});

/** The box as wireChange sees it, and a window whose server gives `answers` in turn. */
function setup(answers: { status: number; body: object }[]) {
  type Fn = (e: { preventDefault(): void }) => unknown;
  const chip = { dataset: { changeChip: 'faster' }, on: [] as Fn[], addEventListener(_t: string, fn: Fn) { this.on.push(fn); } };
  const box = { dataset: { changeState: 'open' } as Record<string, string>, innerHTML: '', querySelectorAll: () => [chip], querySelector: () => null };
  const el = { querySelector: (s: string) => (s === '[data-change]' ? box : null), isConnected: false } as unknown as HTMLElement;
  const posts: { url: string; body: unknown }[] = [];
  const events: string[] = [];
  const win = {
    fetch: async (url: string, init: { body: string }) => {
      posts.push({ url, body: JSON.parse(init.body) });
      const a = answers.shift()!;
      return { ok: a.status < 400, status: a.status, json: async () => a.body };
    },
    setTimeout: (fn: () => void) => setTimeout(fn, 0),
    umami: { track: (name: string) => { events.push(name); } },
    location: { pathname: '/learn/examples', search: '' },
  } as unknown as Window;
  return { win, el, box, posts, events, tap: () => chip.on.at(-1)!({ preventDefault() {} }) };
}
const settle = () => new Promise((ok) => setTimeout(ok, 20));
const made = { song: { id: 'abc123def456', request: 'House', code: 'setcpm(40)' }, change: { left: false, chip: 'faster', text: 'Make it faster' } };

test('a chip sends the example\'s key, never code; a change another tab is making is asked for again', async () => {
  const { wireChange } = await import('../tryBox');
  const s = setup([{ status: 409, body: { error: 'busy' } }, { status: 409, body: { error: 'busy' } }, { status: 200, body: { ...made, packsUrl: 'https://packs.example' } }]);
  const got: unknown[] = [];
  wireChange(s.win, s.el, { id: '', request: '', code: '' }, { changed: (n) => got.push([n.song.code, n.packsUrl]) }, { example: 'example-house', openHref: '/open?example=house' });
  expect(s.box.innerHTML).toContain('type="submit"');
  void s.tap();
  await vi.waitFor(() => expect(got).toHaveLength(1), { timeout: 10_000 });   // (three asks, one after the other)
  expect(s.posts).toEqual(Array(3).fill({ url: '/api/try/example', body: { example: 'example-house', chip: 'faster' } }));
  // with where the sounds are: without it the player asks servers the page's rules refuse, and the drums are silent
  expect(got).toEqual([['setcpm(40)', 'https://packs.example']]);
});

test('no free change now: plain words and the way into the app', async () => {
  const { wireChange } = await import('../tryBox');
  const s = setup([{ status: 200, body: { fallback: true, left: false } }]);
  wireChange(s.win, s.el, { id: '', request: '', code: '' }, { changed: () => {} }, { example: 'example-house', openHref: '/open?example=house' });
  void s.tap();
  await settle();
  expect(s.box.innerHTML).toContain('The free change is not available right now');
  expect(s.box.innerHTML).toContain('href="/open?example=house"');
});
