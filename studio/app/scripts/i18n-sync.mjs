// Bring src/i18n/ar/*.ts in step with src/i18n/en/*.ts: new English keys are added as u('English') (untranslated),
// removed keys are dropped, translations are kept. Run after adding words:  node scripts/i18n-sync.mjs
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(appDir, 'src/i18n');
const vite = await createServer({ root: appDir, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom',
  optimizeDeps: { noDiscovery: true, include: [] }, cacheDir: path.join(appDir, 'node_modules/.vite-i18n') });
try {
  const { arSource } = await vite.ssrLoadModule('/src/i18n/sync.ts');
  const names = (await fs.readdir(path.join(dir, 'en'))).filter((f) => f.endsWith('.ts')).map((f) => f.slice(0, -3)).sort();
  for (const ns of names) {
    const en = (await vite.ssrLoadModule(`/src/i18n/en/${ns}.ts`))[ns];
    const arFile = path.join(dir, 'ar', `${ns}.ts`);
    const exists = await fs.stat(arFile).then(() => true, () => false);
    const ar = exists ? (await vite.ssrLoadModule(`/src/i18n/ar/${ns}.ts`))[ns] : undefined;
    await fs.writeFile(arFile, arSource(ns, en, ar));
  }
  const imports = names.map((ns) => `import { ${ns} } from './ar/${ns}';`).join('\n');
  await fs.writeFile(path.join(dir, 'ar.ts'), [
    '// The Arabic catalogue (Saudi Arabic): the same keys as en.ts, one file per part (ar/*.ts). Generated list of',
    '// parts; the words are edited in ar/*.ts. scripts/i18n-sync.mjs keeps the keys in step with English.',
    "import type { Messages } from './index';",
    imports,
    '',
    `export const ar: Messages = { ${names.map((n) => `...${n}`).join(', ')} };`,
    '',
  ].join('\n'));
  console.log(`synced ${names.length} Arabic catalogue files`);
} finally { await vite.close(); }
