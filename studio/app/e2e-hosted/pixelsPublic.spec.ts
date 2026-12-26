// What a machine can see of the pixel check, on the production build (public pages and the game table): the words of
// a themed page never lie on its art (a sunset, a sun, a drawing), the game table's instruction is whole on the
// smallest phone, its side panel does not end in the middle of a sentence on a tablet, a bright button's words have
// 4.5 to 1, and the header, footer and breadcrumb are 44 px to a finger. PIXELS_URL points it at another server.
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { prodUrl } from './env';

const base = process.env.PIXELS_URL ?? prodUrl;
const WORLDS = ['/make/chiptune-music', '/make/dnd-music', '/make/lofi-study-music', '/make/video-background-music', '/make/music-with-stems', '/make/synthwave-music', '/make/horror-music',
  '/make/cinematic-music', '/make/arabic-music', '/guides/claude-music', '/tools/chord-progression', '/tools/drum-pattern', '/tools/loop-maker'];
const SIZES = [[320, 568], [390, 844], [844, 390], [820, 1180], [1024, 768], [1180, 820]] as const;

/** Every line of the breadcrumb, the title and the text under it, and every drawn piece of the scene that a line lies on. */
const onArt = (page: Page) => page.evaluate(() => {
  const PIECES = '.cl-chat, .lf-window, .lf-plant, .lf-mug, .tv-sign, .tv-shelf, .tv-d20, .ed-monitor, .mx-console, .dm-big, .cn-strip, .px-cloud, .px-block, .px-note, .px-hero, .px-ground, .sw-sun, .ky-staff-notes, .uc-moon';
  const lines: { text: string; r: DOMRect }[] = [];
  const walk = document.createTreeWalker(document.querySelector('.uc-hero-inner')!, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!n.textContent?.trim() || !n.parentElement?.closest('.ld-crumbs, .uc-title, .uc-lede')) continue;
    const g = document.createRange(); g.selectNodeContents(n);
    for (const r of Array.from(g.getClientRects())) lines.push({ text: n.textContent.trim().slice(0, 40), r });
  }
  const out: string[] = [];
  for (const p of Array.from(document.querySelectorAll(PIECES))) {
    const a = p.getBoundingClientRect();
    if (!a.width || !a.height || a.left >= innerWidth || a.right <= 0) continue;
    // a line's box is taller than its letters
    for (const { text, r } of lines) if (r.right > a.left + 3 && r.left < a.right - 3 && r.bottom - 5 > a.top && r.top + 5 < a.bottom) { out.push(`${p.getAttribute('class')} under "${text}"`); break; }
  }
  return out;
});

/** The colours really behind the breadcrumb and the text (their own letters taken away), against the words' colour: the share of
 *  points under 4.5 to 1. */
async function paleText(page: Page): Promise<string[]> {
  const inks = await page.evaluate(() => ['.ld-crumbs', '.uc-lede'].map((s) => { const el = document.querySelector(s); return el ? getComputedStyle(el).color : null; }));
  await page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; } .ld-crumbs, .ld-crumbs *, .uc-lede, .uc-lede * { color: transparent !important; text-shadow: none !important; text-decoration-color: transparent !important; }' });
  const out: string[] = [];
  for (const [i, sel] of ['.ld-crumbs', '.uc-lede'].entries()) {
    const el = page.locator(sel).first();
    if (!inks[i] || !(await el.count())) continue;
    const png = (await el.screenshot({ animations: 'disabled' })).toString('base64');
    // only where a line of words stands, not the art beside a short line
    const lines = await el.evaluate((e) => {
      const o = e.getBoundingClientRect(), g = document.createRange(), rects: DOMRect[] = [], walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) { g.selectNodeContents(n); rects.push(...Array.from(g.getClientRects())); }
      return rects.filter((r) => r.width > 1).map((r) => [(r.left - o.left) / o.width, (r.top - o.top) / o.height, (r.right - o.left) / o.width, (r.bottom - o.top) / o.height]);
    });
    const share = await page.evaluate(async ({ png, ink, lines }) => {
      const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const c = new OffscreenCanvas(img.width, img.height), g = c.getContext('2d')!;
      g.fillStyle = ink; g.fillRect(0, 0, 1, 1);
      const lum = (d: ArrayLike<number>, k: number) => { const f = (v: number) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(d[k]) + 0.7152 * f(d[k + 1]) + 0.0722 * f(d[k + 2]); };
      const text = lum(g.getImageData(0, 0, 1, 1).data, 0);
      g.drawImage(img, 0, 0);
      const { data } = g.getImageData(0, 0, img.width, img.height);
      let bad = 0, all = 0, worst = 21;
      for (let k = 0; k < data.length; k += 4 * 7) {
        const x = (k / 4 % img.width) / img.width, y = Math.floor(k / 4 / img.width) / img.height;
        if (!lines.some(([l, t, r, b]) => x >= l && x <= r && y >= t && y <= b)) continue;
        const b = lum(data, k); all++;
        const c = (Math.max(b, text) + 0.05) / (Math.min(b, text) + 0.05);
        worst = Math.min(worst, c); if (c < 4.5) bad++;
      }
      return { bad: all ? bad / all : 0, worst };
    }, { png, ink: inks[i]!, lines });
    if (share.bad > 0.01) out.push(`${sel}: ${Math.round(share.bad * 100)}% of the ground is too close to the words (${share.worst.toFixed(1)} to 1)`);
  }
  return out;
}

