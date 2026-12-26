// The design rule: no design value that can be a token is written by hand. Colours, sizes, spacing, radii, borders,
// weights, line heights, letter spacing, shadows, durations, easings, layers and opacities live in tokens.css only;
// everything else uses them by name. Code (TS/TSX, public/*.js) reads them too: CSS custom properties, or
// tokenValue('--x') for a canvas. And every page can run right to left: stylesheets use logical properties
// (margin-inline-start, inset-inline-end, text-align: start); physical left/right only in LTR_ONLY below.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const SRC = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(SRC, '..');
// third-party code shipped as is (none today)
const VENDORED = new Set<string>();

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) files(p, out);
    else out.push(p);
  }
  return out;
}
const rel = (p: string) => path.relative(SRC, p);
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
/** Code: also // comments (after a space or at the start of a line, so a URL's // stays). */
const stripCode = (s: string) => strip(s).replace(/(^|\s)\/\/.*$/gm, '$1');

const CSS_RULES: [RegExp, string][] = [
  [/#[0-9a-fA-F]{3,8}\b/, 'a hex colour'],
  [/\b(rgba?|hsla?|oklch|lab|lch)\(/, 'a colour function'],
  [/(?<![\w-])-?\d*\.?\d+px\b/, 'a px value'],
  [/(?<![\w-])\d*\.?\d+m?s\b/, 'a duration'],
  [/cubic-bezier\(/, 'an easing'],
  [/font-weight\s*:\s*\d/, 'a font weight'],
  [/line-height\s*:\s*\d/, 'a line height'],
  [/letter-spacing\s*:\s*-?\d/, 'a letter spacing'],
  [/z-index\s*:\s*-?\d/, 'a layer'],
  [/opacity\s*:\s*0?\.\d/, 'an opacity'],
  [/(?<![\w-])font\s*:\s*\d/, 'a font weight'],
];
const CODE_RULES: [RegExp, string][] = [
  [/['"`]#[0-9a-fA-F]{3,8}\b/, 'a hex colour'],
  [/\b(rgba?|hsla?)\(\s*\d/, 'a colour function'],
  [/<svg\b[^>]*\s(width|height)=\{?['"]?\d/, 'an icon size (size icons in CSS with a --sz token)'],
  // in a string: a CSS value, a canvas font, a CodeMirror theme ('12px', `700 40px ${face}`); `${n}px` (measured) is fine
  [/['"`][^'"`\n]*(?<![\w.$-])\d*\.?\d+px\b/, 'a px size'],
  [/['"`][^'"`\n]*\b(sans-serif|serif|monospace|ui-monospace|system-ui|Menlo|Consolas|Geist)\b/, 'a font family (use --ui or --mono)'],
  [/['"`]\s*(bold|[1-9]00)\s+\d/, 'a font weight (a canvas font: read a --*-type token)'],
  [/style=\{\{[^}]*\b(font(Weight|Size)?|lineHeight|letterSpacing)\s*:\s*['"`]?-?\d/, 'a font size, weight, line height or letter spacing in an inline style'],
  // motion: CSS durations and easings in strings, and WAAPI's animate() options; a timeout's number is logic, not motion
  // (a string that is a duration, or a transition / animation; words like "the 80s" are not motion)
  [/['"`]\s*-?\d*\.?\d+m?s\s*['"`]|\b(transition|animation)(Duration|Delay)?\s*[:=]\s*['"`][^'"`\n]*\d+m?s\b|['"`][^'"`\n]*\b(transition|animation)\s*:[^'"`\n]*\d+m?s\b/, 'a duration'],
  [/cubic-bezier\(|['"`]ease(-in|-out|-in-out)?['"`]/, 'an easing'],
  [/\.animate\(.*\b(duration|delay)\s*:\s*\d/, 'a motion duration (read a --dur-* token)'],
  [/\bz-?[iI]ndex\s*:\s*['"`]?-?\d/, 'a layer (use a --z-* token)'],
  [/\bopacity\s*[:=]\s*['"`{]?\s*0?\.\d/, 'an opacity (use an --op-* token)'],
  [/style=\{\{[^}]*\b(width|height|min\w*|max\w*|margin\w*|padding\w*|top|bottom|left|right|gap|inset\w*|borderRadius)\s*:\s*-?\d/, 'a size in an inline style'],
];

const tokensCss = readFileSync(path.join(SRC, 'tokens.css'), 'utf8');
/** CSS cannot read a variable inside @media / @container: queries may only use the --bp-* values. */
const BREAKPOINTS = new Set([...tokensCss.matchAll(/--bp-[\w-]+:\s*(\d+px)/g)].map((m) => m[1]));

function violations(file: string, rules: [RegExp, string][], code = false): string[] {
  const text = (code ? stripCode : strip)(readFileSync(file, 'utf8'));
  const out: string[] = [];
  text.split('\n').forEach((raw, i) => {
    // a query's sizes are checked against the breakpoint tokens, the rest of the line as usual
    let line = raw;
    for (const q of raw.match(/@(media|container)[^{]*/g) ?? []) {
      for (const px of q.match(/\d+px/g) ?? []) if (!BREAKPOINTS.has(px)) out.push(`${rel(file)}:${i + 1} a breakpoint that is not a --bp-* token: ${px}`);
      line = line.replace(q, '');
    }
    for (const [re, what] of rules) if (re.test(line)) out.push(`${rel(file)}:${i + 1} ${what}: ${line.trim().slice(0, 120)}`);
  });
  return out;
}

test('stylesheets use tokens only (tokens.css is the one place values are written)', () => {
  const bad = files(SRC).filter((f) => f.endsWith('.css') && rel(f) !== 'tokens.css').flatMap((f) => violations(f, CSS_RULES));
  expect(bad).toEqual([]);
});

test('components and drawing code use tokens only', () => {
  const code = [...files(SRC), ...files(path.join(APP, 'public')).filter((f) => f.endsWith('.js'))]
    .filter((f) => /\.(tsx?|js)$/.test(f) && !/\.test\.tsx?$/.test(f) && !VENDORED.has(rel(f)));
  const bad = code.flatMap((f) => violations(f, CODE_RULES, true));
  expect(bad).toEqual([]);
});

test('every token used is defined, in light and dark alike', () => {
  const tokens = tokensCss;
  const defined = new Set([...tokens.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  const used = new Set<string>();
  for (const f of files(SRC).filter((x) => /\.(css|tsx?)$/.test(x) && !/\.test\./.test(x))) {
    const text = readFileSync(f, 'utf8');
    for (const m of text.matchAll(/var\((--[\w-]+)/g)) used.add(m[1]);
    // custom properties a file defines for itself (component-local values) count as defined
    for (const m of text.matchAll(/(--[\w-]+)\s*:/g)) defined.add(m[1]);
    // and ones set at run time from code (style={{ '--work-w': … }}, setProperty('--vv-h', …))
    for (const m of text.matchAll(/['"`](--[\w-]+)['"`]/g)) defined.add(m[1]);
  }
  // a name built at run time (`var(--track-${n})`) must match some defined token's prefix
  const missing = [...used].filter((u) => (u.endsWith('-') ? ![...defined].some((d) => d.startsWith(u)) : !defined.has(u)));
  expect(missing.sort()).toEqual([]);
  // the dark block overrides colours only, and every colour it overrides exists in light
  const dark = tokens.slice(tokens.indexOf(":root[data-theme='dark']"));
  const light = tokens.slice(0, tokens.indexOf(":root[data-theme='dark']"));
  for (const m of dark.matchAll(/(--[\w-]+)\s*:/g)) expect(light).toContain(`${m[1]}:`);
});

// ---- right to left -------------------------------------------------------------------------------------------
/**
 * The places that stay left to right whatever the page's direction: physical left/right is right there (their
 * containers set `direction: ltr`). Keep it short; everything else follows the page with logical properties.
 * Matched against a rule's selector (a keyframes block: its @keyframes name).
 */
const LTR_ONLY: [RegExp, string][] = [
  // code: the editor, its pop-ups and the review's merge view (CodeMirror's .cm-* classes; the meditation world's
  // own cm- prefix in landing/ is not code), the console, a reply's code diff
  [/\.editor\b|\.cm-(editor|line|content|gutter|cursor|tooltip|panel|merge|chunk|search|vim|review|section|sw-|diagnostic)|\.autocomplete-info|\.strudel-tooltip|\.console|\.hunk/, 'code'],
  // time runs left to right: the player's arrangement and seek line, meters and sliders, the guides' and the
  // "Made for" worlds' timelines and progress bars, the step sequencers' 16 steps
  [/\.player-(section|block|playhead|seek)|\.meter|\.volume-|\.tt-bar i|\.ed-(timeline|ruler|clip|playhead)|ed-playhead|\.yt-(progress|head|time)|\.(ag|dm|tl)-row/, 'time'],
  // the home page's orb: one turn is four bars, clockwise in every language
  [/^\.hm-orb-/, 'time'],
  // laid over measured screen coordinates (runtime/client.ts, shell/tooltips.ts)
  [/\.runtime-frame|\.unlock-button|^\.tip$/, 'screen coordinates'],
  // play and transport icons drawn in CSS: a play triangle points right in every language
  [/play[^\s,{]*::(before|after)|\.snd-play\b|\.ed-t-|\.hm-mini-btn::after/, 'media icons'],
];
const ltrOnly = (selector: string) => LTR_ONLY.some(([re]) => re.test(selector));

/** The innermost rules of a stylesheet: [line, selector, declarations]. */
function cssRules(text: string): [number, string, string][] {
  const out: [number, string, string][] = [];
  const open: { sel: string; at: number }[] = [];
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{') { open.push({ sel: text.slice(from, i).split(';').pop()!.trim(), at: i }); from = i + 1; }
    else if (text[i] === '}') {
      const o = open.pop();
      if (o && !text.slice(o.at + 1, i).includes('{')) {
        // a keyframe step is known by its @keyframes block
        const sel = /^(from|to|[\d.%,\s]+)$/.test(o.sel) && open.length ? open[open.length - 1].sel : o.sel;
        out.push([text.slice(0, o.at).split('\n').length, sel, text.slice(o.at + 1, i)]);
      }
      from = i + 1;
    } else if (text[i] === ';' && !open.length) from = i + 1;
  }
  return out;
}
/** Space-separated values, keeping calc(…) and friends whole. */
function values(v: string): string[] {
  const out: string[] = [];
  let depth = 0, cur = '';
  for (const ch of v.replace('!important', '').trim()) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (/\s/.test(ch) && !depth) { if (cur) out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}
const PHYSICAL_PROP = /^((margin|padding|scroll-margin|scroll-padding|border)-(left|right)(-\w+)?|left|right|border-(top|bottom)-(left|right)-radius)$/;
/** What in one declaration ties it to left or right, if anything. */
function physical(prop: string, value: string, body: string): string | null {
  if (PHYSICAL_PROP.test(prop)) {
    // left: 50% with translate(-50%): centred, the same in both directions
    if (prop === 'left' && value.trim() === '50%' && /translate(X)?\(\s*-50%|translate:\s*-50%/.test(body)) return null;
    return prop;
  }
  if (/^(text-align|float|clear)$/.test(prop) && /^(left|right)\b/.test(value.trim())) return `${prop}: ${value.trim()}`;
  if (prop === 'transform-origin' && /\b(left|right)\b/.test(value)) return `${prop}: ${value.trim()}`;
  const v = values(value);
  if (/^(margin|padding|inset|scroll-margin|scroll-padding|border-width|border-style|border-color)$/.test(prop) && v.length === 4 && v[1] !== v[3]) return `${prop} with different left and right`;
  if (prop === 'border-radius' && !v.includes('/') && ((v.length === 4 && (v[0] !== v[1] || v[2] !== v[3])) || (v.length === 3 && v[0] !== v[1]) || (v.length === 2 && v[0] !== v[1]))) return 'border-radius with different left and right corners';
  return null;
}

test('stylesheets work right to left: logical properties, physical left/right only where LTR_ONLY says', () => {
  const bad: string[] = [];
  for (const f of files(SRC).filter((x) => x.endsWith('.css') && rel(x) !== 'tokens.css')) {
    for (const [line, sel, body] of cssRules(strip(readFileSync(f, 'utf8')))) {
      // the meditation world's own cm- prefix (landing/worlds.css) is not CodeMirror
      if (ltrOnly(rel(f).startsWith('landing/') ? sel.replace(/\.cm-[\w-]+/g, '') : sel)) continue;
      for (const d of body.split(';')) {
        const m = /^\s*([\w-]+)\s*:([\s\S]*)$/.exec(d);
        const why = m && !m[1].startsWith('--') ? physical(m[1], m[2], body) : null;
        if (why) bad.push(`${rel(f)}:${line} ${sel.slice(0, 60)} { ${why} }`);
      }
    }
  }
  expect(bad).toEqual([]);
});

test('inline styles in components work right to left too', () => {
  const code = files(SRC).filter((f) => /\.tsx$/.test(f) && !/\.test\.tsx$/.test(f));
  const bad = code.flatMap((f) => stripCode(readFileSync(f, 'utf8')).split('\n').flatMap((line, i) => {
    if (!/style=\{\{[^}]*\b(marginLeft|marginRight|paddingLeft|paddingRight|borderLeft\w*|borderRight\w*|left|right)\s*:|textAlign\s*:\s*['"](left|right)/.test(line)) return [];
    // a timeline's blocks (player/PlayerView.tsx) are LTR_ONLY like their stylesheet
    const classes = [...line.matchAll(/className=\{?[`'"]([^`'"]*)/g)].flatMap((m) => m[1].split(/\s+/)).map((c) => `.${c}`).join(' ');
    return ltrOnly(classes) ? [] : [`${rel(f)}:${i + 1} ${line.trim().slice(0, 120)}`];
  }));
  expect(bad).toEqual([]);
});

test('the right-to-left checks catch what they should', () => {
  const check = (css: string) => cssRules(css).flatMap(([, sel, body]) => (ltrOnly(sel) ? [] : body.split(';').flatMap((d) => {
    const m = /^\s*([\w-]+)\s*:([\s\S]*)$/.exec(d);
    return m && physical(m[1], m[2], body) ? [sel] : [];
  })));
  expect(check('.a { margin-left: 1px; } .b { padding: 0 1px 0 2px; } .c { text-align: right; } .d { border-radius: 1px 0 0 1px; } .e { right: 0; }')).toEqual(['.a', '.b', '.c', '.d', '.e']);
  expect(check('.a { margin-inline-start: 1px; padding: 0 1px; text-align: start; inset-inline-end: 0; border-radius: 2px; }')).toEqual([]);
  expect(check('.x { left: 50%; transform: translateX(-50%); } .editor .cm-line { padding-left: 1px; } @keyframes ed-playhead { from { left: 0; } }')).toEqual([]);
  expect(check('@keyframes slide { from { left: 0; } }')).toEqual(['@keyframes slide']);
});

test('the code checks catch styling, not logic', () => {
  const hits = (line: string) => CODE_RULES.filter(([re]) => re.test(line)).map(([, what]) => what);
  for (const line of ['g.font = `700 40px ${face}`;', "{ font: '12px ui-monospace, Menlo, monospace' }", "{ transition: 'opacity 100ms' }", 'el.animate(frames, { duration: 300 })',
    "{ easing: 'ease-out' }", 'style={{ zIndex: 5 }}', '<rect opacity="0.45" />', 'style={{ width: 12 }}', "style={{ fontWeight: 600 }}"]) expect(hits(line), line).not.toEqual([]);
  // timeouts, measured sizes, user text, SVG path data and a setting's default are not styling
  for (const line of ['setTimeout(done, 300)', 'const DELAY = 450;', 'el.style.width = `${w}px`', "placeholder: 'more 80s'", '<path d="M12 21s-7.5-4.6" />',
    'fontSize: 14.5,', "tokenValue('--dur-fast')", "g.font = C.type.title;"]) expect(hits(line), line).toEqual([]);
});
