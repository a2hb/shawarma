// There is no Keep to tap after a change, and no review to cancel. No public page, markdown twin, llms file or mail
// may say otherwise.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, expect, test } from 'vitest';
import { renderPage } from '../seo/render';
import { llmsFullTxt, llmsTxt, pageMarkdown } from '../seo/markdown';
import { ALL_PUBLIC_ROUTES } from '../seo/routes';
import { setLang } from '../i18n';
import { faqFor } from './faq';

const here = path.dirname(fileURLToPath(import.meta.url));
const template = fs.readFileSync(path.resolve(here, '../../site/index.html'), 'utf8');
const BASE = 'https://shawarma.example';
const text = (html: string) => html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;| /g, ' ').replace(/\s+/g, ' ');

// a change that waits for a yes: tapping Keep, "until you keep / say so / accept", keeping only what you like, a review to cancel
export const WAITS_EN = /\b(tap|press|click|hit) keep\b|until you (tap |press |click )?(keep|accept|say so|approve)|nothing (is kept|changes|is saved) until|keep (it |them |the ones |only )+(only )?(if |what |that )?you like|keeps? only what you like|cancel review|accept or reject (it|the change|each)/i;
export const WAITS_AR = /لا يتغيّر شيء حتى|إلا لما تضغط|إلا إذا ضغطت|ما ينحفظ شي إلا|بس إذا عجبك|بس اللي يعجبك|بس باللي يعجبك|وخلّ اللي يعجبك|إلغاء المراجعة/;
const bad = (s: string) => WAITS_EN.test(s) || WAITS_AR.test(s);

afterAll(() => setLang('en'));

test('the rule itself catches the old sentences', () => {
  for (const s of ['Nothing changes until you tap Keep, and every version is saved', 'Nothing is kept until you say so.', 'listen to it, and keep it only if you like it',
    'and keeps only what you like', 'you keep only what you like', 'and keep the ones you like.', 'ما يتغيّر شي إلا لما تضغط «خلّه»', 'وما ينحفظ شي إلا إذا قلت.', 'واحتفظ فيه بس إذا عجبك']) expect(bad(s), s).toBe(true);
  for (const s of ['Keep my track', 'Keep this track', 'Your track keeps playing', 'the changes you keep', 'To keep Pro, choose a plan']) expect(bad(s), s).toBe(false);
});

test('no public page, in English or Arabic, says a change waits for Keep', () => {
  expect(ALL_PUBLIC_ROUTES.filter((r) => bad(text(renderPage(template, r, BASE)))).map((r) => r.path)).toEqual([]);
}, 60_000);

test('nor do the markdown copies of the pages and the llms files', () => {
  expect(ALL_PUBLIC_ROUTES.filter((r) => { try { return bad(pageMarkdown(r, BASE)); } catch { return false; } }).map((r) => r.path)).toEqual([]);
  expect(bad(llmsTxt(BASE))).toBe(false);
  expect(bad(llmsFullTxt(BASE))).toBe(false);
}, 60_000);

test('nor do the app\'s strings and the server\'s (the mails)', () => {
  const dirs = [path.resolve(here, '../i18n/en'), path.resolve(here, '../i18n/ar'), path.resolve(here, '../../../../server/src/i18n'), path.resolve(here, '../../../../server/src/email')];
  const hits: string[] = [];
  for (const d of dirs) for (const f of fs.readdirSync(d).filter((x) => /\.tsx?$/.test(x) && !x.includes('.test.'))) {
    fs.readFileSync(path.join(d, f), 'utf8').split('\n').forEach((line, i) => { if (!/^\s*\/\//.test(line) && bad(line)) hits.push(`${path.basename(d)}/${f}:${i + 1}`); });
  }
  expect(hits).toEqual([]);
});

test('the Terms say the same, and carry the date of that sentence', async () => {
  const { LEGAL_VERSIONS } = await import('@shawarma/shared');
  expect(fs.readFileSync(path.resolve(here, 'legal/terms.en.tsx'), 'utf8')).toContain('A finished change is kept by itself; Undo brings the earlier version back, and every version is kept.');
  expect(fs.readFileSync(path.resolve(here, 'legal/terms.ar.tsx'), 'utf8')).toContain('التعديل المكتمل يُحفظ تلقائيًا');
  expect(LEGAL_VERSIONS.terms >= '2026-11-10').toBe(true);
});

test('the home question "What if I don\'t like a change?" says what happens now: kept by itself, Undo brings the earlier version back', () => {
  setLang('en');
  const en = faqFor().find((f) => /don.t like a change/.test(f.q))!;
  expect(en.a).toBe('Tap Undo. A finished change is kept by itself and plays; Undo brings the earlier version back. Every version is saved, so you can always go back.');
  setLang('ar');
  const ar = faqFor().find((f) => f.a.includes('تراجع'))!;
  expect(ar.a).toContain('ينحفظ لحاله');
  setLang('en');
});
