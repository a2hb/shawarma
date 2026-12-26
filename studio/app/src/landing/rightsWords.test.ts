// The rule on where a track may be used has ONE source (shared/rights.ts). Every page, the Terms, the app, the API guide,
// the agent tools and the credits files take their words from it; no file states a rule of its own.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, expect, test } from 'vitest';
import { creditsText, LEGAL_VERSIONS, packPlan, RIGHTS_AGENT, RIGHTS_ANSWER, RIGHTS_BRIEF, RIGHTS_KEPT, RIGHTS_SHORT, RIGHTS_TERMS, RIGHTS_TIERS } from '@shawarma/shared';
import { loadLang, setLang, t } from '../i18n';
import { developersFaqFor } from './developersFaq';
import { faqFor, pricingFaqFor } from './faq';
import { OWN_IT } from './made/types';
import { OWN_IT_AR } from './made/ar/own';
import { Pricing } from './Pricing';
import { Terms } from './Terms';

beforeAll(() => loadLang('ar'));
afterEach(() => setLang('en'));
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const read = (f: string) => readFileSync(path.join(REPO, f), 'utf8');
const plain = (html: string) => html.replace(/&#x27;/g, "'").replace(/&amp;/g, '&');

/** Every source file a visitor, an agent or a customer reads words from (tests and the source itself left out). */
const files = (dir: string): string[] => readdirSync(path.join(REPO, dir)).flatMap((n) => {
  const f = `${dir}/${n}`;
  if (statSync(path.join(REPO, f)).isDirectory()) return n === 'node_modules' || n === 'dist' ? [] : files(f);
  return /\.(ts|tsx|md|mjs)$/.test(n) && !/\.test\.tsx?$/.test(n) && f !== 'studio/shared/src/rights.ts' ? [f] : [];
});

// a plan's name (or a price) beside a use in one sentence, written by hand: only rights.ts may say that
const USE_EN = /\b(client work|work (you do )?for clients|personal use|social videos|earn(s|ing)? money|commercial(ly)?)\b/i;
const PLAN_EN = /\b(Free|Pro|Studio|plan)\b/;
const USE_AR = /شغل العملاء|تنفذها لعملائك|الاستخدام الشخصي|فيديوهات السوشال|تحقق لك دخل/;
const PLAN_AR = /باقة|المجاني|\bPro\b|\bStudio\b/;

test('no page, tool or guide states the rule in words of its own', () => {
  const bad: string[] = [];
  // the one place outside the app's sources that repeats it is docs/API.md, checked below
  for (const f of [...files('studio/app/src'), ...files('studio/shared/src'), ...files('server/src')]) {
    for (const [i, line] of read(f).split('\n').entries()) {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue;
      for (const s of line.split(/(?<=[.?!])\s/)) {
        if ((USE_EN.test(s) && PLAN_EN.test(s)) || (USE_AR.test(s) && PLAN_AR.test(s))) bad.push(`${f}:${i + 1} ${s.trim().slice(0, 160)}`);
      }
    }
  }
  expect(bad).toEqual([]);
});

test('the old, contradicting rules are gone everywhere', () => {
  const OLD = /games, apps,? and (client work|work you do)|can use it in your videos and games|For personal use and social videos|Free and Pro:|الألعاب والتطبيقات وشغل العملاء|تقدر تستخدمه في فيديوهاتك وألعابك/;
  for (const f of [...files('studio/app/src'), ...files('studio/shared/src'), ...files('server/src'), 'docs/API.md']) {
    expect(OLD.test(read(f)), f).toBe(false);
  }
});

test('the Terms say each plan\'s rule, what stays yours after a change, and the credit line; in English and Arabic, under a new date', () => {
  for (const l of ['en', 'ar'] as const) {
    setLang(l);
    const html = plain(renderToStaticMarkup(createElement(Terms)));
    for (const tier of RIGHTS_TIERS) expect(html, `${l} ${tier}`).toContain(`<strong>${RIGHTS_TERMS[tier][l].label}</strong> ${RIGHTS_TERMS[tier][l].text}`);
    expect(html).toContain(RIGHTS_KEPT[l]);
    expect(RIGHTS_TERMS.free[l].text).toContain('Music: made with shawarma.example');
  }
  expect(LEGAL_VERSIONS.terms >= '2026-12-23').toBe(true);
});

test('the rule only widens: what each plan and the one-time payment allowed before is still in its line', () => {
  const T = RIGHTS_TERMS;
  expect(T.free.en.text).toContain('personal use, videos you post on social media and video sites, including ones that earn money there');
  expect(T.pro.en.text).toMatch(/^everything Free allows/);
  expect(T.studio.en.text).toMatch(/^everything Pro allows, in any game or app, .*clients/);
  expect(T.track.en.text).toMatch(/^everything Free allows/);
  expect(T.track.en.text).toContain('for that track and its later versions, for good');
});

test('the questions, /pricing, the app, the agents and the credits file take the rule from the source', () => {
  expect(OWN_IT).toBe(RIGHTS_ANSWER.en);
  expect(OWN_IT_AR).toBe(RIGHTS_ANSWER.ar);
  for (const l of ['en', 'ar'] as const) {
    setLang(l);
    expect(faqFor(l).some((f) => f.a.includes(RIGHTS_BRIEF[l])), l).toBe(true);
    expect(developersFaqFor(l).some((f) => f.a.includes(RIGHTS_ANSWER[l])), l).toBe(true);
    expect(pricingFaqFor(l).some((f) => f.a.includes(RIGHTS_SHORT.studio[l])), l).toBe(true);
    const pricing = plain(renderToStaticMarkup(createElement(Pricing)));
    for (const tier of ['free', 'pro', 'studio'] as const) expect(pricing, `${l} ${tier}`).toContain(RIGHTS_SHORT[tier][l]);
    expect(t('account.take.right')).toContain(RIGHTS_SHORT.track[l]);
    expect(t('account.upgrade.studioFeatures', { changes: 1 })).toContain(RIGHTS_SHORT.studio[l]);
  }
  expect(RIGHTS_AGENT).toContain(RIGHTS_ANSWER.en);
  expect(read('server/src/agentApi/doors.ts')).toContain('${RIGHTS_AGENT}');
  expect(read('server/src/agentApi/guide.ts')).toMatch(/^\s+RIGHTS_AGENT,$/m);
  expect(read('docs/API.md')).toContain(RIGHTS_ANSWER.en);
  const credits = creditsText({ track: 'x', termsUrl: 'https://example.test/terms', credits: [], files: packPlan('s("bd")', 'x').files, loop: { startCycle: 0, cycles: 4, section: null }, midi: null });
  expect(credits).toContain('Pro covers your own games, apps and other projects, also ones that earn money.');
});
