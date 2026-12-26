// The public pages for AI readers: a markdown copy of every public page (/<path>.md, /index.md for the home page),
// /llms.txt (a map of the site, llmstxt.org) and /llms-full.txt (every copy in one file). All of them are made at
// build time (scripts/prerender.mjs) from PUBLIC_ROUTES, the same list as the sitemap, and each copy is made from
// the same render as the page's HTML (renderBody), so a copy never says something its page does not
// (seo/markdown.test.ts checks it). The page's chrome (the site header and footer, menus, breadcrumbs, buttons,
// forms, pictures) is left out. The three guides that name the music engine keep it in their own copies only:
// llms.txt and llms-full.txt never name it (seo.test.ts rules).
import { MCP_URL } from '../developer/setup';
import { tIn } from '../i18n';
import { MADE_PAGES } from '../landing/made/pages';
import { comingSoonBuild, renderBody } from './render';
import { markdownPath } from './head';
import { absoluteUrl, PUBLIC_ROUTES, type PublicRoute } from './routes';

export { markdownPath };

/** Where the copy is written, relative to app/dist (next to the prerendered HTML in dist/site). */
export const markdownFile = (route: PublicRoute) => `site${markdownPath(route.path)}`;

/** The guides allowed to name the music engine: their copies may, the llms files may not. */
export const NAMES_ENGINE = ['/learn/cheat-sheet', '/learn/drum-patterns', '/learn/tutorial'];

/* ---------------------------------------------------------------- a small HTML reader ------------------------- */
// The input is react-dom/server's output: every element closed, attributes quoted, text escaped. That is all
// this reader handles; it is not a general HTML parser.

interface El { tag: string; attrs: Record<string, string>; children: Node[] }
type Node = El | string;

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  return ENTITIES[e.toLowerCase()] ?? m;
});

