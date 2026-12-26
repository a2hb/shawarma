// The picture of what the assistant heard (listen.ts), drawn here and shown in the chat as an image:
// the song as a skyline (one column per section, as wide as it lasts, as tall as it is loud, layered by
// bass / low-mids / mids / highs), the streaming level as a dashed line, numbered markers on the sections
// with findings, then the findings with a suggested fix each. Self-contained SVG: the app's light colours,
// system fonts (an image cannot load the page's), every word from the song escaped.
import type { ListenResult } from './listen';
import { STREAMING_LUFS } from './listen';

// drawn at the chat column's width (about 370-420 px), so the type shows at its real size
const W = 400, X0 = 22, X1 = 364, SKY_TOP = 74, BASE = 186, SKY_H = BASE - SKY_TOP;
const DX = 10, DY = -7;   // the depth of a block, drawn up and to the right as in the site's figures
const PANEL = '#f2f2f0', PAPER = '#ffffff', SIDE = '#f7f7f5', INK = '#161616', LINEC = '#4a4a48', STRATA = '#cfcfcb', DIM = '#6b6b69', FAINT = '#9a9a97', HAIR = '#e4e4e1';
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";
const MAX_FINDINGS = 4;
const BANDS = ['bass', 'lowMid', 'mid', 'high'] as const;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const f1 = (x: number) => Math.round(x * 10) / 10;
/** Height of a column for a loudness: -40 LUFS and below is a sliver, -6 the full height. */
const heightOf = (lufs: number) => Math.max(0.05, Math.min(1, (lufs + 40) / 34)) * SKY_H;

/** Words into lines of at most `max` characters. */
export function wrap(text: string, max: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + w.length > max) { lines.push(line); line = w; } else line = line ? `${line} ${w}` : w;
  }
  if (line) lines.push(line);
  return lines;
}

const text = (x: number, y: number, s: string, o: { size?: number; weight?: number; fill?: string; anchor?: string } = {}) =>
  `<text x="${f1(x)}" y="${f1(y)}" font-size="${o.size ?? 12.5}"${o.weight ? ` font-weight="${o.weight}"` : ''} fill="${o.fill ?? INK}"${o.anchor ? ` text-anchor="${o.anchor}"` : ''}>${esc(s)}</text>`;

