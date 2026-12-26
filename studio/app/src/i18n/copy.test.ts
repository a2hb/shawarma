// The copy rules, checked on every word people read: the app's catalogues (i18n/en, i18n/ar), the server's (emails,
// errors), and the content files (Made-for pages, the home questions, the guides, the developer pages, Terms and
// Privacy). The word list is i18n/ar/GLOSSARY.md.
//  1. jargon: words about how the app is built, or that compare it with groups a visitor doesn't know
//  2. one name per thing: the word list's chosen word, never its other names
//  3. length: the hero, buttons, sentences on public pages, home sections, the home questions
//  4. bidi: Latin inside Arabic (no Arabic line starts with a Latin word, no «و» glued to one, no "Latin:" heading)
//  5. register: no office or literary MSA in Arabic outside the legal pages
//  6. the brand: «شاورما» in Arabic sentences; Latin "Shawarma" only as the «· Shawarma» title suffix
// The Learn guides and the Developers pages teach the code, so the music-code words (layer, pattern, loop…) are
// allowed there (TEACHING); Terms and Privacy may use formal Arabic (LEGAL, rule 5 only) but keep the word list. Anything else allowed is listed with why.
// The first phone screen saying "music" is an e2e check (e2e-hosted/firstScreen.spec.ts).
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, test } from 'vitest';
import { faqFor } from '../landing/faq';
import { FEEL_WORD_KEYS } from '../chat/FeelCard';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.resolve(SRC, '../../../server/src');
const rel = (f: string) => path.relative(path.resolve(SRC, '../../..'), f);

type Lang = 'en' | 'ar';
interface Text { lang: Lang; where: string; key?: string; /** a content file's property (title, description…) */ prop?: string; text: string; /** may be checked for how it starts (a whole string, not a piece after an element) */ whole: boolean }

// ---- where the words are -------------------------------------------------------------------------------------------

const parse = (file: string) => ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const literal = (n: ts.Node): string | undefined => (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) ? n.text : undefined);

/** A catalogue file's entries: 'key': 'text' (or a plural's forms). u(…) entries are not translated yet: left out. */
function catalogue(file: string, lang: Lang): Text[] {
  const out: Text[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isPropertyAssignment(n) && ts.isStringLiteral(n.name) && /^[a-z]+\.[\w.-]+$/i.test(n.name.text)) {
      const key = n.name.text;
      const v = n.initializer;
      const one = literal(v);
      if (one !== undefined) out.push({ lang, where: rel(file), key, text: one, whole: true });
      else if (ts.isTemplateExpression(v)) out.push({ lang, where: rel(file), key, text: [v.head.text, ...v.templateSpans.map((s) => s.literal.text)].join('{x}'), whole: true });
      else if (ts.isObjectLiteralExpression(v)) for (const p of v.properties) if (ts.isPropertyAssignment(p) && literal(p.initializer) !== undefined) out.push({ lang, where: rel(file), key, text: literal(p.initializer)!, whole: true });
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(parse(file));
  return out;
}

const APP_EN = readdirSync(path.join(SRC, 'i18n/en')).map((f) => path.join(SRC, 'i18n/en', f));
const APP_AR = readdirSync(path.join(SRC, 'i18n/ar')).filter((f) => f.endsWith('.ts')).map((f) => path.join(SRC, 'i18n/ar', f));
const CATALOGUE: Text[] = [
  ...APP_EN.flatMap((f) => catalogue(f, 'en')), ...APP_AR.flatMap((f) => catalogue(f, 'ar')),
  ...catalogue(path.join(SERVER, 'i18n/en.ts'), 'en'), ...catalogue(path.join(SERVER, 'i18n/ar.ts'), 'ar'),
];

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return /^(node_modules|i18n|admin|dev)$/.test(e.name) ? [] : sources(p);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') ? [p] : [];
  });
}

/** Properties whose value is code or an address, never words. */
const CODE_PROPS = new Set(['code', 'lines', 'id', 'path', 'href', 'emoji', 'snippet', 'icon', 'theme', 'example', 'call', 'curl', 'json', 'url', 'args', 'tool', 'name_code']);
const ARABIC = /[ء-ي]/;
const LATIN = /[A-Za-z]/;

