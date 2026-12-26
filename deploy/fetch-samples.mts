// One-time ops step: copies the sound packs hosted Shawarma offers into one folder that Caddy serves at /packs/, so
// the hosted app never loads sounds from Strudel's CDN or GitHub Pages.
//
//   tsx deploy/fetch-samples.mts <folder> --url https://shawarma.example/packs [--only piano,vcsl] [--no-gm]
//   tsx deploy/fetch-samples.mts <folder> --verify     (checks the GM soundfonts on disk against the pin; no network)
//
// The folder is laid out like Strudel's CDN: `<map>.json` (its `_base` rewritten to `<url>/<folder>/`),
// `<folder>/<files>` and `gm/<font>.js` (the General MIDI soundfonts). The packs are the hosted set of
// studio/shared/src/soundPacks.ts (piano, VCSL, uzu-drumkit, mridangam; their licences are in
// THIRD-PARTY.md). All of it is about 2.6 GB. Re-running skips files already there, so an interrupted
// run picks up where it stopped. The server and the app then use it through SHAWARMA_PACKS_URL.
//
// The GM soundfonts are code (the soundfont loader evals them in every user's song runtime and the render worker),
// so they come from one pinned commit of their repository, and every file, new or already on disk, must match its
// git blob id in deploy/gm-soundfonts.json; a file that does not is fetched again or refused.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rewriteSampleMap, SAMPLE_CDN, sampleMapFiles, selfHostedPacksUrl, soundPacksFor } from '../studio/shared/src/soundPacks'; // MIT

const CONCURRENCY = 8;

export interface GmPin { repo: string; commit: string; folder: string; files: Record<string, string>; absent: string[] }
export const GM_PIN: GmPin = JSON.parse(await fs.readFile(new URL('./gm-soundfonts.json', import.meta.url), 'utf8'));

/** Git's id for a file's content: sha1 of `blob <size>\0` + the bytes (what the pinned commit's tree lists). */
export function gitBlobId(body: Buffer): string {
  return createHash('sha1').update(`blob ${body.length}\0`).update(body).digest('hex');
}

export function gmFontUrl(font: string, pin: GmPin = GM_PIN): string {
  return `https://raw.githubusercontent.com/${pin.repo}/${pin.commit}/${pin.folder}/${encodeURIComponent(font)}.js`;
}

/** Null when `body` is the pinned file for `font`, else why not. */
export function checkGmFile(font: string, body: Buffer, pin: GmPin = GM_PIN): string | null {
  const want = pin.files[font];
  if (!want) return `${font}: not in deploy/gm-soundfonts.json`;
  const got = gitBlobId(body);
  return got === want ? null : `${font}: content ${got.slice(0, 12)} is not the pinned ${want.slice(0, 12)}`;
}

/** The fonts to fetch; names the repository does not have are skipped, names not pinned at all are reported. */
export function gmFontsToFetch(fonts: string[], pin: GmPin = GM_PIN): { fetch: string[]; unpinned: string[] } {
  const absent = new Set(pin.absent);
  return { fetch: fonts.filter((f) => pin.files[f]), unpinned: fonts.filter((f) => !pin.files[f] && !absent.has(f)) };
}

/** Checks the GM soundfonts in `<dir>/gm` against the pin. */
export async function verifyGm(dir: string, pin: GmPin = GM_PIN, fonts?: string[]): Promise<{ ok: number; missing: string[]; bad: string[] }> {
  const out = { ok: 0, missing: [] as string[], bad: [] as string[] };
  for (const font of fonts ?? Object.keys(pin.files)) {
    const body = await fs.readFile(path.join(dir, 'gm', `${font}.js`)).catch(() => null);
    if (!body) out.missing.push(font);
    else if (checkGmFile(font, body, pin)) out.bad.push(font);
    else out.ok++;
  }
  return out;
}
const TIMEOUT_MS = 120_000;

function usage(msg?: string): never {
  if (msg) console.error(msg);
  console.error('usage: tsx deploy/fetch-samples.mts <folder> --url https://<domain>/packs [--only <pack,...>] [--no-gm]');
  process.exit(2);
}

/** A map file path as it lies on disk: the map's paths are URL-encoded (`Ball%20Whistle/…`). */
export function localPath(dir: string, ...parts: string[]): string | null {
  let rel: string;
  try { rel = parts.map((p) => decodeURIComponent(p)).join('/'); } catch { return null; }
  if (rel.includes('\0')) return null;
  const root = path.resolve(dir);
  const file = path.resolve(root, rel);
  return file.startsWith(root + path.sep) ? file : null; // a map cannot write outside the folder
}

