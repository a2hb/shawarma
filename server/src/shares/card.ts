// The link-preview picture of a shared song (og:image, 1200 x 630): the song's name, its maker and a
// hairline piano roll in the site's light style. Drawn as SVG and turned into a PNG with ffmpeg's librsvg
// decoder (link previews don't show SVG). The roll is decoration made from the song's own code (the same
// song always draws the same picture). PNGs are cached per song version (old ones pruned: pruneShareCards); when ffmpeg can't draw SVG
// (a Mac's ffmpeg without librsvg) the page falls back to the site's own picture.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { wrap } from '../ai/listenCard';
import { spawnFfmpeg } from '../render/ffmpeg';

const W = 1200, H = 630;
const PANEL = '#f2f2f0', PAPER = '#ffffff', INK = '#161616', DIM = '#6b6b69', HAIR = '#d9d9d5', ROLL = '#161616';
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, 'DejaVu Sans', sans-serif";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Notes for the roll: [step 0-31, row 0-7, length 1-4], from the code's hash. */
function rollFrom(code: string): [number, number, number][] {
  const h = createHash('sha256').update(code).digest();
  const notes: [number, number, number][] = [];
  for (let i = 0; i < 24; i++) {
    const b = h[i % h.length] ^ h[(i * 7 + 3) % h.length];
    notes.push([(i * 4 + (b & 3)) % 32, (b >> 2) & 7, 1 + ((b >> 5) & 3)]);
  }
  return notes;
}

export function shareCardSvg(s: { name: string; maker: string | null; code: string }): string {
  const p: string[] = [];
  p.push(`<rect width="${W}" height="${H}" fill="${PANEL}"/>`);
  p.push(`<text x="72" y="96" font-size="30" font-weight="600" fill="${INK}">shawarma.example</text>`);
  const lines = wrap(s.name, 22).slice(0, 2);
  lines.forEach((l, i) => p.push(`<text x="72" y="${208 + i * 84}" font-size="76" font-weight="700" fill="${INK}">${esc(l)}</text>`));
  const byY = 208 + lines.length * 84 - 18;
  if (s.maker) p.push(`<text x="72" y="${byY}" font-size="34" fill="${DIM}">by ${esc(s.maker)}</text>`);
  // the roll, on a white sheet with hairlines
  const rx = 72, ry = 430, rw = 1056, rh = 128, step = rw / 32, row = rh / 8;
  p.push(`<rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" fill="${PAPER}" stroke="${HAIR}" stroke-width="2"/>`);
  for (let i = 1; i < 8; i++) p.push(`<line x1="${rx + i * 4 * step}" y1="${ry}" x2="${rx + i * 4 * step}" y2="${ry + rh}" stroke="${HAIR}" stroke-width="2"/>`);
  for (const [x, y, len] of rollFrom(s.code)) {
    p.push(`<rect x="${(rx + x * step + 3).toFixed(1)}" y="${(ry + y * row + 3).toFixed(1)}" width="${(Math.min(len, 32 - x) * step - 6).toFixed(1)}" height="${(row - 6).toFixed(1)}" rx="3" fill="${ROLL}"/>`);
  }
  p.push(`<circle cx="1092" cy="108" r="44" fill="${INK}"/><path d="M1078 86 L1112 108 L1078 130 Z" fill="${PANEL}"/>`);
  p.push(`<text x="72" y="604" font-size="26" fill="${DIM}">Made with Shawarma. Play it, then change it in your browser</text>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${esc(FONT)}">${p.join('')}</svg>`;
}

const pending = new Map<string, Promise<Buffer | null>>();

/** Cached cards are kept this long (a card asked for again later is drawn again)... */
export const CARD_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** ...and at most this many (the oldest go first). */
export const CARD_MAX_FILES = 2000;
const PRUNE_EVERY_MS = 10 * 60 * 1000;
let lastPrune = 0;

/**
 * Removes cached cards older than `maxAgeMs` and, past `maxFiles`, the oldest ones (by file time). Every update of a
 * shared song makes a new card, so without this the folder only grows. Returns the names removed.
 */
export async function pruneShareCards(dir: string, o: { maxAgeMs?: number; maxFiles?: number; now?: number } = {}): Promise<string[]> {
  const maxAge = o.maxAgeMs ?? CARD_MAX_AGE_MS, maxFiles = o.maxFiles ?? CARD_MAX_FILES, now = o.now ?? Date.now();
  const files: { name: string; at: number }[] = [];
  for (const name of await fs.readdir(dir).catch(() => [] as string[])) {
    if (!name.endsWith('.png') || name.includes('.tmp.')) continue;   // a card being drawn now is not touched
    const st = await fs.stat(path.join(dir, name)).catch(() => null);
    if (st?.isFile()) files.push({ name, at: st.mtimeMs });
  }
  files.sort((a, b) => b.at - a.at);
  const gone = files.filter((f, i) => now - f.at > maxAge || i >= maxFiles).map((f) => f.name);
  for (const n of gone) await fs.rm(path.join(dir, n), { force: true });
  return gone;
}

/** The PNG for a song version (cached under `cacheDir`), or null when this ffmpeg can't draw SVG. */
export function shareCardPng(cacheDir: string, key: string, s: { name: string; maker: string | null; code: string }): Promise<Buffer | null> {
  const name = createHash('sha256').update(`2\n${key}\n${s.name}\n${s.maker ?? ''}\n${s.code}`).digest('hex').slice(0, 32);
  const out = path.join(cacheDir, 'share-cards', `${name}.png`);
  const hit = pending.get(out);
  if (hit) return hit;
  const job = (async () => {
    try { return await fs.readFile(out); } catch { /* not drawn yet */ }
    await fs.mkdir(path.dirname(out), { recursive: true });
    const svgFile = `${out}.${process.pid}.svg`, tmp = `${out}.${process.pid}.tmp.png`;
    await fs.writeFile(svgFile, shareCardSvg(s));
    try {
      await new Promise<void>((resolve, reject) => {
        const ff = spawnFfmpeg(['-hide_banner', '-loglevel', 'error', '-y', '-i', svgFile, '-frames:v', '1', tmp], { stdio: ['ignore', 'ignore', 'pipe'] });
        let err = '';
        ff.stderr?.on('data', (d) => { err += String(d); });
        const timer = setTimeout(() => ff.kill('SIGKILL'), 15_000);
        ff.on('error', (e) => { clearTimeout(timer); reject(e); });
        ff.on('close', (c) => { clearTimeout(timer); if (c === 0) resolve(); else reject(new Error(err.trim().slice(-300))); });
      });
      await fs.rename(tmp, out);
      const png = await fs.readFile(out);
      if (Date.now() - lastPrune >= PRUNE_EVERY_MS) {
        lastPrune = Date.now();
        await pruneShareCards(path.dirname(out)).catch(() => {});
      }
      return png;
    } catch {
      return null;
    } finally {
      await fs.rm(svgFile, { force: true });
      await fs.rm(tmp, { force: true });
    }
  })().finally(() => pending.delete(out));
  pending.set(out, job);
  return job;
}
