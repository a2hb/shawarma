// The files for AI readers (seo/markdown.ts): a markdown copy of every public page, llms.txt and llms-full.txt. They
// come from the same route list as the sitemap and the same render as the HTML, they say nothing the page does not,
// and they keep the site's wording rules (seo.test.ts) too.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { TOOLS, MCP_URL } from '../developer/setup';
import { API_TOOLS } from '../developer/apiReference';
import { robotsTxt, sitemapXml } from './crawl';
import { htmlToMarkdown, llmsFullTxt, llmsTxt, markdownFile, markdownPath, NAMES_ENGINE, pageMarkdown, parseHtml, textContent } from './markdown';
import { renderBody, renderPage } from './render';
import { DRAFT_ROUTES, ALL_PUBLIC_ROUTES, PUBLIC_ROUTES, type PublicRoute } from './routes';

const template = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../site/index.html'), 'utf8');
const BASE = 'https://shawarma.example';
const url = (p: string) => (p === '/' ? `${BASE}/` : `${BASE}${p}`);
const squash = (s: string) => s.replace(/\s+/g, '');

/** What a reader of the page gets: its text without hidden parts, plus the names of its pictures (role="img"). */
function pageText(n: ReturnType<typeof parseHtml> | string): string {
  if (typeof n === 'string') return n;
  if (n.attrs['aria-hidden'] === 'true' || 'hidden' in n.attrs || n.tag === 'svg' || n.tag === 'textarea') return ' ';
  if (n.attrs.role === 'img') return ` ${n.attrs['aria-label'] ?? ''} `;
  return n.children.map(pageText).join('');
}

