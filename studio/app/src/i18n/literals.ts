// Finds user-facing words written straight into components (literals.test.ts fails on any): JSX text, the props
// people read (title, aria-label, placeholder, alt, label…), and string literals placed in JSX (`{on ? 'Stop' : 'Play'}`).
// Words belong in the catalogue (en.ts) instead. Pragmatic, not perfect: text built in plain .ts files is not seen.
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

/** Props whose value people read or hear. */
export const READ_PROPS = new Set([
  'title', 'aria-label', 'aria-description', 'aria-placeholder', 'aria-valuetext', 'aria-roledescription', 'placeholder', 'alt',
  'label', 'data-tip', 'tooltip', 'hint', 'confirmLabel', 'cancelLabel', 'emptyText', 'heading', 'description', 'caption', 'message',
]);

/** Elements whose text is code or keys, not words. */
const CODE_ELEMENTS = new Set(['code', 'pre', 'kbd', 'samp', 'var']);

/**
 * Words that stay as they are in every language (allow-list): brand and product names, file formats, units and
 * music-code terms. Matched as whole words; a text made only of these (and digits, symbols) is fine.
 */
export const ALLOWED_WORDS = new Set([
  // brand and other products
  'Shawarma', 'shawarma', 'studio', 'TikTok', 'Instagram', 'Claude', 'ChatGPT', 'Codex', 'Cursor', 'Google', 'Polar', 'Anthropic',
  'GitHub', 'YouTube', 'Discord', 'Suno', 'Udio', 'OpenAI', 'Gemini', 'Safari', 'Chrome', 'Finder', 'macOS', 'iPhone', 'Android',
  // the plans (the word for the editing screen is "the editor")
  'Pro', 'Free', 'Studio',
  // formats, protocols, units
  'MCP', 'API', 'WAV', 'MP3', 'MP4', 'MIDI', 'JSON', 'URL', 'HTTP', 'HTTPS', 'OAuth', 'ID', 'CSV', 'PNG', 'SVG', 'BPM', 'bpm', 'dB',
  'dBFS', 'LUFS', 'Hz', 'kHz', 'ms', 'px', 'KB', 'MB', 'GB', 'USD', 'AI', 'OK', 'Esc', 'Enter', 'Shift', 'Ctrl', 'Cmd', 'Alt', 'Tab',
  'cps', 'cpm', 'rms', 'kbps',
]);

export interface Leak { file: string; line: number; text: string }

const hasWords = (s: string) => {
  const words = s.match(/[A-Za-z][A-Za-z0-9'’]+/g) ?? [];
  return words.some((w) => !ALLOWED_WORDS.has(w.replace(/['’]s$/, '')));
};

function insideCode(node: ts.Node): boolean {
  for (let p: ts.Node | undefined = node.parent; p; p = p.parent) {
    if (ts.isJsxElement(p) && CODE_ELEMENTS.has(p.openingElement.tagName.getText())) return true;
  }
  return false;
}

/** A literal under a JSX expression that ends up on screen: not inside a call (t('key'), cls('a')), a comparison or an index. */
function shownLiteral(node: ts.Node): boolean {
  for (let p: ts.Node = node.parent; p; p = p.parent) {
    if (ts.isCallExpression(p) || ts.isNewExpression(p) || ts.isTaggedTemplateExpression(p)) return false;
    if (ts.isBinaryExpression(p) && /^(===|!==|==|!=|in|instanceof)$/.test(p.operatorToken.getText())) return false;
    if (ts.isElementAccessExpression(p) || ts.isPropertyAssignment(p) && p.name === node) return false;
    if (ts.isJsxAttribute(p)) return READ_PROPS.has(p.name.getText());
    if (ts.isJsxExpression(p)) {
      const holder = p.parent;
      if (ts.isJsxAttribute(holder)) return READ_PROPS.has(holder.name.getText());
      return ts.isJsxElement(holder) || ts.isJsxFragment(holder);
    }
    if (ts.isArrowFunction(p) || ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p)) return false;
  }
  return false;
}

export function findLeaks(file: string, source = fs.readFileSync(file, 'utf8')): Leak[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const leaks: Leak[] = [];
  const add = (node: ts.Node, text: string) => {
    if (!hasWords(text) || insideCode(node)) return;
    leaks.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1, text: text.trim().slice(0, 80) });
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) add(node, node.text);
    else if (ts.isJsxAttribute(node) && node.initializer && ts.isStringLiteral(node.initializer) && READ_PROPS.has(node.name.getText())) add(node, node.initializer.text);
    else if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && !ts.isJsxAttribute(node.parent) && shownLiteral(node)) add(node, node.text);
    else if (ts.isTemplateExpression(node) && shownLiteral(node)) add(node, [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(' '));
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return leaks;
}

/** Where components live, and what is left out: the admin view (English only), dev pages, tests, content files. */
export const SKIP = [/\/admin\//, /\/dev\//, /\.test\.tsx$/, /\/i18n\//, /\.(en|ar)\.tsx$/, /\/content\//];

export function componentFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (p.endsWith('.tsx') && !SKIP.some((re) => re.test(p))) out.push(p);
    }
  };
  walk(root);
  return out.sort();
}
