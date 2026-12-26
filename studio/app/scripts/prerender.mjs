// After `vite build`: prerender the public pages into dist/site/** (with a markdown copy of each), and write
// dist/robots.txt, dist/sitemap.xml, dist/llms.txt and dist/llms-full.txt. Every absolute URL comes from PUBLIC_URL
// (default http://localhost:8787), so set it to the production address and rebuild before deploying.
//
//   PUBLIC_URL=https://shawarma.example pnpm build
//   node scripts/prerender.mjs [--outDir dist]
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { fingerprints, nextLastmods, readLastmods } from './lastmods.mjs';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outArg = process.argv.indexOf('--outDir');
const dist = path.resolve(appDir, outArg > 0 ? process.argv[outArg + 1] : 'dist');

const vite = await createServer({
  root: appDir,
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true, include: [] },
  // its own optimizer cache: sharing node_modules/.vite with a running dev server (the e2e suite builds
  // while Vite serves) would rewrite that server's deps and leave it answering 504 Outdated Optimize Dep
  cacheDir: path.join(appDir, 'node_modules/.vite-prerender'),
});
try {
  const seo = await vite.ssrLoadModule('/src/seo/render.tsx');
  const ai = await vite.ssrLoadModule('/src/seo/markdown.ts');
  const publicUrl = seo.normalizePublicUrl(process.env.PUBLIC_URL);
  const templateFile = path.join(dist, 'site/index.html');
  const template = await fs.readFile(templateFile, 'utf8').catch(() => {
    throw new Error(`${templateFile} is missing: run \`vite build\` first (the site entry is studio/app/site/index.html)`);
  });
  const fonts = await fs.readdir(path.join(dist, 'assets'));
  // the pages' type face (tokens.css @font-face), preloaded so the first paint is already in it
  const geist = fonts.find((f) => /^Geist-Variable-[\w-]+\.woff2$/.test(f));
  if (!geist) throw new Error('the Geist woff2 is not in dist/assets; the font preload needs it');
  const fontHref = `/assets/${geist}`;
  // Arabic pages also preload IBM Plex Sans Arabic: 400 and 600 everywhere, 500 for the home page's first words
  const plex = (weight) => {
    const f = fonts.find((n) => new RegExp(`^IBMPlexSansArabic-${weight}-[\\w-]+\\.woff2$`).test(n));
    if (!f) throw new Error(`the IBM Plex Sans Arabic ${weight} woff2 is not in dist/assets; the Arabic font preload needs it`);
    return `/assets/${f}`;
  };
  const arFonts = { text: [plex(400), plex(600)], hero: [plex(500)] };

  // the game table's own styles: in its page's first paint, and in no other page
  const tableCss = [];
  for (const f of fonts.filter((n) => n.endsWith('.css') && !/^(main|app|site|embed)-/.test(n))) if ((await fs.readFile(path.join(dist, 'assets', f), 'utf8')).includes('.tbp-body')) tableCss.push(f);
  if (tableCss.length !== 1) throw new Error(`the game table's style file: expected one in dist/assets, found ${tableCss.length}`);
  const styles = { table: `/assets/${tableCss[0]}` };

  // the day each page's words last changed (lastmods.mjs)
  const dates = nextLastmods(await readLastmods(), fingerprints(seo, ai), new Date().toISOString().slice(0, 10));
  const lastmods = Object.fromEntries(Object.entries(dates).map(([p, e]) => [p, e.date]));
  for (const route of seo.ALL_PUBLIC_ROUTES) {
    const file = path.join(dist, route.file);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, seo.renderPage(template, route, publicUrl, { fontHref, arFonts, styles }));
    // its markdown copy for AI readers, next to it (/<path>.md, /index.md for the home page; seo/markdown.ts)
    await fs.writeFile(path.join(dist, ai.markdownFile(route)), ai.pageMarkdown(route, publicUrl));
  }
  // the map of the copies (llmstxt.org) and all of them in one file, from the same route list as the sitemap
  await fs.writeFile(path.join(dist, 'llms.txt'), ai.llmsTxt(publicUrl));
  await fs.writeFile(path.join(dist, 'llms-full.txt'), ai.llmsFullTxt(publicUrl));
  // the Learn pages' examples a visitor may change by asking: the server changes only these (server demo/exampleChange.ts)
  const { tryExamples } = await vite.ssrLoadModule('/src/landing/learn/tryExamples.ts');
  await fs.writeFile(path.join(dist, 'try-examples.json'), JSON.stringify(tryExamples()));
  // drafts: written so they can be looked at, but in no sitemap or robots.txt (seo/routes.ts)
  for (const route of seo.ALL_DRAFT_ROUTES) {
    const file = path.join(dist, route.file);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, seo.renderPage(template, route, publicUrl, { fontHref, arFonts, styles }));
  }
  // the page for unknown addresses (served with a 404 status, not listed anywhere)
  const notFound = {};
  for (const lang of ['en', 'ar']) {
    const route = seo.notFoundRoute(lang);
    await fs.mkdir(path.dirname(path.join(dist, route.file)), { recursive: true });
    await fs.writeFile(path.join(dist, route.file), seo.renderPage(template, route, publicUrl, { fontHref, arFonts, styles }));
    notFound[lang] = `/${route.file}`;
  }
  // the list of pages for `vite preview` (vite.config.ts previewPublicSite), both languages
  const files = (routes) => Object.fromEntries(routes.map((r) => [r.path, `/${r.file}`]));
  await fs.writeFile(path.join(dist, 'site/pages.json'), JSON.stringify({ pages: files(seo.ALL_PUBLIC_ROUTES), drafts: files(seo.ALL_DRAFT_ROUTES), notFound }, null, 1));
  await fs.writeFile(path.join(dist, 'robots.txt'), seo.robotsTxt(publicUrl));
  await fs.writeFile(path.join(dist, 'sitemap.xml'), seo.sitemapXml(publicUrl, lastmods));
  console.log(`prerendered ${seo.ALL_PUBLIC_ROUTES.length} public pages in English and Arabic (and their markdown copies), ${seo.ALL_DRAFT_ROUTES.length} draft(s), the 404 pages, robots.txt, sitemap.xml, llms.txt and llms-full.txt for ${publicUrl}`);
} finally {
  await vite.close();
}