export function parseHtml(html: string): El {
  const root: El = { tag: '#root', attrs: {}, children: [] };
  const stack: El[] = [root];
  const re = /<!--[\s\S]*?-->|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>|([^<]+)/g;
  for (const m of html.matchAll(re)) {
    const top = stack[stack.length - 1];
    if (m[5] !== undefined) { top.children.push(decode(m[5])); continue; }
    if (m[1]) {
      const tag = m[1].toLowerCase();
      const at = stack.map((e) => e.tag).lastIndexOf(tag);
      if (at > 0) stack.length = at;
      continue;
    }
    if (!m[2]) continue;   // a comment (React's <!-- --> between two texts)
    const tag = m[2].toLowerCase();
    const attrs: Record<string, string> = {};
    for (const a of (m[3] ?? '').matchAll(/([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) attrs[a[1].toLowerCase()] = decode(a[2] ?? a[3] ?? a[4] ?? '');
    const el: El = { tag, attrs, children: [] };
    top.children.push(el);
    if (!m[4] && !VOID.has(tag)) stack.push(el);
  }
  return root;
}

/** All the text in a tree, as a browser's textContent (hidden parts too). */
export const textContent = (n: Node): string => (typeof n === 'string' ? n : n.children.map(textContent).join(''));

/* ---------------------------------------------------------------- HTML to markdown ---------------------------- */

const SKIP_TAGS = new Set(['script', 'style', 'svg', 'canvas', 'form', 'button', 'textarea', 'input', 'select', 'noscript', 'template', 'audio', 'video', 'img', 'nav', 'head', 'title', 'meta', 'link']);
const BLOCK = new Set(['p', 'div', 'section', 'main', 'article', 'header', 'footer', 'aside', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table', 'thead', 'tbody', 'tfoot', 'tr',
  'pre', 'figure', 'figcaption', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'details', 'summary', 'blockquote', 'hr', 'fieldset', 'legend', '#root']);
const cls = (el: El) => ` ${el.attrs.class ?? ''} `;

/** Parts of a page a reader of the copy does not need: hidden things, pictures, and the site's chrome. */
function skipped(el: El): boolean {
  if (SKIP_TAGS.has(el.tag)) return true;
  if (el.attrs['aria-hidden'] === 'true' || 'hidden' in el.attrs || el.attrs['data-md'] === 'skip') return true;
  if (el.tag === 'header' && cls(el).includes(' ld-nav ')) return true;
  if (el.tag === 'footer' && cls(el).includes(' ld-foot ')) return true;
  return false;
}

const isBlock = (n: Node) => typeof n !== 'string' && BLOCK.has(n.tag);
const tidy = (s: string) => s.replace(/[ \t\r\n\f]+/g, ' ');
const isWord = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);
/** Where two pieces meet with no space: a word or the end of markdown (a link, bold, code) or of a sentence before, */
const endsWordish = (s: string) => isWord(s.at(-1)) || /[)*`.?!:]$/.test(s);
/** and a word or the start of markdown after. */
const startsWordish = (s: string) => isWord(s[0]) || /^[[*`]/.test(s);

interface Ctx { publicUrl: string }

/** An absolute address for a link on the page (its own anchors stay anchors). */
function href(raw: string, ctx: Ctx): string | null {
  if (!raw || raw.startsWith('#') || raw.startsWith('javascript:')) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return raw;
  return raw.startsWith('/') ? `${ctx.publicUrl}${raw}` : raw;
}

/** The text of inline content, with markdown for links, bold, italics and code. Spaces are not tidied yet. */
function inline(nodes: Node[], ctx: Ctx): string {
  let out = '';
  let afterElement = false;
  const add = (piece: string, element: boolean) => {
    // two elements (or an element and a word) drawn apart by CSS, with no space between them in the markup;
    // two texts side by side (React's <!-- --> between them) are one run of words already
    if (piece && (element || afterElement) && endsWordish(out) && startsWordish(piece)) piece = ` ${piece}`;
    out += piece;
    afterElement = element;
  };
  for (const n of nodes) {
    if (typeof n === 'string') { add(n, false); continue; }
    if (skipped(n)) continue;
    if (n.tag === 'br') { add(' ', true); continue; }
    if (n.tag === 'wbr') continue;
    const inner = inline(n.children, ctx);
    const text = tidy(inner).trim();
    let piece: string;
    switch (n.tag) {
      case 'a': {
        // a link to a place on the same page is a button to scroll there: left out
        if ((n.attrs.href ?? '').startsWith('#')) { piece = ''; break; }
        const to = href(n.attrs.href ?? '', ctx);
        piece = !text ? '' : to ? `[${text.replace(/[[\]]/g, '\\$&')}](${to})` : text;
        break;
      }
      case 'strong': case 'b': piece = text ? `**${text}**` : ''; break;
      case 'em': case 'i': piece = text ? `*${text}*` : ''; break;
      case 'code': case 'kbd': case 'samp': {
        const raw = tidy(textContent(n)).trim();
        const fence = raw.includes('`') ? '``' : '`';
        const gap = fence.length > 1 ? ' ' : '';
        piece = raw ? `${fence}${gap}${raw}${gap}${fence}` : '';
        break;
      }
      default: piece = inner;
    }
    add(piece, true);
  }
  return out;
}

const line = (nodes: Node[], ctx: Ctx) => tidy(inline(nodes, ctx)).trim();

function table(el: El, ctx: Ctx): string {
  const rows: { cells: string[]; head: boolean }[] = [];
  const walk = (e: El, inHead: boolean) => {
    for (const c of e.children) {
      if (typeof c === 'string' || skipped(c)) continue;
      if (c.tag === 'tr') {
        const cells = c.children.filter((x): x is El => typeof x !== 'string' && (x.tag === 'td' || x.tag === 'th'))
          .map((x) => (skipped(x) ? '' : line(x.children, ctx).replace(/\|/g, '\\|')));
        rows.push({ cells, head: inHead || (rows.length === 0 && c.children.every((x) => typeof x === 'string' || x.tag === 'th')) });
      } else walk(c, inHead || c.tag === 'thead');
    }
  };
  walk(el, false);
  if (!rows.length) return '';
  // a column with nothing in it below its heading (the cheat sheet's Listen buttons) is left out
  const width0 = Math.max(...rows.map((r) => r.cells.length));
  const keep = Array.from({ length: width0 }, (_, i) => rows.some((r, n) => (n > 0 || !r.head) && (r.cells[i] ?? '') !== ''));
  for (const r of rows) r.cells = r.cells.filter((_, i) => keep[i]);
  const width = Math.max(1, ...rows.map((r) => r.cells.length));
  const pad = (cells: string[]) => `| ${[...cells, ...Array(width - cells.length).fill('')].join(' | ')} |`;
  const head = rows[0].head ? rows.shift()! : { cells: Array(width).fill(''), head: true };
  return [pad(head.cells), `| ${Array(width).fill('---').join(' | ')} |`, ...rows.map((r) => pad(r.cells))].join('\n');
}

function list(el: El, ctx: Ctx, depth: number): string {
  const ordered = el.tag === 'ol';
  let n = 0;
  const items: string[] = [];
  for (const li of el.children) {
    if (typeof li === 'string' || skipped(li) || li.tag !== 'li') continue;
    n += 1;
    const marker = ordered ? `${n}.` : '-';
    const nested: string[] = [];
    const parts: string[] = [];
    let run: Node[] = [];
    const flush = () => { const t = line(run, ctx); if (t) parts.push(t); run = []; };
    const take = (nodes: Node[]) => {
      for (const c of nodes) {
        if (typeof c !== 'string' && skipped(c)) continue;
        if (typeof c !== 'string' && (c.tag === 'ul' || c.tag === 'ol')) { flush(); nested.push(list(c, ctx, depth + 1)); }
        else if (isBlock(c)) { flush(); take((c as El).children); flush(); }
        else run.push(c);
      }
    };
    take(li.children);
    flush();
    // a part that ends a sentence is followed by a space only ("Describe. Type what…", not "Describe.: Type what…")
    const text = parts.reduce((t, p) => (!t ? p : /[.!?]$/.test(t) ? `${t} ${p}` : `${t}: ${p}`), '').replace(/: ([.,;:!?])/g, '$1');
    if (!text && !nested.length) { n -= 1; continue; }
    const indent = '  '.repeat(depth);
    items.push([`${indent}${marker} ${text}`.trimEnd(), ...nested.filter(Boolean)].join('\n'));
  }
  return items.join('\n');
}

/** The markdown blocks of a container: runs of inline content become paragraphs. */
function blocks(nodes: Node[], ctx: Ctx, depth = 0): string[] {
  const out: string[] = [];
  let run: Node[] = [];
  const flush = () => { const t = line(run, ctx); if (t) out.push(t); run = []; };
  for (const n of nodes) {
    if (typeof n !== 'string' && skipped(n)) continue;
    if (!isBlock(n)) { run.push(n); continue; }
    flush();
    const el = n as El;
    // a picture drawn in markup (the sample session's drum pattern): its words
    if (el.attrs.role === 'img') { if (el.attrs['aria-label']) out.push(tidy(el.attrs['aria-label']).trim()); continue; }
    switch (el.tag) {
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': {
        const t = line(el.children, ctx);
        if (t) out.push(`${'#'.repeat(Number(el.tag[1]))} ${t}`);
        break;
      }
      case 'ul': case 'ol': { const t = list(el, ctx, depth); if (t) out.push(t); break; }
      case 'table': { const t = table(el, ctx); if (t) out.push(t); break; }
      case 'pre': {
        const code = textContent(el).replace(/\s+$/, '');
        if (code.trim()) out.push(`\`\`\`${el.attrs['data-lang'] ?? ''}\n${code}\n\`\`\``);
        break;
      }
      case 'dl': {
        for (const c of el.children) {
          if (typeof c === 'string' || skipped(c)) continue;
          // a <div> around each pair, or the pairs on their own
          const pairs = c.tag === 'div' ? c.children : [c];
          for (const p of pairs) {
            if (typeof p === 'string' || skipped(p)) continue;
            const t = p.tag === 'dt' ? line(p.children, ctx) : blocks(p.children, ctx, depth).join('\n\n');
            if (t) out.push(p.tag === 'dt' ? `**${t}**` : t);
          }
        }
        break;
      }
      case 'details': {
        for (const c of el.children) {
          if (typeof c === 'string' || skipped(c)) continue;
          if (c.tag === 'summary') { const t = line(c.children, ctx); if (t) out.push(`**${t}**`); }
          else out.push(...blocks([c], ctx, depth));
        }
        break;
      }
      case 'blockquote': { const t = blocks(el.children, ctx, depth).join('\n\n'); if (t) out.push(t.split('\n').map((l) => `> ${l}`.trimEnd()).join('\n')); break; }
      case 'hr': out.push('---'); break;
      case 'figure': {
        // a drawing with a caption that says it in words (the home page's map): the caption only
        const kids = el.children.filter((c): c is El => typeof c !== 'string');
        const caption = kids.find((c) => c.tag === 'figcaption');
        const hasContent = (e: El): boolean => e.tag === 'pre' || e.tag === 'table' || e.tag === 'ul' || e.tag === 'ol' || e.children.some((c) => typeof c !== 'string' && hasContent(c));
        if (caption && !kids.some((c) => c !== caption && hasContent(c))) { const t = line(caption.children, ctx); if (t) out.push(t); }
        else out.push(...blocks(el.children, ctx, depth));
        break;
      }
      case 'p': case 'dt': case 'dd': case 'figcaption': case 'summary': case 'legend': { const t = line(el.children, ctx); if (t) out.push(t); break; }
      default: out.push(...blocks(el.children, ctx, depth));
    }
  }
  flush();
  return out;
}

