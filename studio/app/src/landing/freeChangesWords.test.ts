// What is free, said one way everywhere: 5 free changes a WEEK, renewed every Monday. The home page's price line,
// the card after the first track (landing/tryBox.ts), the pricing page, the Suno and Udio pages, the FAQ, the first
// screen, the chat's counter and limit card and the welcome mail must give the same number and say the week, in
// English and Arabic. Nothing may say or imply "once" any more: a sentence that gives the number of free changes
// without the week reads as "once ever", so it fails too.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, test } from 'vitest';
import { renderPage } from '../seo/render';
import { ALL_PUBLIC_ROUTES } from '../seo/routes';
import { loadLang, setLang, t } from '../i18n';
import { FREE_TRIAL_REPLIES } from './faq';
import { FREE_CHANGES } from './tryBox';

const here = path.dirname(fileURLToPath(import.meta.url));
const template = fs.readFileSync(path.resolve(here, '../../site/index.html'), 'utf8');
const BASE = 'https://shawarma.example';
const page = (p: string) => renderPage(template, ALL_PUBLIC_ROUTES.find((r) => r.path === p)!, BASE).replace(/<!-- -->/g, '').replace(/&nbsp;| /g, ' ');
const text = (html: string) => html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

afterAll(() => setLang('en'));

test('the card after the first track and the pages count the same free changes', () => {
  expect(FREE_CHANGES).toBe(FREE_TRIAL_REPLIES);
});

describe('English', () => {
  test('the home price line, the pricing page, the Suno and Udio pages and the keep card say the same number, every week', () => {
    const n = FREE_TRIAL_REPLIES;
    expect(text(page('/'))).toContain(`Make and share tracks free, with ${n} changes in the chat every week. No card.`);
    const pricing = text(page('/pricing'));
    expect(pricing).toContain(`${n} free changes in the chat every week.`);
    expect(pricing).toContain(`${n} changes in the chat every week`);
    expect(pricing).toContain(`200 MB of files and ${n} changes in the chat every week.`);
    const suno = text(page('/suno-alternative'));
    expect(suno).toContain(`${n} free changes a week, then Pro at`);
    expect(suno).toContain(`You get ${n} free changes in the chat every week.`);
    expect(suno).toContain(`with ${n} free changes in the chat every week`);
    setLang('en');
    expect(t('site.box.keepFree', { changes: FREE_CHANGES, projects: 3 })).toBe(`Free: this track saved, ${n} changes a week, 3 projects.`);
    expect(t('site.box.usedLine', { changes: FREE_CHANGES })).toBe(`Keep your track to change it more. You get ${n} free changes a week.`);
    // the sign-up sheet's yes-tick (MAIL_CONSENT_VERSION goes with these words), the first screen, the chat's counter
    expect(t('site.keep.mailLine')).toBe('A link to play it, a note when your free changes are back, and one idea a week. Stop any time.');
    expect(t('account.billing.freeAll', { count: n })).toBe(`You have ${n} free changes this week.`);
    expect(t('account.billing.freeLeft', { left: 3, count: n })).toBe(`3 of ${n} free changes left this week.`);
    expect(t('account.billing.freeUsed', { count: n })).toBe(`You've used your ${n} free changes for this week.`);
  });
});

describe('Arabic', () => {
  test('the same pages and cards say the same number, every week', async () => {
    const n = FREE_TRIAL_REPLIES;
    expect(text(page('/ar'))).toContain(`ومعك ${n} تعديلات في الشات كل أسبوع`);
    const pricing = text(page('/ar/pricing'));
    expect(pricing).toContain(`ومعك ${n} تعديلات مجانية في الشات كل أسبوع`);
    expect(pricing).toContain(`${n} تعديلات في الشات كل أسبوع`);
    expect(text(page('/ar/suno-alternative'))).toContain(`${n} تعديلات مجانية كل أسبوع`);
    expect(text(page('/ar/suno-alternative'))).toContain(`${n} تعديلات مجانية في الشات كل أسبوع`);
    await loadLang('ar');
    setLang('ar');
    expect(t('site.box.keepFree', { changes: FREE_CHANGES, projects: 3 })).toContain(`${n} تعديلات كل أسبوع`);
    expect(t('site.box.usedLine', { changes: FREE_CHANGES })).toContain(`${n} تعديلات ببلاش كل أسبوع`);
    expect(t('site.keep.mailLine')).toContain('إذا رجعت تعديلاتك المجانية');
    expect(t('account.billing.freeAll', { count: n })).toBe(`عندك ${n} تعديلات مجانية هالأسبوع.`);
    expect(t('account.billing.freeLeft', { left: 0, count: n })).toBe(`باقي لك 0 من ${n} تعديلات مجانية هالأسبوع.`);
    setLang('en');
  });
});

