// Tests and comments are not shown to anyone.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, test } from 'vitest';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER_AR = path.resolve(SRC, '../../../server/src/i18n/ar.ts');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return sources(p);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') ? [p] : [];
  });
}

/** Every string literal, template piece and JSX text in a file (comments left out). */
function texts(file: string): string[] {
  const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isStringLiteralLike(n) || ts.isTemplateLiteralToken(n) || ts.isJsxText(n)) out.push(n.text);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

const RULES: [string, RegExp][] = [
  ['«أغنية» and its forms (أغنيتك، الأغنية، أغاني …)', /[أإا]غني|[أإا]غان/],
  ['«مفتوح المصدر»', /مفتوح(?:ة)? المصدر/],
  ['«بدون حقوق» / «خالية من الحقوق»', /بدون حقوق|خالي(?:ة)? من الحقوق/],
  ['Arabic-Indic digits', /[٠-٩۰-۹]/],
];

// Parse every file once for all four rules: parsing is the slow part (5.5 s for the first rule on the CI runner).
let parsed: [string, string[]][] | null = null;
const allTexts = () => (parsed ??= [...sources(SRC), SERVER_AR].map((f) => [f, texts(f)]));

test.each(RULES)('no Arabic text says %s', (_name, re) => {
  const found = allTexts().flatMap(([f, ss]) => ss.filter((s) => re.test(s)).map((s) => `${path.relative(SRC, f)}: ${s.slice(0, 80)}`));
  expect(found).toEqual([]);
}, 60_000); // reads and parses every source file: slow on the CI runner
