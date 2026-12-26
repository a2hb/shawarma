// The sitemap's dates (studio/app/lastmods.json): for every public page, a fingerprint of its words and the day they last
// changed. The image build has no git history (.dockerignore), so the dates cannot come from git. A page whose words are not the ones on file gets today's date; the others keep theirs.
// `node studio/app/scripts/lastmods.mjs` brings the file up to date; run it before a release. The build only reads it.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const LASTMODS_FILE = path.join(appDir, 'lastmods.json');

/** A page's words: its title, description and markdown copy (seo/markdown.ts: no header, footer or list of other pages). */
export const fingerprint = (route, markdown) => createHash('sha256').update(`${route.title}\n${route.description}\n${markdown}`).digest('hex').slice(0, 16);

/** The dates after comparing with the ones on file. `pages`: path -> fingerprint now. */
export function nextLastmods(onFile, pages, today) {
  return Object.fromEntries(Object.entries(pages).map(([p, hash]) => [p, onFile[p]?.hash === hash ? onFile[p] : { hash, date: today }]));
}

export const readLastmods = async (file = LASTMODS_FILE) => JSON.parse(await fs.readFile(file, 'utf8').catch(() => '{}'));

/** Every page's fingerprint, from the modules the prerender loads. Always for the same address, so a test build's own does not count. */
export const fingerprints = (seo, ai) => Object.fromEntries(seo.ALL_PUBLIC_ROUTES.map((r) => [r.path, fingerprint(r, ai.pageMarkdown(r, 'https://shawarma.example'))]));

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { createServer } = await import('vite');
  const vite = await createServer({ root: appDir, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] }, cacheDir: path.join(appDir, 'node_modules/.vite-lastmods') });
  try {
    const before = await readLastmods();
    const next = nextLastmods(before, fingerprints(await vite.ssrLoadModule('/src/seo/render.tsx'), await vite.ssrLoadModule('/src/seo/markdown.ts')), new Date().toISOString().slice(0, 10));
    await fs.writeFile(LASTMODS_FILE, `${JSON.stringify(next, null, 1)}\n`);
    console.log(`lastmods.json: ${Object.keys(next).filter((p) => before[p]?.hash !== next[p].hash).length} of ${Object.keys(next).length} pages changed`);
  } finally { await vite.close(); }
}