/** The words of a copy, without its markdown: the pieces that must each be somewhere on the page. */
function pieces(md: string): string[] {
  const out: string[] = [];
  let code = false;
  for (const raw of md.split('\n')) {
    if (raw.startsWith('```')) { code = !code; continue; }
    if (code) { if (raw.trim()) out.push(raw); continue; }
    if (/^\|( --- \|)+$/.test(raw) || raw === '---') continue;
    const line = raw.replace(/^#+ /, '').replace(/^> /, '').replace(/^\s*(?:-|\d+\.) /, '');
    const cells = line.startsWith('| ') ? line.slice(2, -2).split(/ (?<!\\)\| /) : [line];
    for (const cell of cells) {
      const text = cell
        .replace(/\[((?:[^\]\\]|\\.)*)\]\([^)]*\)/g, '\n$1\n')   // a link: its words (the address is the page's href)
        .replace(/\*\*|`+/g, '\n').replace(/(^|\s)\*|\*(\s|$)/g, '$1\n$2')
        .replace(/\\([[\]|])/g, '$1');
      // the reader joins a list item's parts with ": " and puts spaces where CSS drew a gap
      for (const p of text.split(/\n|: /)) if (p.trim()) out.push(p.trim());
    }
  }
  return out;
}

describe.each(PUBLIC_ROUTES)('the markdown copy of $path', (route) => {
  const md = pageMarkdown(route, BASE);
  const body = renderBody(route.page, false, route.path);

  test('its address and file, linked from the page\'s head as an alternate', () => {
    expect(markdownPath(route.path)).toBe(route.path === '/' ? '/index.md' : `${route.path}.md`);
    expect(markdownFile(route)).toBe(`site${markdownPath(route.path)}`);
    const head = renderPage(template, route, BASE).split('</head>')[0];
    expect(head).toContain(`<link rel="alternate" type="text/markdown" href="${BASE}${markdownPath(route.path)}" />`);
  });

  test('the h1 first, then the description, the content, and the page\'s address last', () => {
    const h1 = htmlToMarkdown(body.match(/<h1[^>]*>[\s\S]*?<\/h1>/)![0], BASE).trim();
    expect(textContent(parseHtml(h1)).length).toBeGreaterThan(3);
    const lines = md.split('\n');
    expect(lines[0]).toBe(h1);
    expect(lines[2]).toBe(`> ${route.description}`);
    expect(md.trimEnd().endsWith(`The page: ${url(route.path)}`)).toBe(true);
    expect(md.replace(/```[\s\S]*?```/g, '').match(/^# /gm)).toHaveLength(1);
    expect(md.length).toBeGreaterThan(200);
    // no markup, no chrome: the site's menu and footer are not in it
    expect(md).not.toMatch(/<\/?(div|span|button|svg|script|form|nav)\b/);
    expect(md).not.toContain('Made for\n');
  });

  test('it says nothing the page does not', () => {
    const page = squash(`${pageText(parseHtml(body))} ${route.description} The page: ${url(route.path)}`);
    const missing = pieces(md).filter((p) => !page.includes(squash(p)));
    expect(missing).toEqual([]);
  });

  test('every link in it is a link on the page', () => {
    const hrefs = new Set([...body.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&')).map((h) => (h.startsWith('/') ? `${BASE}${h}` : h)));
    for (const m of md.matchAll(/\]\(([^)]+)\)/g)) expect(hrefs, m[1]).toContain(m[1]);
  });
});

/** The text with the Terms page's sound credits taken out (the one place licences are named). */
const withoutCredits = (md: string) => md.replace(/## Sound credits[\s\S]*?(?=\n## |\n---\n|$)/g, '');

test('the copies keep the wording rules: the engine named only in its three guides, no licences, never "royalty-free"', () => {
  for (const r of PUBLIC_ROUTES) {
    const md = pageMarkdown(r, BASE);
    if (!NAMES_ENGINE.includes(r.path)) expect(md, r.path).not.toMatch(/strudel/i);
    expect(withoutCredits(md), r.path).not.toMatch(/open[\s-]*source|\bagpl\b|\bgpl\b|licen[cs]e/i);
    expect(md, r.path).not.toMatch(/royalty|copyright[\s-]*free/i);
    // only the Suno and Udio page names other music tools
    if (r.page === 'made' && r.path !== '/suno-alternative') expect(md, r.path).not.toMatch(/\b(suno|udio|bandlab|garageband|aiva|soundraw|mubert|boomy|beatoven|soundful)\b/i);
  }
});

describe('llms.txt', () => {
  const txt = llmsTxt(BASE);

  test('the llmstxt.org shape: an H1, a summary in a blockquote, then sections of links', () => {
    const lines = txt.split('\n');
    expect(lines[0]).toBe('# Shawarma');
    expect(lines[2]).toMatch(/^> Shawarma makes instrumental music from a sentence, then changes only the part you ask for/);
    expect(txt).toMatch(/Every track is code/);
    expect(txt).toMatch(/each change is an edit/);
    expect(txt.match(/^## .+$/gm)).toEqual(['## Use it for', '## For agents', '## Guides', '## Optional']);
    for (const l of lines.filter((x) => x.startsWith('- '))) expect(l).toMatch(/^- \[[^\]]+\]\(https?:\/\/[^)]+\)(: .+)?$/);
  });

  test('one line per public page, pointing to its markdown copy, in no other order than the sitemap\'s groups; no drafts', () => {
    const links = [...txt.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]);
    for (const r of PUBLIC_ROUTES) expect(links.filter((l) => l === `${BASE}${markdownPath(r.path)}`), r.path).toHaveLength(1);
    // and the daily track's page (served by the server, not prerendered: server/src/daily/routes.ts),
    // and the library's index (server-rendered too: server/src/library/routes.ts)
    expect(links.filter((l) => l.endsWith('.md'))).toHaveLength(PUBLIC_ROUTES.length + 3);
    // the skill file for coding agents (server/src/agentApi/skill.ts)
    expect(links).toContain(`${BASE}/skill.md`);
    expect(links).toContain(`${BASE}/openapi.json`);
    expect(links).toContain(`${BASE}/daily.md`);
    expect(links).toContain(`${BASE}/library.md`);
    for (const r of DRAFT_ROUTES) expect(txt, r.path).not.toContain(r.path);
    expect(links).toContain(`${BASE}/llms-full.txt`);
  });

  test('the MCP server with the tools it really has, the setup and the API reference', () => {
    expect(txt).toContain(MCP_URL);
    const tools = new Set(TOOLS.flatMap((t) => t.name.split(' / ')));
    for (const m of txt.split('## Use it for')[0].matchAll(/\b([a-z]+_[a-z]+)\b/g)) expect(tools, m[1]).toContain(m[1]);
    for (const t of ['make_song', 'change_song', 'export_audio', 'share_song']) expect(txt).toContain(t);
    expect(txt).toContain(`${BASE}/developers`);
    expect(txt).toContain(`${BASE}/docs/api.md`);
    expect(txt.split('## Optional')[1]).toContain(`${BASE}/pricing.md`);
  });

  test('the wording rules: no engine, no licences, never "royalty-free", no other music tool but the two pages\' names', () => {
    expect(txt).not.toMatch(/strudel/i);
    expect(txt).not.toMatch(/open[\s-]*source|\bagpl\b|\bgpl\b|licen[cs]e/i);
    expect(txt).not.toMatch(/royalty|copyright[\s-]*free/i);
    expect(txt.replace(/\[Suno and Udio alternative\]\([^)]*\)/g, '')).not.toMatch(/\b(suno|udio|bandlab|garageband)\b/i);
  });
});

describe('llms-full.txt', () => {
  const full = llmsFullTxt(BASE);

  test('every public page\'s copy in one file, in the sitemap\'s order; the engine\'s three guides only linked', () => {
    let at = 0;
    for (const r of PUBLIC_ROUTES) {
      const mark = NAMES_ENGINE.includes(r.path) ? `${BASE}${markdownPath(r.path)}` : `The page: ${url(r.path)}`;
      const i = full.indexOf(mark, at);
      expect(i, r.path).toBeGreaterThan(at - 1);
      at = i;
      if (!NAMES_ENGINE.includes(r.path)) expect(full).toContain(pageMarkdown(r, BASE).trim());
    }
    for (const r of DRAFT_ROUTES) expect(full, r.path).not.toContain(r.path);
  });

  test('the wording rules', () => {
    expect(full).not.toMatch(/strudel/i);
    expect(withoutCredits(full)).not.toMatch(/open[\s-]*source|\bagpl\b|\bgpl\b|licen[cs]e/i);
    expect(full).not.toMatch(/royalty|copyright[\s-]*free/i);
  });
});

test('robots.txt lets crawlers read the copies and the llms files; the sitemap lists only the pages', () => {
  const robots = robotsTxt(BASE).split('\n');
  for (const r of PUBLIC_ROUTES) expect(robots).toContain(`Allow: ${markdownPath(r.path)}$`);
  for (const f of ['/llms.txt$', '/llms-full.txt$', '/skill.md$', '/openapi.json$']) expect(robots).toContain(`Allow: ${f}`);
  for (const r of DRAFT_ROUTES) expect(robots.join('\n')).not.toContain(r.path);
  const xml = sitemapXml(BASE, Object.fromEntries(ALL_PUBLIC_ROUTES.map((r) => [r.path, '2026-10-30'])));
  expect(xml).not.toMatch(/\.md<|llms/);
});

test('drafts have no markdown alternate in their head', () => {
  for (const r of DRAFT_ROUTES) expect(renderPage(template, r, BASE).split('</head>')[0], r.path).not.toContain('text/markdown');
});

test('the reader: headings, lists, tables, definitions, code, links; hidden parts and the chrome left out', () => {
  const html = '<div class="landing"><header class="ld-nav"><a href="/">Shawarma</a></header><main><h2 id="x">Then ask for <em>changes</em></h2>'
    + '<p>Use <code>make_song</code>(description: …) or <a href="/developers">the API</a>.<span aria-hidden="true">🎵</span></p>'
    + '<ul><li><span>You</span>make it faster</li><li><h3>Loops</h3><p>Whole bars.</p></li></ul>'
    + '<table><thead><tr><th>Tool</th><th>Listen</th></tr></thead><tbody><tr><td>a | b</td><td><button>x</button></td></tr></tbody></table>'
    + '<dl><div><dt>Free?</dt><dd>Yes.</dd></div></dl><figure><pre><code><span>s(&quot;bd&quot;)</span><wbr/>.gain(.5)</code></pre></figure>'
    + '<form><textarea>typed</textarea></form><a href="#box">Make yours</a></main><footer class="ld-foot">Footer</footer></div>';
  expect(htmlToMarkdown(html, BASE)).toBe([
    '## Then ask for *changes*',
    'Use `make_song`(description: …) or [the API](https://shawarma.example/developers).',
    '- You make it faster\n- Loops: Whole bars.',
    '| Tool |\n| --- |\n| a \\| b |',
    '**Free?**', 'Yes.',
    '```\ns("bd").gain(.5)\n```',
  ].join('\n\n') + '\n');
});

test('the API reference has every tool once, and /docs/api is linked from /developers and llms.txt', () => {
  expect(API_TOOLS.map((t) => t.name).sort()).toEqual([...new Set(TOOLS.flatMap((t) => t.name.split(' / ')))].sort());
  expect(renderBody('developers', false, '/developers')).toContain('href="/docs/api"');
  expect(llmsTxt(BASE)).toContain(`${BASE}/docs/api.md`);
  const api = PUBLIC_ROUTES.find((r: PublicRoute) => r.path === '/docs/api')!;
  const md = pageMarkdown(api, BASE);
  for (const t of API_TOOLS) {
    expect(md).toContain(`### \`${t.name}\``);
    for (const a of t.args) expect(md).toContain(`\`${a.name}\``);
    for (const r of t.v1) expect(md).toContain(r);
  }
});

test('a list item\'s title that ends a sentence is followed by a space, not a colon', () => {
  const md = htmlToMarkdown('<ol><li><h3>Describe.</h3><p>Type what you want.</p></li><li><h3>Hear</h3><p>It plays.</p></li></ol>', 'https://x.example');
  expect(md).toContain('1. Describe. Type what you want.');
  expect(md).toContain('2. Hear: It plays.');
});