/** The card: an SVG string and its words for screen readers. */
export function listenCard(l: ListenResult): { svg: string; alt: string } {
  const shown = l.findings.slice(0, MAX_FINDINGS);
  const marked = new Map<number, number[]>();   // section index -> the numbers of its findings
  const fault = new Map<number, Set<string>>();  // section index -> the layers at fault there
  shown.forEach((f, n) => f.sections.forEach((i) => {
    marked.set(i, [...(marked.get(i) ?? []), n + 1]);
    if (f.band) fault.set(i, (fault.get(i) ?? new Set<string>()).add(f.band));
  }));
  // a whole-song layer problem (a one-section song) marks that layer everywhere
  const songFault = new Set<string>(shown.filter((f) => !f.sections.length && f.band).map((f) => f.band!));

  const p: string[] = [];
  p.push(text(X0, 38, 'What Shawarma heard', { size: 15, weight: 600 }));
  p.push(text(X1 + DX, 38, `${f1(l.whole.lufs)} LUFS · ${Math.round(l.toSec - l.fromSec)} s`, { size: 12.5, fill: DIM, anchor: 'end' }));

  // the floor the blocks stand on
  p.push(`<path d="M${X0 - 8} ${BASE + 6}L${X1 + 8} ${BASE + 6}L${X1 + 8 + DX * 1.6} ${BASE + 6 + DY * 1.6}" fill="none" stroke="${HAIR}"/>`);

  // the song: one block per section, as wide as it lasts and as tall as it is loud, its layers drawn as strata
  const gap = l.sections.length > 1 ? 13 : 0;
  const usable = X1 - X0 - gap * Math.max(l.sections.length - 1, 0);
  const span = Math.max(l.toSec - l.fromSec, 1e-6);
  const markers: string[] = [];
  let x = X0;
  l.sections.forEach((s, i) => {
    const w = Math.max(3, ((s.endSec - s.startSec) / span) * usable), h = heightOf(s.tone.lufs), y0 = BASE - h;
    // right side, then top, then the front with its strata
    p.push(`<path d="M${f1(x + w)} ${f1(y0)}l${DX} ${DY}V${f1(BASE + DY)}l${-DX} ${-DY}z" fill="${SIDE}" stroke="${LINEC}" stroke-width="0.9" stroke-linejoin="round"/>`);
    p.push(`<path d="M${f1(x)} ${f1(y0)}l${DX} ${DY}h${f1(w)}l${-DX} ${-DY}z" fill="${PAPER}" stroke="${LINEC}" stroke-width="0.9" stroke-linejoin="round"/>`);
    p.push(`<rect x="${f1(x)}" y="${f1(y0)}" width="${f1(w)}" height="${f1(h)}" fill="${PAPER}" stroke="${LINEC}" stroke-width="0.9"/>`);
    let y = BASE;
    for (const band of BANDS) {
      const bh = h * s.tone.bands[band];
      if (bh < 0.5) continue;
      y -= bh;
      if (fault.get(i)?.has(band) || songFault.has(band)) {
        p.push(`<rect x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(bh)}" fill="url(#hatch)" stroke="${INK}" stroke-width="1.6"/>`);
      } else if (y > y0 + 0.5) {
        p.push(`<line x1="${f1(x)}" x2="${f1(x + w)}" y1="${f1(y)}" y2="${f1(y)}" stroke="${STRATA}" stroke-width="0.8"/>`);
      }
    }
    const ns = marked.get(i) ?? [];
    ns.forEach((n, k) => {
      const cx = x + w / 2 + DX / 2 + (k - (ns.length - 1) / 2) * 22, cy = y0 + DY - 16;
      markers.push(`<circle cx="${f1(cx)}" cy="${f1(cy)}" r="9" fill="${INK}"/>`);
      markers.push(text(cx, cy + 3.8, String(n), { size: 10.5, weight: 600, fill: PAPER, anchor: 'middle' }));
    });
    const room = Math.floor((w + DX - 2) / 6.4);
    if (room >= 3 && !(l.sections.length === 1 && s.label === 'all')) p.push(text(x + w / 2, BASE + 24, s.label.length > room ? `${s.label.slice(0, room - 1)}…` : s.label, { size: 11.5, fill: DIM, anchor: 'middle' }));
    x += w + gap;
  });

  // the streaming level across the front of the blocks, then the markers over everything
  const streamY = BASE - heightOf(STREAMING_LUFS);
  p.push(`<line x1="${X0 - 8}" x2="${X1 + 8}" y1="${f1(streamY)}" y2="${f1(streamY)}" stroke="${FAINT}" stroke-dasharray="2 4" stroke-width="1"/>`);
  p.push(...markers);

  // key: what the marks mean (the hatch only when something is marked)
  const ky = BASE + 50;
  let kx = X0;
  if (fault.size || songFault.size) {
    p.push(`<rect x="${kx}" y="${ky - 9}" width="12" height="11" fill="url(#hatch)" stroke="${INK}" stroke-width="1.2"/>`);
    p.push(text(kx + 18, ky, 'the problem', { size: 11.5, fill: DIM }));
    kx += 98;
  }
  p.push(`<line x1="${kx}" x2="${kx + 18}" y1="${ky - 4}" y2="${ky - 4}" stroke="${FAINT}" stroke-dasharray="2 4"/>`);
  p.push(text(kx + 24, ky, 'streaming level', { size: 11.5, fill: DIM }));
  p.push(text(X0, ky + 19, 'Taller is louder. Layers: bass at the bottom, highs on top.', { size: 11.5, fill: DIM }));

  // findings, in a white bubble like the chat's own
  const bx = 12, bw = W - 24, top = ky + 36;
  const rows: string[] = [];
  let y = top + 30;
  if (!shown.length) { rows.push(text(bx + 18, y - 2, '✓  Balanced. Nothing stands out.', { size: 13.5 })); y += 30; }
  shown.forEach((f, i) => {
    if (i) { rows.push(`<line x1="${bx + 16}" x2="${bx + bw - 16}" y1="${f1(y - 22)}" y2="${f1(y - 22)}" stroke="${HAIR}"/>`); }
    rows.push(`<circle cx="${bx + 25}" cy="${f1(y - 4.5)}" r="9" fill="${INK}"/>`);
    rows.push(text(bx + 25, y - 0.7, String(i + 1), { size: 10.5, weight: 600, fill: PAPER, anchor: 'middle' }));
    for (const line of wrap(f.says, 44)) { rows.push(text(bx + 42, y, line, { size: 13.5 })); y += 19; }
    for (const line of wrap(`Try: ${f.fix}`, 48)) { rows.push(text(bx + 42, y, line, { size: 12.5, fill: DIM })); y += 18; }
    y += 26;
  });
  const more = l.findings.length - shown.length;
  if (more > 0) { rows.push(text(bx + 42, y - 8, `${more} more in the reply`, { size: 11.5, fill: FAINT })); y += 12; }
  const bottom = y - 12;
  p.push(`<rect x="${bx}" y="${top}" width="${bw}" height="${f1(bottom - top)}" rx="18" fill="${PAPER}"/>`, ...rows);
  const H = Math.round(bottom + 12);

  const defs = `<defs><pattern id="hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" fill="${PAPER}"/><line x1="0" y1="0" x2="0" y2="5" stroke="${INK}" stroke-width="1"/></pattern></defs>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${esc(FONT)}">${defs}<rect width="${W}" height="${H}" fill="${PANEL}"/>${p.join('')}</svg>`;
  const alt = [
    `What Shawarma heard: ${f1(l.whole.lufs)} LUFS over ${l.sections.length} section${l.sections.length === 1 ? '' : 's'}.`,
    ...(l.findings.length ? l.findings.map((f, i) => `${i + 1}. ${f.says} Try: ${f.fix}`) : ['Balanced. Nothing stands out.']),
  ].join(' ');
  return { svg, alt };
}