// A sentence that gives the number of Free's changes: "5 changes", "{replies} free changes", "{left} of {count} free
// changes" (in the word files the number is a placeholder). Each one must say the week in the same sentence.
// Not Free's weekly changes, so not checked: the 1 change with no account on the home page ("1 free change"), Pro's
// and Studio's "about N changes in the chat a month", the top-up packs, and what one reply did ("3 changes").
const NUMBER = String.raw`(?:\b${FREE_TRIAL_REPLIES}|\{replies\}|\{changes\}|\{count\}|\{total\})`;
const GIVES = new RegExp(String.raw`${NUMBER} (?:new )?(?:free (?:chat )?changes?|chat changes|changes? in the chat)\b|\bfree changes? (?:in the chat )?left\b`, 'i');
const GIVES_AR = new RegExp(String.raw`${NUMBER} (?:تعديلات|تعديل) (?:مجاني|ببلاش|في الشات)|تعديلاتك المجانية الـ`);
const WEEK = /\bweek\b|\bMonday\b|\{weekday\}/i;
const WEEK_AR = /أسبوع|الاثنين|\{weekday\}/;
const NOT_FREE = /\ba month\b|\bmonthly\b/i;
const NOT_FREE_AR = /بالشهر|كل شهر|شهري|لليوم/;
// "once" about the free changes, in any order, in one sentence
const ONCE = /(free changes?|free replies|changes in the chat)[^.!?]{0,60}\bonce\b|\bonce\b[^.!?]{0,60}(free changes?|free replies)|\bone[- ]time\b[^.!?]{0,40}(changes?|replies)/i;
const ONCE_AR = /تعديلات[^.!؟]{0,60}(مرة وحدة|مرّة وحدة|مرة واحدة)|(مرة وحدة|مرّة وحدة|مرة واحدة)[^.!؟]{0,60}تعديلات (مجانية|ببلاش)/;

const sentences = (s: string) => s.split(/(?<=[.!?؟])\s+|\s*[|·]\s*/);
/** The sentences of `s` that give Free's number of changes without the week, or say "once" about them. */
function wrong(s: string): string[] {
  return sentences(s).filter((x) => {
    if (ONCE.test(x) || ONCE_AR.test(x)) return true;
    if (GIVES.test(x) && !NOT_FREE.test(x) && !WEEK.test(x)) return true;
    return GIVES_AR.test(x) && !NOT_FREE_AR.test(x) && !NOT_FREE.test(x) && !WEEK_AR.test(x);
  });
}

test('the rule itself: the week is required, "once" is refused, other numbers are left alone', () => {
  expect(wrong('You get 5 free changes in the chat to try it.')).toHaveLength(1);
  expect(wrong('5 changes in the chat to try it, once')).toHaveLength(1);
  expect(wrong('{left} of {count} free changes in the chat left.')).toHaveLength(1);
  expect(wrong('ومعك 5 تعديلات في الشات تجرّبها.')).toHaveLength(1);
  expect(wrong('{replies} تعديلات في الشات للتجربة، مرة وحدة')).toHaveLength(1);
  expect(wrong('You get 5 free changes in the chat every week. No card.')).toEqual([]);
  expect(wrong('3 of 5 free changes left this week.')).toEqual([]);
  expect(wrong('5 new free changes come on Monday, November 16.')).toEqual([]);
  expect(wrong('باقي لك 0 من 5 تعديلات مجانية هالأسبوع.')).toEqual([]);
  expect(wrong('About {changes} changes in the chat a month')).toEqual([]);
  expect(wrong('Change it · 1 free change')).toEqual([]);
});

test('every public page that gives the number of free changes says the week, and none says "once"', () => {
  const bad = ALL_PUBLIC_ROUTES.flatMap((r) => wrong(text(page(r.path))).map((x) => `${r.path}: ${x.trim().slice(0, 160)}`));
  expect(bad).toEqual([]);
}, 60_000);

test('every string of the app, the server and the mails does the same', () => {
  const dirs = [path.resolve(here, '../i18n/en'), path.resolve(here, '../i18n/ar'), path.resolve(here, '../../../../server/src/i18n')];
  const files = dirs.flatMap((d) => fs.readdirSync(d).filter((x) => x.endsWith('.ts') && !x.endsWith('.test.ts')).map((f) => path.join(d, f)));
  // the pages' own word files (the FAQ, the Suno and Udio page) and the server's refusals
  files.push(...['faq.en.ts', 'faq.ar.ts', 'made/suno-alternative.ts', 'made/ar/suno-alternative.ts'].map((f) => path.resolve(here, f)));
  files.push(path.resolve(here, '../developer/apiReference.ts'), path.resolve(here, '../../../../server/src/billing/allowance.ts'));
  const bad: string[] = [];
  for (const f of files) {
    fs.readFileSync(f, 'utf8').replace(/\$\{FREE_TRIAL_REPLIES\}|\$\{FREE_TASTE\.replies\}/g, String(FREE_TRIAL_REPLIES)).split('\n').forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;   // a comment, not words people read
      // each quoted string of the line by itself (a plural entry has several)
      const strings = line.match(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g) ?? [];
      if (strings.some((q) => wrong(q.slice(1, -1)).length)) bad.push(`${path.basename(f)}:${i + 1}`);
    });
  }
  expect(bad).toEqual([]);
});