for (const lang of ['', '/ar']) for (const [width, height] of SIZES) {
  test(`the words of the themed pages never lie on their art: ${lang || 'en'} ${width}x${height}`, async ({ browser }) => {
    test.setTimeout(180_000);
    const ctx = await browser.newContext({ viewport: { width, height }, isMobile: width < 1100, hasTouch: width < 1100, reducedMotion: 'reduce', bypassCSP: true });
    const page = await ctx.newPage();
    const faults: string[] = [];
    for (const path of WORLDS) {
      await page.goto(`${base}${lang}${path}`);
      await page.evaluate(() => document.fonts.ready);
      for (const f of [...await onArt(page), ...await paleText(page)]) faults.push(`${path}: ${f}`);
    }
    expect(faults).toEqual([]);
    await ctx.close();
  });
}

for (const path of ['/table', '/ar/table']) {
  test(`${path} on the smallest phone: the instruction and every scene's line are whole`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    await page.goto(`${base}${path}`);
    await page.evaluate(() => document.fonts.ready);
    const cut = await page.evaluate(() => Array.from(document.querySelectorAll('.tb-now-words strong, .tb-now-words small, .tb-scene strong, .tb-scene small, .tb-end, .tb-heat button'))
      .filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 2).map((e) => e.textContent));
    expect(cut).toEqual([]);
    // and there is still room for scenes: one whole row and more
    const scenes = (await page.locator('.tb-scenes').boundingBox())!, card = (await page.locator('.tb-scene').first().boundingBox())!;
    expect(scenes.height).toBeGreaterThan(card.height * 1.3);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await ctx.close();
  });

  for (const [width, height] of [[820, 1180], [744, 1133], [1024, 1366]] as const) test(`${path} on a tablet of ${width}: the side panel is whole`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    await page.goto(`${base}${path}`);
    await page.evaluate(() => document.fonts.ready);
    expect(await page.locator('.tb-side').evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1);
    await ctx.close();
  });

  test(`${path} on a wide screen: the header, the board and the text start on one line`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await ctx.newPage();
    await page.goto(`${base}${path}`);
    const edge = (sel: string) => page.locator(sel).first().evaluate((e) => { const r = e.getBoundingClientRect(); return Math.round(document.documentElement.dir === 'rtl' ? innerWidth - r.right : r.left); });
    const board = await edge('.tb-title');
    for (const sel of ['.ld-brand', '.tbp-ai', '.tbp-body h2', '.ld-foot-brand']) expect(Math.abs(await edge(sel) - board), sel).toBeLessThanOrEqual(1);
    await ctx.close();
  });
}

test('a bright button\'s words have 4.5 to 1 on every themed page, in light and dark', async ({ browser }) => {
  test.setTimeout(180_000);
  const faults: string[] = [];
  for (const colorScheme of ['light', 'dark'] as const) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme });
    const page = await ctx.newPage();
    for (const path of ['/', '/pricing', '/suno-alternative', ...WORLDS]) {
      await page.goto(`${base}${path}`);
      faults.push(...(await page.evaluate(() => {
        const g = new OffscreenCanvas(1, 1).getContext('2d')!;
        const lum = (c: string) => { g.clearRect(0, 0, 1, 1); g.fillStyle = c; g.fillRect(0, 0, 1, 1); const [r, gr, b] = [...g.getImageData(0, 0, 1, 1).data].map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * gr + 0.0722 * b; };
        const out: string[] = [];
        for (const e of Array.from(document.querySelectorAll('.ld-make, .uc-cta'))) {
          if (!e.getClientRects().length) continue;
          const s = getComputedStyle(e), ink = lum(s.color);
          const grounds = s.backgroundImage === 'none' ? [s.backgroundColor] : s.backgroundImage.match(/(?:rgba?|color|oklch|oklab)\([^()]+\)/g) ?? [];
          const worst = Math.min(...grounds.map((c) => { const b = lum(c); return (Math.max(b, ink) + 0.05) / (Math.min(b, ink) + 0.05); }));
          if (worst < 4.5) out.push(`${e.className} "${e.textContent}" ${worst.toFixed(2)}`);
        }
        return [...new Set(out)];
      })).map((x) => `${colorScheme} ${path}: ${x}`));
    }
    await ctx.close();
  }
  expect(faults).toEqual([]);
});