/** Markdown for a fragment of prerendered HTML (a page's body). Links are made absolute under publicUrl. */
export function htmlToMarkdown(html: string, publicUrl: string): string {
  return `${blocks(parseHtml(html).children, { publicUrl }).join('\n\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

/* ---------------------------------------------------------------- the files ----------------------------------- */

/** A page's markdown copy: its h1, its description, its content, and where the page is. */
export function pageMarkdown(route: PublicRoute, publicUrl: string): string {
  const body = htmlToMarkdown(renderBody(route.page, comingSoonBuild(), route.basePath, route.lang), publicUrl).trimEnd();
  const lines = body.split('\n');
  const h1 = lines.findIndex((l) => l.startsWith('# '));
  const intro = `> ${route.description}`;
  const text = h1 >= 0
    ? [...lines.slice(h1, h1 + 1), '', intro, '', ...lines.slice(h1 + 1)].join('\n')
    : [`# ${route.title}`, '', intro, '', body].join('\n');
  return `${text.replace(/\n{3,}/g, '\n\n').trim()}\n\n---\n\n${tIn(route.lang, 'learn.md.page', { url: absoluteUrl(publicUrl, route.path) })}\n`;
}

/** The short name of a page in llms.txt (never the engine's name: the three guides' titles have it). */
const LLMS_NAMES: Record<string, string> = {
  '/': 'Home', '/pricing': 'Pricing', '/privacy': 'Privacy', '/terms': 'Terms', '/contact': 'Contact', '/learn': 'Learn: all the guides',
  '/learn/tutorial': 'Tutorial: your first loop, notes and sounds', '/learn/drum-patterns': 'Drum patterns: kicks, snares and hi-hats',
  '/learn/cheat-sheet': 'Cheat sheet: the notation and functions on one page', '/developers': 'Developers: the MCP server and the web API',
  '/docs/api': 'API reference: every tool, its arguments and the web API routes',
};
/** One line about the page, when its description would name the engine. */
const LLMS_NOTES: Record<string, string> = {
  '/learn/tutorial': 'Learn the music code behind every track from zero: a drum loop, notes and chords, sounds, tempo and effects.',
  '/learn/drum-patterns': 'Drum patterns as code: four on the floor, backbeats, hi-hat grooves, breakbeats and fills.',
  '/learn/cheat-sheet': 'The music code on one page: the notation, functions for notes, timing and effects, and the sound names.',
};
/** The one line under a page's name in the lists of the site (the "Made for" pages). */
const BLURBS: Record<string, string> = Object.fromEntries(MADE_PAGES.map((p) => [p.path, p.blurb]));
const name = (r: PublicRoute) => LLMS_NAMES[r.path] ?? r.crumb ?? r.title;
const note = (r: PublicRoute) => LLMS_NOTES[r.path] ?? BLURBS[r.path] ?? r.description;