/** Every string literal, template piece and JSX text in a content file, that reads as words (two or more of them). */
function contentTexts(file: string, lang: Lang): Text[] {
  const out: Text[] = [];
  const add = (text: string, whole: boolean, node: ts.Node) => {
    if (!/\S\s+\S/.test(text.trim())) return;   // one word: an id, a class, a name
    if (lang === 'ar' ? !ARABIC.test(text) : ARABIC.test(text) || !LATIN.test(text)) return;
    const prop = ts.isPropertyAssignment(node.parent) ? node.parent.name.getText().replace(/['"]/g, '') : undefined;
    out.push({ lang, where: rel(file), prop, text, whole });
  };
  const visit = (n: ts.Node): void => {
    if (ts.isPropertyAssignment(n) && CODE_PROPS.has(n.name.getText().replace(/['"]/g, ''))) return;
    if (ts.isJsxElement(n) && /^(code|pre|kbd|samp)$/.test(n.openingElement.tagName.getText())) return;
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) return;
    if (ts.isCallExpression(n) && /^(require|import|t|rich|tIn)$/.test(n.expression.getText())) return;
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) add(n.text, true, n);
    else if (ts.isTemplateExpression(n)) add([n.head.text, ...n.templateSpans.map((s) => s.literal.text)].join('{x}'), true, n);
    else if (ts.isJsxText(n)) {
      const kids = ts.isJsxElement(n.parent) || ts.isJsxFragment(n.parent) ? n.parent.children : [];
      add(n.text, kids.find((c) => !(ts.isJsxText(c) && !c.text.trim())) === n, n);
    }
    ts.forEachChild(n, visit);
  };
  visit(parse(file));
  return out;
}

const looksLikeCode = (s: string) => /\b(setcpm|setcps|stack|note|sound|arrange|samples)\(|\bs\("|=>|^\s*[{[]|\$\{|^\s*(const|let|import|export)\s/.test(s);
const appFiles = sources(SRC);
// the library pages' and the loop packs' words ship in the shared package (the server renders them too)
const SHARED = path.resolve(SRC, '../../shared/src');
const LIBRARY_WORDS: Record<Lang, string> = { en: path.join(SHARED, 'libraryWords.en.ts'), ar: path.join(SHARED, 'libraryWords.ar.ts') };
const EN_CONTENT = [LIBRARY_WORDS.en, ...appFiles.filter((f) => /\/landing\/made\/[a-z-]+\.ts$/.test(f) && !/\/(types|pages|view|toolClient)\.ts$/.test(f)
  || /\.en\.tsx?$/.test(f) || /\/landing\/(faq\.en|developersFaq)\.ts$/.test(f) || /\/developer\/(setup|apiReference)\.ts$/.test(f))];
const AR_CONTENT = [LIBRARY_WORDS.ar, ...appFiles.filter((f) => (/\/landing\/made\/ar\/|\.ar\.tsx?$|\/content\//.test(f) && !/\.en\.tsx?$/.test(f)) || /\/landing\/(homeScrollLogic)\.ts$/.test(f)),
  ...sources(SERVER).filter((f) => !/\/i18n\/|\/ai\/prompt\.ts$/.test(f) && ARABIC.test(readFileSync(f, 'utf8')))];
const CONTENT: Text[] = [...EN_CONTENT.flatMap((f) => contentTexts(f, 'en')), ...AR_CONTENT.flatMap((f) => contentTexts(f, 'ar'))].filter((t) => !looksLikeCode(t.text));
const ALL = [...CATALOGUE, ...CONTENT];

// ---- where other words are allowed ---------------------------------------------------------------------------------

/** The guides and the developer pages teach the code: its words are fine there. */
const TEACHING_KEYS = /^(learn\.|made\.(dev|api)\.|account\.dev\.|seo\.(learn|tutorial|drums|cheatSheet|examples|developers|apiDocs)\.|error\.keys\.|command\.)/;
const TEACHING_FILES = /\/landing\/learn\/|\/developer\/|\/developersFaq|\/developersSession|\/made\/(ar\/)?claude-music\.ts$|\/agentApi\//;
const LEGAL_FILES = /\/landing\/legal\//;
const teaching = (t: Text) => (t.key ? TEACHING_KEYS.test(t.key) : TEACHING_FILES.test(t.where));
const legal = (t: Text) => LEGAL_FILES.test(t.where);

/** One-off exceptions: the key (or the file) and the words it may use, with why. */
const ALLOW: { at: RegExp; words: RegExp; why: string }[] = [
  { at: /^prop:(title|description)$/, words: /\bgenerators?\b/i, why: "a Made-for page's search title and description: the words people type into a search box" },
  { at: /^email\.(code|desktop)|^site\.(signIn|box\.laptopHint)/, words: /\bcode\b/, why: 'the sign-in code, not the music code' },
  { at: /\/landing\/made\/(ar\/)?music-with-stems\.ts$/, words: /\bstems?\b|ستيمز/, why: 'the page people find by searching for "music with stems": it names what they searched for' },
  { at: /\/landing\/made\/(ar\/)?(loop-maker|seamless-loop)\.ts$/, words: /\bloops?\b|لوب/, why: 'the loop maker and loop checker pages: "loop" is the thing they make' },
  { at: /^made\.file\./, words: /\bloops?\b|لوب/, why: 'the loop checker: "loop" is what the file should do' },
  { at: /\/landing\/made\/ar\/music-length\.ts$/, words: /طبق(ة|ات|ه)/, why: '«طبقة الصوت» is the pitch, not a part of a track' },
  { at: /\/landing\/content\/developersSession\.ar\.tsx$/, words: /(song_id|request|prompt|title):/, why: "an agent's tool call shown as it is sent: the argument names are code" },
  { at: /^account\.(export|exportPreparing|exportDownloading)$/, words: /\bexport/i, why: 'exporting your account data (a privacy right), not getting audio files' },
  { at: /\/landing\/legal\/terms\.(en|ar)\.tsx$/, words: /assistant|مساعد/, why: "the Terms only: the legal name of the AI feature (the word list); Privacy says the chat" },
  { at: /\/landing\/legal\/terms\.(en|ar)\.tsx$/, words: /accept|تقبل/, why: 'the Terms: accepting the terms themselves (a contract), not keeping a change' },
];
const allowed = (t: Text, word: RegExp) => ALLOW.some((a) => (a.at.test(t.key ?? t.where) || (t.prop !== undefined && a.at.test(`prop:${t.prop}`))) && a.words.test(plain(t.text).match(word)?.[0] ?? ''));

// strip what is not words: the domain, the tags, the placeholders
const plain = (s: string) => s.replace(/shawarma\.example/gi, 'DOMAIN').replace(/Export my data/g, 'ACCOUNTDATA').replace(/<\/?\w+>/g, '').replace(/\{\w+\}/g, 'X');

/** Hits of `re` in `texts`, as "where key: text". */
function hits(texts: Text[], re: RegExp, skip: (t: Text) => boolean = () => false): string[] {
  return texts.filter((t) => !skip(t) && re.test(plain(t.text)) && !allowed(t, re)).map((t) => `${t.where} ${t.key ?? ''}: ${t.text.slice(0, 90)}`);
}

// ---- 1. jargon -----------------------------------------------------------------------------------------------------

const JARGON: [string, Lang, RegExp][] = [
  ['generator(s) (a group the reader does not know)', 'en', /\bgenerators?\b/i],
  ['roll again', 'en', /\broll(ing)? again\b/i],
  ['under the hood', 'en', /\bunder the hood\b/i],
  ['runtime', 'en', /\bruntime\b/i],
  ['scratch buffer', 'en', /\bscratch buffer\b/i],
  ['expression', 'en', /\bexpressions?\b/i],
  ['allowance', 'en', /\ballowances?\b/i],
  ['hosted', 'en', /\bhosted\b/i],
  ['console', 'en', /\bconsole\b/i],
  ['"on a loop" / "the loop"', 'en', /\b(on a|the|next) loop\b/i],
  ['«المولّدات»', 'ar', /المول[ّ]?د(ات|ين)/],
  ['«تعبير»', 'ar', /تعبير/],
  ['«الكونسول»', 'ar', /كونسول/],
  ['«مسوّى بـ»', 'ar', /مسو[ّ]?ى بـ?/],
  ['«بلا توقف» (sounds like a fault)', 'ar', /بلا توقف/],
];

describe('1. no jargon', () => {
  test.each(JARGON)('%s', (_name, lang, re) => {
    expect(hits(ALL.filter((t) => t.lang === lang), re, teaching)).toEqual([]);
  });
});

// ---- 2. one name per thing ------------------------------------------------------------------------------------------

const CONCEPTS: { thing: string; lang: Lang; use: RegExp; avoid: RegExp[] }[] = [
  { thing: 'the AI, as a place: "the chat"', lang: 'en', use: /\bchat\b/i, avoid: [/\bassistant'?s?\b/i, /\bcomposer\b/i] },
  { thing: 'keeping a change: "Keep"', lang: 'en', use: /\bkeep\b/i, avoid: [/\baccept(s|ed|ing)?\b/i] },
  { thing: 'undoing a change: "Undo"', lang: 'en', use: /\bundo\b/i, avoid: [/\breject(s|ed|ing)?\b/i, /\brevert(s|ed|ing)?\b/i] },
  { thing: 'the careful AI mode: "Careful mode"', lang: 'en', use: /\bcareful mode\b/i, avoid: [/\bthink(ing)? deeper\b/i] },
  { thing: 'getting audio files: "download"', lang: 'en', use: /\bdownload/i, avoid: [/\bexport/i, /\brender(s|ed|ing)?\b/i] },
  { thing: 'a piece of a track: "part"', lang: 'en', use: /\bparts?\b/i, avoid: [/\blayers?\b/i, /\bstems?\b/i, /\bpatterns?\b/i] },
  { thing: 'what you make: "track"', lang: 'en', use: /\btracks?\b/i, avoid: [/\bsketch(es)?\b/i, /\bsongs?\b/i] },
  // "Studio" with a capital S is the third plan's name; the editing screen is never "the studio"
  { thing: 'the editing screen: "the editor"', lang: 'en', use: /\beditor\b/i, avoid: [/\bstudios?\b/, /\bthe studios?\b/i] },
  { thing: 'the AI, as a place: «الشات»', lang: 'ar', use: /الشات/, avoid: [/الدردشة|دردشة/, /(ال|لل|بال)مساعد(?!ة)/] },
  { thing: 'keeping a change: «خلّه»', lang: 'ar', use: /خلّ/, avoid: [/اعتمد|تعتمد|اعتماد/, /اقبل|تقبل(?!ه? ?الشروط)/] },
  { thing: 'undoing a change: «تراجع»', lang: 'ar', use: /تراجع/, avoid: [/ارفض|رفض/] },
  { thing: 'the careful AI mode: «وضع الدقة»', lang: 'ar', use: /وضع الدقة/, avoid: [/(فكّر|تفكير) أعمق/] },
  { thing: 'getting audio files: «نزّل»', lang: 'ar', use: /نزّل|تنزيل|نزّله/, avoid: [/صدّر|تصدير|تصدّر|صدّره|التصديرات/] },
  { thing: 'a piece of a track: «جزء»', lang: 'ar', use: /جزء/, avoid: [/طبق(ة|ات|ه)/, /(?<!لغة )(نمط|أنماط)/] },
  { thing: 'what you make: «لحن»', lang: 'ar', use: /لحن|ألحان/, avoid: [/مسود(ة|ات)/, /مقطوعة/] },
  { thing: 'the editing screen: «المحرر»', lang: 'ar', use: /المحرر/, avoid: [/الاستوديو/] },
  // the Arabic first pass: «آلة شاورما» reads as the meat grill; «زعيم» is a word-for-word "boss"
  { thing: 'the AI, as who acts: «شاورما»', lang: 'ar', use: /سوّاه شاورما/, avoid: [/آلة شاورما/] },
  { thing: 'a game\'s boss: «الوحش الأخير»', lang: 'ar', use: /الوحش الأخير/, avoid: [/زعيم/, /البوس/] },
];

describe('2. one name per thing (i18n/ar/GLOSSARY.md, the word list)', () => {
  for (const c of CONCEPTS) {
    test(c.thing, () => {
      const texts = ALL.filter((t) => t.lang === c.lang);
      expect(texts.some((t) => c.use.test(plain(t.text)))).toBe(true);
      expect(c.avoid.flatMap((re) => hits(texts, re, teaching))).toEqual([]);
    });
  }
});

// The one review bar: a finished change is kept by itself, so no button keeps one, and the three earlier review
// designs' own buttons are gone. Undo and Try another are the bar's only actions.
test('no Keep, Cancel review, Undo all or Undo this change is left in the app; the bar has Undo and Try another', () => {
  const gone = /^(keep|keep it|keep all|keep anyway|keep this change|cancel review|undo all|undo this change|review in editor)$/i;
  const app = CATALOGUE.filter((t) => t.where.includes('studio/app/src/i18n/en/chat.ts') || t.where.includes('studio/app/src/i18n/en/studio.ts'));
  // (an album's sound palette has its own Keep: it is not a review of a change)
  expect(app.filter((t) => !t.key?.startsWith('studio.palette.') && gone.test(plain(t.text).trim())).map((t) => `${t.key}: ${t.text}`)).toEqual([]);
  for (const key of ['studio.change.keep', 'studio.change.keepIt', 'studio.review.accept', 'studio.review.cancel', 'studio.review.rejectAll', 'chat.card.accept', 'chat.card.revert']) {
    expect(byKey(key, 'en')).toEqual([]);
    expect(byKey(key, 'ar')).toEqual([]);
  }
  expect(byKey('studio.change.undo', 'en').map((t) => t.text)).toEqual(['Undo']);
  expect(byKey('studio.change.tryAnother', 'en').map((t) => t.text)).toEqual(['Try another']);
  expect(byKey('studio.change.tryAnother', 'ar').map((t) => t.text)).toEqual(['جرّب غيره']);
});

// ---- 3. length -----------------------------------------------------------------------------------------------------

const words = (s: string) => plain(s).split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const sentences = (s: string) => plain(s).split(/(?<=[.!?؟])\s+|\n+/).map((x) => x.trim()).filter(Boolean);
const byKey = (key: string, lang: Lang) => CATALOGUE.filter((t) => t.key === key && t.lang === lang);

/** Keys the components put inside a button (or a link drawn as one): `<button>{t('key')}</button>`. */
function buttonKeys(): Set<string> {
  const keys = new Set<string>();
  for (const f of appFiles.filter((x) => x.endsWith('.tsx'))) {
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n) && n.expression.getText() === 't' && n.arguments[0] && ts.isStringLiteral(n.arguments[0])) {
        let inAttr = false;
        for (let p: ts.Node | undefined = n.parent; p; p = p.parent) {
          if (ts.isJsxAttribute(p)) { inAttr = true; break; }
          if (ts.isJsxElement(p)) {
            const open = p.openingElement;
            const cls = open.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText() === 'className');
            const isButton = open.tagName.getText() === 'button' || (cls && /\bbtn\b(?!-link)/.test(cls.getText()));
            if (isButton && !inAttr) keys.add(n.arguments[0].text);
            break;
          }
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(parse(f));
  }
  return keys;
}

/** Public pages' words: the site, the Made-for pages, the home questions, the emails. */
const PUBLIC_KEYS = /^(site\.(home|orb|box|pricing|ready|tried)\.|made\.(page|tool|file)\.|seo\.[a-z]+\.description$|email\.|chat\.library\.)/;
const PUBLIC_FILES = /\/landing\/made\/|\/landing\/faq\.|\/shared\/src\/libraryWords\./;
const isPublic = (t: Text) => (t.key ? PUBLIC_KEYS.test(t.key) : PUBLIC_FILES.test(t.where)) && !teaching(t);
const LIMITS: Record<Lang, { sentence: number; section: number }> = { en: { sentence: 18, section: 30 }, ar: { sentence: 15, section: 25 } };
const HOME_SECTIONS = ['site.home.promise', 'site.home.gameText', 'site.home.nightText', 'site.home.videoText', 'site.home.codeText', 'site.home.priceLine', 'site.orb.start', 'site.orb.heard2'];

describe('3. length', () => {
  test.each(['en', 'ar'] as const)('the hero (%s) is at most 8 words and says what it makes', (lang) => {
    const [hero] = byKey('site.home.title', lang);
    expect(words(hero.text)).toBeLessThanOrEqual(8);
    expect(hero.text).toMatch(lang === 'en' ? /\b(music|track|beat)\b/i : /لحن|موسيقى|إيقاع/);
  });
  test('a button is at most 4 words, in both languages', () => {
    const keys = buttonKeys();
    expect(keys.size).toBeGreaterThan(50);
    // the one exception, with why: the daily track's main button, in the owner's approved words
    const LONG_OK = new Set(['chat.daily.makeOwn']);
    const long = CATALOGUE.filter((t) => t.key && keys.has(t.key) && !LONG_OK.has(t.key) && words(t.text) > 4).map((t) => `${t.lang} ${t.key}: ${t.text}`);
    expect(long).toEqual([]);
  });
  test.each(['en', 'ar'] as const)('a sentence on a public page is short (%s: 18 English, 15 Arabic words at most)', (lang) => {
    const long = ALL.filter((t) => t.lang === lang && isPublic(t))
      .flatMap((t) => sentences(t.text).filter((s) => words(s) > LIMITS[lang].sentence).map((s) => `${t.where} ${t.key ?? ''}: ${s}`));
    expect(long).toEqual([]);
  });
  test.each(['en', 'ar'] as const)('a home section and a home answer fit a phone screen (%s: 30 English, 25 Arabic words)', (lang) => {
    const texts = [...HOME_SECTIONS.flatMap((k) => byKey(k, lang)).map((t) => [t.key!, t.text]), ...faqFor(lang).map((f) => [f.q, f.a])];
    expect(texts.filter(([, s]) => words(s) > LIMITS[lang].section)).toEqual([]);
  });
  test.each(['en', 'ar'] as const)('the home page asks 5 questions (%s); the rest are on /pricing and /learn', (lang) => {
    expect(faqFor(lang)).toHaveLength(5);
  });
});

// ---- 4. bidi -------------------------------------------------------------------------------------------------------

const arabic = () => ALL.filter((t) => t.lang === 'ar' && ARABIC.test(t.text));
/** The first letter people read: after tags, quotes, punctuation, digits and emoji; null when it is a placeholder. */
function firstLetter(s: string): string | null {
  const m = s.replace(/<\/?\w+>/g, '').match(/\{|[\p{L}]/u);
  return !m || m[0] === '{' ? null : m[0];
}

describe('4. bidi: Latin inside Arabic', () => {
  test('no Arabic text starts with a Latin word', () => {
    const bad = arabic().filter((t) => t.whole && LATIN.test(firstLetter(t.text) ?? '')).map((t) => `${t.where} ${t.key ?? ''}: ${t.text.slice(0, 70)}`);
    expect(bad).toEqual([]);
  });
  test('no «و» «بـ» «لـ» «فـ» glued to a Latin word (write «و MP3»، «لـ TikTok»)', () => {
    // a placeholder is a number or a price, not a Latin word
    const glued = /(?:^|[^\u0600-\u06FF])[وبلف]ـ?[A-Za-z]/;
    expect(arabic().filter((t) => glued.test(t.text.replace(/\{\w+\}/g, '0'))).map((t) => `${t.where} ${t.key ?? ''}: ${t.text.slice(0, 90)}`)).toEqual([]);
  });
  test('no "Latin word: …" heading in Arabic', () => {
    expect(hits(arabic(), /(?:^|\s)[A-Za-z][\w.]*:(?=\s)/)).toEqual([]);
  });
  test('every Arabic <title> starts with an Arabic letter', () => {
    const titles = [...CATALOGUE.filter((t) => t.lang === 'ar' && /^seo\.[a-zA-Z]+\.title$/.test(t.key ?? '')).map((t) => [t.key!, t.text]),
      ...AR_CONTENT.flatMap((f) => {
        const out: [string, string][] = [];
        const visit = (n: ts.Node) => { if (ts.isPropertyAssignment(n) && n.name.getText() === 'title' && literal(n.initializer)) out.push([rel(f), literal(n.initializer)!]); ts.forEachChild(n, visit); };
        visit(parse(f));
        return out;
      })];
    expect(titles.length).toBeGreaterThan(20);
    expect(titles.filter(([, s]) => ARABIC.test(s) && !ARABIC.test(firstLetter(s) ?? ''))).toEqual([]);
  });
});

// ---- 5. register ---------------------------------------------------------------------------------------------------

const OFFICE = /يُ?رجى|(?<![\u0621-\u064A])قم بـ?|لاحقًا|لاحقاً|صالحة? لمدة|يتولّ?ى|صناعة|إذا انطبقت|نُزُل/;

test('5. no office or literary MSA in Arabic outside Terms and Privacy', () => {
  expect(hits(arabic(), OFFICE, legal)).toEqual([]);
});

// ---- 6. the brand --------------------------------------------------------------------------------------------------

test('6. Arabic sentences say «شاورما»; Latin "Shawarma" only as the « · Shawarma» title suffix', () => {
  const bad = arabic().filter((t) => /Shawarma/.test(t.text.replace(/ · Shawarma$/, ''))).map((t) => `${t.where} ${t.key ?? ''}: ${t.text.slice(0, 70)}`);
  expect(bad).toEqual([]);
});

// ---- 7. static files -----------------------------------------------------------------------------------------------

test('7. the social image and the app manifest never say "song" or the old slogan', () => {
  const app = path.resolve(SRC, '..');
  for (const f of ['scripts/brand/og.html', 'public/manifest.webmanifest']) expect(readFileSync(path.join(app, f), 'utf8')).not.toMatch(/\bsongs?\b|Say what your/i);
});

// ---- 8. the legal pages keep the word list --------------------------------------------------------------------------

describe('8. Terms and Privacy', () => {
  test.each(['privacy.en', 'privacy.ar', 'terms.en', 'terms.ar'])('%s is checked by the rules above', (name) => {
    expect(ALL.some((t) => t.where.includes(`/landing/legal/${name}.tsx`))).toBe(true);
  });
  test('Privacy says the chat, never the assistant (only the Terms may)', () => {
    const privacy = ALL.filter((t) => t.where.includes('/landing/legal/privacy.'));
    expect(privacy.filter((t) => /\bassistant|(ال|لل|بال)مساعد(?!ة)/.test(t.text)).map((t) => t.text.slice(0, 90))).toEqual([]);
    expect(privacy.some((t) => t.lang === 'en' && /\bthe chat\b/.test(t.text))).toBe(true);
    expect(privacy.some((t) => t.lang === 'ar' && /الشات/.test(t.text))).toBe(true);
  });
});

// ---- 9. no host, no country of the servers, no address on anything public --------------------------------------------

describe('9. public words never say where our servers are or who hosts them', () => {
  const HOST = /\b(hosted|servers?|data cent(er|re)s?) (is |are )?(in|on|at) (europe|the eu|germany|the us|aws|azure)\b/i;
  /** An IPv4 address that is not this machine's own. */
  const ADDRESS = /(?<![\d.])(?!127\.|0\.0\.0\.0)\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}(?![\d.])/;
  const legalFiles = readdirSync(path.join(SRC, 'landing/legal')).map((f) => path.join(SRC, 'landing/legal', f));
  const publicDir = path.resolve(SRC, '../public');
  const staticFiles = [...readdirSync(publicDir).filter((f) => /\.(js|webmanifest)$/.test(f)).map((f) => path.join(publicDir, f))];
  // raw files, so one word in its own element (<strong>…</strong>) counts too
  const SURFACES = [...new Set([...legalFiles, ...APP_EN, ...APP_AR, ...EN_CONTENT, ...AR_CONTENT, path.join(SERVER, 'i18n/en.ts'), path.join(SERVER, 'i18n/ar.ts'), ...staticFiles])];
  test('the surfaces are really read', () => {
    expect(SURFACES.length).toBeGreaterThan(50);
  });
  test.each(SURFACES.map((f) => [rel(f), f]))('%s', (_name, file) => {
    const text = readFileSync(file, 'utf8');
    expect(text.match(HOST)?.[0]).toBeUndefined();
    expect(text.match(ADDRESS)?.[0]).toBeUndefined();
  });
});

// ---- 10. the feel card never claims likeness ------------------------------------

describe('10. "The feel": the product never says a track sounds like an artist, and the card has no place for a name', () => {
  /** A claim that the music is like someone's: in any of the product's own words, in either language. */
  const LIKENESS = /\bsounds?\s+(just\s+|a\s+lot\s+|exactly\s+)?like\b|\bin\s+the\s+style\s+of\b|\bstyle\s+of\s+\{|\binspired\s+by\b|\breminiscent\s+of\b|\bsimilar\s+to\b|\bjust\s+like\b|يشبه|شبيه|على\s+طريقة|على\s+ستايل|نفس\s+(صوت|ستايل|أسلوب)\s+(الفنان|فنان)/i;
  const feelWords = CATALOGUE.filter((t) => t.key?.startsWith('chat.feel.'));

  test('the card\'s fixed words are all there, in both languages', () => {
    for (const lang of ['en', 'ar'] as const) expect(feelWords.filter((t) => t.lang === lang).map((t) => t.key).sort()).toEqual([...FEEL_WORD_KEYS].sort());
  });
  test('the card\'s fixed words make no claim of likeness and take no name', () => {
    expect(feelWords.filter((t) => LIKENESS.test(t.text)).map((t) => `${t.lang} ${t.key}: ${t.text}`)).toEqual([]);
    // no placeholder at all: nothing a name could be put into
    expect(feelWords.filter((t) => /\{\w+\}/.test(t.text)).map((t) => `${t.lang} ${t.key}`)).toEqual([]);
    // the word "like" (and its Arabic twins) is not on the card in any sense
    expect(feelWords.filter((t) => (t.lang === 'en' ? /\blike\b/i : /(^|\s)(مثل|زي)(\s|$)/).test(t.text)).map((t) => `${t.lang} ${t.key}: ${t.text}`)).toEqual([]);
  });
  test('the card says what it is instead: a new melody, not a copy, and nothing uploaded', () => {
    const note = (lang: Lang) => byKey('chat.feel.note', lang)[0].text;
    expect(note('en')).toMatch(/new melody/i);
    expect(note('en')).toMatch(/not a copy/i);
    expect(note('en')).toMatch(/nothing was uploaded/i);
    expect(note('ar')).toMatch(/نغمة جديدة/);
    expect(note('ar')).toMatch(/مو نسخة/);
    expect(byKey('chat.feel.lead', 'en')[0].text).toMatch(/do not copy an artist/i);
  });
  test('nowhere in the product\'s words, the app\'s, the site\'s or the server\'s, is a track said to sound like an artist', () => {
    const SOUNDS_LIKE = /\bsounds?\s+(just\s+|a\s+lot\s+|exactly\s+)?like\s+(\{|an?\s+artist|your\s+favou?rite|the\s+artist|[A-Z][a-z]+\s+[A-Z])|يشبه\s+(\{|فنان|الفنان)/;
    expect(ALL.filter((t) => SOUNDS_LIKE.test(t.text)).map((t) => `${t.where} ${t.key ?? ''}: ${t.text.slice(0, 90)}`)).toEqual([]);
  });
});