/** `check` (optional) refuses content that is not the expected file; a file already on disk is checked too. */
async function download(url: string, file: string, check?: (body: Buffer) => string | null): Promise<number> {
  const have = await fs.stat(file).catch(() => null);
  if (have?.isFile() && have.size > 0) {
    if (!check) return 0;
    const problem = check(await fs.readFile(file));
    if (!problem) return 0;
    console.warn(`${problem}: fetching it again`);
  }
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = Buffer.from(await res.arrayBuffer());
      const expected = Number(res.headers.get('content-length'));
      if (expected && res.headers.get('content-encoding') === null && body.length !== expected) throw new Error(`short read (${body.length} of ${expected} bytes)`);
      const problem = check?.(body);
      if (problem) throw new Error(problem);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(`${file}.part`, body);
      await fs.rename(`${file}.part`, file);
      return body.length;
    } catch (e) {
      if (attempt >= 3) throw new Error(`${url}: ${(e as Error).message}`);
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
}

/** Runs `jobs` with at most CONCURRENCY at once; prints progress every 200. */
async function runAll(label: string, jobs: (() => Promise<number>)[]) {
  let next = 0, done = 0, bytes = 0;
  const failures: string[] = [];
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, async () => {
    while (next < jobs.length) {
      const job = jobs[next++];
      try { const n = await job(); bytes += n; } catch (e) { failures.push((e as Error).message); }
      if (++done % 200 === 0) console.log(`${label}: ${done}/${jobs.length}`);
    }
  }));
  console.log(`${label}: ${jobs.length} files, ${(bytes / 1024 ** 2).toFixed(1)} MB downloaded${failures.length ? `, ${failures.length} failed` : ''}`);
  return failures;
}

/** The GM instruments of the @strudel/soundfonts version the app ships, each with its soundfonts (`0000_JCLive_sf2_file`, …). */
async function gmInstruments(): Promise<Record<string, string[]>> {
  const appPkg = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../studio/app/package.json');
  const gmFile = createRequire(appPkg).resolve('@strudel/soundfonts/gm.mjs');
  return (await import(pathToFileURL(gmFile).href)).default as Record<string, string[]>;
}
const gmFonts = async () => [...new Set(Object.values(await gmInstruments()).flat())];
/** The soundfont each instrument plays when a track names no other (`.n(…)`). */
export const gmFirstFonts = async () => [...new Set(Object.values(await gmInstruments()).map((fonts) => fonts[0]))];

async function main() {
  const args = process.argv.slice(2);
  const dir = args[0];
  if (!dir || dir.startsWith('--')) usage();
  const flag = (name: string) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
  if (args.includes('--verify')) {
    const { fetch: fonts } = gmFontsToFetch(await gmFonts());
    const v = await verifyGm(dir, GM_PIN, fonts);
    console.log(`gm soundfonts: ${v.ok} match the pin (${GM_PIN.repo}@${GM_PIN.commit.slice(0, 12)}), ${v.missing.length} missing, ${v.bad.length} different`);
    if (v.bad.length) console.error(`different from the pin (run the fetch again to replace them):\n${v.bad.join('\n')}`);
    process.exit(v.bad.length || v.missing.length ? 1 : 0);
  }
  const url = selfHostedPacksUrl(flag('--url'));
  if (!url) usage('--url must be the http(s) URL the folder is served at, e.g. https://shawarma.example/packs');
  const only = flag('--only')?.split(',').map((s) => s.trim()).filter(Boolean);
  // our own kits ship with the app (/kits/): nothing to fetch
  const packs = soundPacksFor('hosted').filter((p) => !p.bundled && (!only || only.includes(p.id)));
  if (only?.some((id) => !packs.some((p) => p.id === id))) usage(`--only: hosted packs are ${soundPacksFor('hosted').map((p) => p.id).join(', ')}`);
  const withGm = !args.includes('--no-gm') && !only;

  await fs.mkdir(dir, { recursive: true });
  const failures: string[] = [];
  for (const pack of packs) {
    const res = await fetch(`${SAMPLE_CDN}/${pack.map}`, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`${pack.map}: HTTP ${res.status}`);
    const map = (await res.json()) as Record<string, unknown>;
    const jobs = sampleMapFiles(map).map((rel) => () => {
      const file = localPath(dir, pack.folder, rel);
      if (!file) throw new Error(`${pack.map}: refused path ${rel}`);
      return download(`${SAMPLE_CDN}/${pack.folder}/${rel}`, file);
    });
    failures.push(...await runAll(pack.id, jobs));
    // the map last, so it never points at files that are not there yet
    await fs.writeFile(path.join(dir, pack.map), JSON.stringify(rewriteSampleMap(map, `${url}/${pack.folder}/`), null, 1));
  }
  if (withGm) {
    const { fetch: fonts, unpinned } = gmFontsToFetch(await gmFonts());
    // a new @strudel/soundfonts version can name fonts the pin does not have: pin them first (deploy/gm-soundfonts.json)
    failures.push(...unpinned.map((f) => `${f}: not in deploy/gm-soundfonts.json`));
    const jobs = fonts.map((font) => () => download(gmFontUrl(font), path.join(dir, 'gm', `${font}.js`), (body) => checkGmFile(font, body)));
    failures.push(...await runAll('gm soundfonts', jobs));
  }
  if (failures.length) {
    console.error(`${failures.length} files failed (run again to retry them):\n${failures.slice(0, 20).join('\n')}`);
    process.exit(1);
  }
  console.log(`done: ${dir} (serve it at ${url}/)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