for (const path of ['/', '/make/dnd-music', '/pricing', '/learn', '/table', '/ar/make/dnd-music']) {
  test(`${path}: the header, the breadcrumb and the footer are 44 px to a finger, and the name has air`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    await page.goto(`${base}${path}`);
    const small = await page.evaluate(() => Array.from(document.querySelectorAll('.ld-nav a, .ld-nav summary, .ld-crumbs a, .ld-foot a')).filter((e) => e.getClientRects().length)
      .map((e) => ({ t: e.textContent, h: e.getBoundingClientRect().height })).filter((x) => x.h < 43.9));
    expect(small).toEqual([]);
    const [name, pill] = [(await page.locator('.ld-brand').boundingBox())!, (await page.locator('.ld-nav nav').boundingBox())!];
    expect(path.startsWith('/ar') ? name.x - (pill.x + pill.width) : pill.x - (name.x + name.width)).toBeGreaterThanOrEqual(8);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await ctx.close();
  });
}

// on the biggest phones (430 and 440 wide) the tools kept their words, and Full screen was cut at the edge
for (const path of ['/table', '/ar/table']) for (const width of [360, 430, 440, 500, 600]) test(`${path} at ${width}: every tool is whole on the screen`, async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width, height: 932 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto(`${base}${path}`);
  await expect(page.locator('.tb-fullb')).toBeVisible();
  const boxes = await page.locator('.tb-tools > *').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.right, r.height]; }));
  for (const [left, right, height] of boxes) { expect(left).toBeGreaterThanOrEqual(0); expect(right).toBeLessThanOrEqual(width); if (height) expect(height).toBeGreaterThanOrEqual(44); }
  await ctx.close();
});

// the 44 px play buttons lay on the words of the cheat sheet's rows
for (const width of [320, 390, 430]) test(`the cheat sheet at ${width}: no play button lies on a row's words`, async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto(`${base}/learn/cheat-sheet`);
  await page.evaluate(() => document.fonts.ready);
  const over = await page.locator('.ld-sheet tr:has(.ld-sheet-listen button)').evaluateAll((rows) => rows.filter((tr) => {
    const b = tr.querySelector('.ld-sheet-listen button')!.getBoundingClientRect();
    return Array.from(tr.querySelectorAll('td:not(.ld-sheet-listen)')).some((td) => {
      const r = document.createRange(); r.selectNodeContents(td);
      return Array.from(r.getClientRects()).some((x) => x.width > 0 && x.right > b.left && x.left < b.right && x.bottom > b.top + 1 && x.top < b.bottom - 1);
    });
  }).map((tr) => tr.textContent));
  expect(over).toEqual([]);
  await ctx.close();
});

for (const [width, height] of [[1280, 720], [1366, 768], [1440, 900]] as const) test(`/table at ${width}x${height}: what plays is on the first screen`, async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width, height } });
  const page = await ctx.newPage();
  await page.goto(`${base}/table`);
  const dock = (await page.locator('.tb-dock').boundingBox())!;
  expect(dock.y + dock.height).toBeLessThanOrEqual(height);
  await ctx.close();
});

// found in mobile Safari: a finger that stayed a moment on "Hear a track" selected the word "Hear", and nothing
// played
test('the words of a button cannot be selected, so a slow press on an iPhone still presses it', async ({ page }) => {
  for (const path of ['/', '/table', '/daily', '/tools/seamless-loop', '/make/game-music']) {
    await page.goto(`${base}${path}`);
    expect(await page.locator('button').evaluateAll((all) => all.filter((b) => getComputedStyle(b).userSelect !== 'none').map((b) => b.textContent)), path).toEqual([]);
  }
});

test('to a finger: the pricing links, the language link and the Win button are 44 px', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  for (const [path, sel] of [['/pricing', '.ld-making li > a'], ['/daily', '[data-lang-switch]'], ['/ar/table', '.tb-end']]) {
    await page.goto(`${base}${path}`);
    await expect(page.locator(sel).first()).toBeVisible();
    const small = await page.locator(sel).evaluateAll((all) => all.map((e) => e.getBoundingClientRect()).filter((r) => r.width && (r.width < 43.5 || r.height < 43.5)).map((r) => `${r.width}x${r.height}`));
    expect(small, path).toEqual([]);
  }
  await ctx.close();
});