/** The summary at the top of llms.txt (Track 1 of the GEO plan). */
export const LLMS_SUMMARY =
  'Shawarma makes instrumental music from a sentence, then changes only the part you ask for ("busier drums", "less epic") while it plays. Every track is code, so each change is an edit and the rest stays. An AI writes the notes. Free to start.';

/** /llms.txt (llmstxt.org): what Shawarma is, the MCP server, and a line per public page pointing to its copy. */
export function llmsTxt(publicUrl: string, routes: readonly PublicRoute[] = PUBLIC_ROUTES): string {
  const link = (r: PublicRoute) => `- [${name(r)}](${publicUrl}${markdownPath(r.path)}): ${note(r)}`;
  const use = routes.filter((r) => r.page === 'make-list' || r.page === 'made');
  const agents = routes.filter((r) => r.page === 'developers' || r.page === 'api-docs');
  const guides = routes.filter((r) => r.page.startsWith('learn'));
  const rest = routes.filter((r) => !use.includes(r) && !agents.includes(r) && !guides.includes(r));
  return [
    '# Shawarma',
    '',
    `> ${LLMS_SUMMARY}`,
    '',
    `AI agents (Claude, ChatGPT, Codex, Cursor) can use it through an MCP server at ${MCP_URL}: make_song, change_song (only the part you ask for), export_audio (MP3 or WAV), share_song, write_song and more. Setup: ${absoluteUrl(publicUrl, '/developers')}. Every tool: ${absoluteUrl(publicUrl, '/docs/api')}. The guide to its music code, the sounds and the code check answer without an account; saving, sharing and composing need a sign-in.`,
    '',
    'Each link below is a markdown copy of a page on the site.',
    '',
    '## Use it for',
    ...use.map(link),
    `- [Daily track](${publicUrl}/daily.md): one track a day, made by Shawarma's machine from a short request, through automatic sound checks before it is posted, with the request that made it. Feeds with the audio: ${publicUrl}/daily/feed.xml (RSS) and ${publicUrl}/daily/feed.json.`,
    `- [Library](${publicUrl}/library.md): pages of instrumental tracks for one use and one sound (English and Arabic) and the monthly loop pack, made by Shawarma's machine and put through automatic sound checks before they go up.`,
    '',
    '## For agents',
    ...agents.map(link),
    `- [Skill file](${publicUrl}/skill.md): for Claude Code, Codex and Cursor: how an agent writes a track itself, on the free plan, with the whole music-code guide.`,
    `- [OpenAPI](${publicUrl}/openapi.json): the web API, for programs.`,
    '',
    '## Guides',
    ...guides.map(link),
    '',
    '## Optional',
    ...rest.map(link),
    `- [Every page in one file](${publicUrl}/llms-full.txt): all of the copies above, one after another.`,
    '',
  ].join('\n');
}

/** /llms-full.txt: every public page's copy in one file, in the sitemap's order. The three guides that name the
 *  engine are linked, not included (only their own pages may name it). */
export function llmsFullTxt(publicUrl: string, routes: readonly PublicRoute[] = PUBLIC_ROUTES): string {
  const parts = routes.map((r) => (NAMES_ENGINE.includes(r.path)
    ? `# ${name(r)}\n\n> ${note(r)}\n\nThis guide is not in this file. Read it here: ${publicUrl}${markdownPath(r.path)}\n`
    : pageMarkdown(r, publicUrl)));
  return [`# Shawarma: every page\n\n> ${LLMS_SUMMARY}\n\nThe short map of the site: ${publicUrl}/llms.txt\n`, ...parts].join('\n\n')
    .replace(/\n{3,}/g, '\n\n');
}
