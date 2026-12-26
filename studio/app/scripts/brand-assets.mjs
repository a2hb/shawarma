// Renders the committed brand images into app/public with headless Chromium (@playwright/test):
//   og.png (1200x630 social image, from scripts/brand/og.html), favicon-32.png, apple-touch-icon.png (180),
//   icon-192.png, icon-512.png, icon-maskable-512.png (all from public/favicon.svg), and brand/shawarma-logo.png
//   (512, from brand/shawarma-logo.svg: the round logo for Google's account-linking screen).
// Run after changing the favicon or the social image design, then commit the PNGs:
//   node scripts/brand-assets.mjs        (from app/)
// The images have no URLs in them, so they do not depend on PUBLIC_URL.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pub = path.join(appDir, 'public');
const dataUrl = async (file, type) => `data:${type};base64,${(await fs.readFile(file)).toString('base64')}`;

// the SVG files, from the site's own drawing: a mark on an ink tile, the round logo, and the badge's mark
const { SKEWER, SKEWER_LINE, SLICES, SLICE_LINE } = await import('../src/brand/markPaths.ts');
/** The colours of a picture file: the site's --mark-* and ink. The skewer is cream on ink, ink on paper. */
const C = { slices: ['#ffab2e', '#f2551b', '#d42a6e'], ink: '#1d1612', cream: '#fff8ef' };
const markSvg = (pin, slices = C.slices) => `<g stroke-linejoin="round" stroke-linecap="round"><path d="${SKEWER}" fill="none" stroke="${pin}" stroke-width="${SKEWER_LINE}"/>${SLICES.map((d, i) => `<path d="${d}" fill="${slices[i]}" stroke="${slices[i]}" stroke-width="${SLICE_LINE}"/>`).join('')}</g>`;
const placed = (k, pin = C.cream) => `<g transform="translate(32 32) scale(${k}) translate(-32 -31.9)">${markSvg(pin)}</g>`;
const tileSvg = (k) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="15" fill="${C.ink}"/>${placed(k)}</svg>\n`;
await fs.writeFile(path.join(pub, 'favicon.svg'), tileSvg(0.96));
await fs.writeFile(path.join(pub, 'icon.svg'), tileSvg(0.8));
await fs.writeFile(path.join(pub, 'brand/shawarma-logo.svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 64 64"><title>Shawarma</title><circle cx="32" cy="32" r="32" fill="${C.ink}"/>${placed(0.74)}</svg>\n`);
for (const [theme, pin] of [['light', C.ink], ['dark', C.cream]]) {
  const file = path.join(pub, `brand/music-made-with-shawarma-${theme}.svg`);
  const svg = (await fs.readFile(file, 'utf8')).replace(/<g transform="translate\(.*<\/g>/s, `<g transform="translate(9 4) scale(.5)">${markSvg(pin)}</g>`);
  await fs.writeFile(file, svg);
  await fs.writeFile(path.join(pub, `game/music-made-with-shawarma-${theme}.svg`), svg);
}

const favicon = await dataUrl(path.join(pub, 'favicon.svg'), 'image/svg+xml');
// the large icons have more room around the mark (public/icon.svg); the favicon fills its tile, for 16-32 px
const large = await dataUrl(path.join(pub, 'icon.svg'), 'image/svg+xml');
const geist = await dataUrl(path.join(appDir, 'src/assets/fonts/Geist-Variable.woff2'), 'font/woff2');
/** The favicon tile colour: square icons fill their corners with it (iOS and maskable icons are cropped by the OS). */
const TILE = C.ink;

// never audible: headless, output muted (nothing here plays sound anyway)
const browser = await chromium.launch({ headless: true, args: ['--mute-audio', '--disable-audio-output'] });
try {
  const og = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  const html = (await fs.readFile(path.join(appDir, 'scripts/brand/og.html'), 'utf8'))
    .replace('__GEIST__', geist).replaceAll('__MARK__', markSvg(C.ink)).replaceAll('__MARK_CREAM__', markSvg(C.cream, [C.cream, C.cream, C.cream]));
  await og.setContent(html, { waitUntil: 'load' });
  await og.evaluate(() => document.fonts.ready);
  const missing = await og.evaluate(() => ['Geist'].filter((f) => !document.fonts.check(`16px "${f}"`)));
  if (missing.length) throw new Error(`fonts did not load: ${missing.join(', ')}`);
  await og.screenshot({ path: path.join(pub, 'og.png'), type: 'png' });

  /** size: output px; inset: icon size as a share of the canvas; tile: fill the square behind it. */
  const icon = async (file, size, { inset = 1, tile = false, src = large } = {}) => {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    const px = Math.round(size * inset);
    await page.setContent(`<!doctype html><style>html,body{margin:0;width:${size}px;height:${size}px;overflow:hidden;
      background:${tile ? TILE : 'transparent'};display:grid;place-items:center}img{width:${px}px;height:${px}px;display:block}</style>
      <img src="${src}" alt="">`, { waitUntil: 'load' });
    await page.screenshot({ path: path.join(pub, file), type: 'png', omitBackground: !tile });
    await page.close();
  };
  await icon('favicon-32.png', 32, { src: favicon });
  await icon('apple-touch-icon.png', 180, { tile: true });
  await icon('icon-192.png', 192);
  await icon('icon-512.png', 512);
  // maskable: the safe zone is the centre 80%, so the spit sits inside it on a full-bleed tile
  await icon('icon-maskable-512.png', 512, { inset: 0.8, tile: true });
  for (const theme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width: 228, height: 40 }, deviceScaleFactor: 2 });
    await page.setContent(`<!doctype html><style>html,body{margin:0;overflow:hidden}img{display:block}</style><img src="${await dataUrl(path.join(pub, `brand/music-made-with-shawarma-${theme}.svg`), 'image/svg+xml')}" alt="">`, { waitUntil: 'load' });
    await page.screenshot({ path: path.join(pub, `brand/music-made-with-shawarma-${theme}.png`), type: 'png', omitBackground: true });
    await page.close();
  }
  await icon('brand/shawarma-logo.png', 512, { src: await dataUrl(path.join(pub, 'brand/shawarma-logo.svg'), 'image/svg+xml') });
} finally {
  await browser.close();
}
console.log('wrote og.png, favicon-32.png, apple-touch-icon.png, icon-192.png, icon-512.png, icon-maskable-512.png, brand/shawarma-logo.png to app/public');
