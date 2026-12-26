// The guides' live editor: Edit on every example of the three guides (and nowhere else) with the page's text as it was, the
// code kept in this browser and carried into the app. The taps and the editor itself: e2e-hosted/liveGuides.spec.ts.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, vi } from 'vitest';
import { loadLang, setLang } from '../../i18n';
import { openSpecial } from '../../projects/openLink';
import { ALL_PUBLIC_ROUTES, renderPage } from '../../seo/render';
import { CARRY_MS, carriedCode, carryCode, dropCarried, GUIDE_OPEN, saveCode, savedCode } from './guideCode';
import { clipSrc } from './audio';
import { addCall, STARTER } from './liveCode';
import { CHEAT_SHEET, SNIPPETS } from './snippets';

vi.mock('../../runtime/client', () => ({ getRuntime: () => ({}), setSoundPacks: () => {}, RuntimeClient: class {} }));

const TEMPLATE = fs.readFileSync(path.resolve(process.cwd(), 'site', ['index', 'html'].join('.')), 'utf8');
const page = (p: string) => renderPage(TEMPLATE, ALL_PUBLIC_ROUTES.find((r) => r.path === p)!, 'https://shawarma.example', { fontHref: '/a.woff2', arFonts: { text: ['/b.woff2'], hero: ['/c.woff2'] } });
const attrs = (html: string, name: string) => [...html.matchAll(new RegExp(`<button[^>]* ${name}="([^"]*)"[^>]*>`, 'g'))];
const plain = (s: string) => s.replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');

const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } }; };
const blocked = { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); }, removeItem: () => { throw new Error('no'); } };

test('the beat that waits in the column is a checked snippet with its own recording', () => {
  expect(STARTER).toEqual({ code: SNIPPETS.starter, audio: clipSrc('starter') });
});

test('a call goes to the end of the code', () => {
  expect(addCall('s("bd*4")', '.room(.3)')).toBe('s("bd*4").room(.3)');
  expect(addCall('s("bd*4");\n\n', '.room(.3)')).toBe('s("bd*4").room(.3)');
  expect(addCall('setcpm(30)\ns("bd") // kick', '.room(.3)')).toBe('setcpm(30)\ns("bd") // kick\n  .room(.3)');
  expect(addCall('samples("https://x.example/a")', '.room(.3)')).toBe('samples("https://x.example/a").room(.3)');
  expect(addCall('s("bd").room(.3)', '.room(.3)')).toBe('s("bd").room(.3)');
  expect(addCall('  ', '.room(.3)')).toBe('  ');
});

test('what was typed stays in this browser; an empty editor forgets it; blocked storage says so', () => {
  const m = memory();
  expect(savedCode(m)).toBeNull();
  expect(saveCode('s("bd")', m)).toBe(true);
  expect(savedCode(m)).toBe('s("bd")');
  saveCode(' ', m);
  expect(savedCode(m)).toBeNull();
  expect(saveCode('x', blocked)).toBe(false);
  expect(savedCode(blocked)).toBeNull();
  m.setItem('shawarma.guideCode', '{"code":3}');
  expect(savedCode(m)).toBeNull();
});

test('code on its way into the app waits until it is dropped, for a day', () => {
  const m = memory();
  carryCode('s("bd")', m, 1000);
  expect(carriedCode(m, 2000)).toBe('s("bd")');
  expect(carriedCode(m, 2000)).toBe('s("bd")');
  expect(carriedCode(m, 1000 + CARRY_MS)).toBeNull();
  dropCarried(m);
  expect(carriedCode(m, 2000)).toBeNull();
});

test('the address into the app holds the ask and never code', () => {
  expect(openSpecial('/open', GUIDE_OPEN.slice('/open'.length))).toEqual({ guide: true });
  for (const q of ['?guide=s("bd")', '?guide=', '?guide=2']) expect(openSpecial('/open', q)).toBeNull();
});

test.each(['', '/ar'])('%s the three guides have Edit on every example, and the text of the page is as before', async (l) => {
  if (l) { await loadLang('ar'); setLang('ar'); }
  try {
    const sheet = page(`${l}/learn/cheat-sheet`);
    const rows = CHEAT_SHEET.flatMap((g) => g.rows);
    expect(attrs(sheet, 'data-live-edit').map((m) => plain(/data-live-code="([^"]*)"/.exec(m[0])![1]))).toEqual(rows.map((r) => r.run));
    const adds = attrs(sheet, 'data-live-add').map((m) => plain(m[1]));
    expect(adds).toContain('.room(.5)');
    expect(adds.every((c) => c.startsWith('.') && !c.includes('...'))).toBe(true);
    expect(adds).not.toContain('.range(300, 2000)');
    for (const p of ['tutorial', 'drum-patterns']) {
      const html = page(`${l}/learn/${p}`);
      expect(attrs(html, 'data-live-edit').length).toBe([...html.matchAll(/<figure class="ld-codefig"/g)].length);
      expect(attrs(html, 'data-live-edit').length).toBeGreaterThan(5);
    }
    // icons and names only: no word is added to the page's text
    for (const m of sheet.matchAll(/<button[^>]*data-live-(?:edit|add)="[^>]*>(.*?)<\/button>/g)) { expect(m[0]).toMatch(/aria-label="[^"]+"/); expect(m[1].replace(/<[^>]*>/g, '')).toBe(''); }
    for (const p of ['', '/examples']) expect(page(`${l}/learn${p}`)).not.toContain('data-live-edit');
  } finally { setLang('en'); }
});
