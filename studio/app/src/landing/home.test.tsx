// The home page as the server writes it (Landing.tsx): complete without a script, for search engines, AI readers and a slow
// phone; the controls are real ones. What moves is in browsers: e2e-hosted/homeOrb.spec.ts.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadLang, setLang, type Lang } from '../i18n';
import { SiteContext } from './site';
import { boxStyles, FIRST_IDEAS } from './homeScrollLogic';
import { Landing } from './Landing';
import { SongBox } from './SongBox';

beforeAll(async () => { await loadLang('ar'); });
afterEach(() => setLang('en'));
const page = (l: Lang, props: Partial<Parameters<typeof Landing>[0]> = {}) => { setLang(l); return renderToStaticMarkup(<Landing signInHref="/auth/google" {...props} />); };
const between = (html: string, a: string, b: string) => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a)));

describe.each(['en', 'ar'] as const)('the home page (%s)', (l) => {
  test('the headline and who it is for; the box before the orb', () => {
    const html = page(l);
    expect(html).toContain(l === 'en' ? 'Music from one sentence.</h1>' : 'اكتب جملة، يطلع لك لحن.</h1>');
    const line = /<p class="hm-lede">([^<]+)<\/p>/.exec(html)![1];
    for (const w of l === 'en' ? ['game', 'game night', 'video', '10'] : ['لعبتك', 'سهرة', 'فيديو', '10']) expect(line).toContain(w);
    expect(html.indexOf('data-try=')).toBeLessThan(html.indexOf('data-orb='));
  });
  test('the levels are a real radio group; the orb\'s play is a button; the handle is not in the way of either', () => {
    const html = page(l);
    const levels = between(html, 'data-orb-levels', '</fieldset>');
    expect(html).toMatch(/<fieldset[^>]*role="radiogroup"[^>]*data-orb-levels/);
    expect(levels.match(/<input type="radio"[^>]* name="orb-level"/g)).toHaveLength(3);
    expect(levels.match(/checked=""/g)).toHaveLength(1);
    expect(levels).toContain('<legend');
    expect(html).toMatch(/<button type="button"[^>]*data-orb-go[^>]*aria-label="[^"]+"/);
    expect(html).toMatch(/<span[^>]*data-orb-grip[^>]*aria-hidden="true"/);
  });
  test('three jobs, each with its sounds, what is free, and a real page', () => {
    const doors = between(page(l), 'class="hm-doors"', 'data-code');
    expect(doors.match(/<article/g)).toHaveLength(3);
    expect(doors.match(/data-sting="(win|lose|pickup|levelup)"/g)).toHaveLength(4);
    expect(doors.match(/data-listen="\/learn-audio\/[^"]+"/g)).toHaveLength(6);
    const p = l === 'en' ? '' : '/ar';
    for (const to of ['/make/game-music', '/table', '/make/video-background-music']) expect(doors).toContain(`href="${p}${to}"`);
  });
  test('each part of the code has a ring, a name and a line, tied together', () => {
    const code = between(page(l), 'data-code', 'id="hm-hear"');
    for (const part of ['drums', 'bass', 'keys', 'melody']) {
      expect(code).toContain(`data-line="${part}"`);
      expect(code).toMatch(new RegExp(`<button type="button"[^>]*data-code-part="${part}"[^>]*aria-pressed="false"`));
      expect(code).toContain(`data-part="${part}"`);
    }
    expect(code.match(/data-swap="\d"/g)).toHaveLength(3);
  });
  test('what readers were told before is still in the page: Claude\'s address and steps, 12 tracks, the price, five questions', () => {
    const html = page(l);
    expect(html).toContain('/mcp');
    expect(between(html, 'id="hm-claude"', '</ol>').match(/<li/g)).toHaveLength(3);
    expect(html.match(/data-mine-id="(?!orb)/g)).toHaveLength(12);
    expect(html).toContain('data-price="month"');
    expect(between(html, 'id="faq"', '</dl>').match(/<dt>/g)).toHaveLength(5);
  });
  test('the ten 10-second chips and the second list of tracks are gone', () => {
    const html = page(l);
    expect(html).not.toContain('data-listen-seconds="10"');
    expect(html).not.toContain('data-hero-play');
  });
  test('today\'s track is in the page, hidden until there is one; a track for someone goes through /open', () => {
    const html = page(l);
    expect(html).toMatch(/<p[^>]*data-start-today="true" hidden=""/);
    expect(html).toMatch(/href="(\/ar)?\/open\?someone=1" data-start-card="someone"/);
  });
  test('sign in: the header\'s link works without a script and opens the sheet with one; the account row stays for app browsers', () => {
    const html = page(l);
    expect(between(html, '<header', '</header>')).toMatch(/<a class="ld-pill" href="\/auth\/google" data-signin-sheet="">/);
    expect(html).toMatch(/class="ld-pill ld-pill-line ld-email" data-email-signin=""/);
    expect(page(l, { error: 'X went wrong' })).toMatch(/<p class="ld-error" role="alert">X went wrong/);
  });
});

test('three ideas and More in one row; the rest behind it; Arabic leads with the Arabic sound', () => {
  expect(FIRST_IDEAS).toBe(3);
  expect(boxStyles('en').map((s) => s.id)).toEqual(['game', 'tavern', 'lofi', 'maqsum', 'house']);
  expect(boxStyles('ar').map((s) => s.id)).toEqual(['maqsum', 'game', 'lofi', 'tavern', 'house']);
  const html = renderToStaticMarkup(<SongBox styles={boxStyles('en')} />);
  const row = between(html, 'class="hm-ideas"', '<details');
  expect([...row.matchAll(/data-style="(\w+)"/g)].map((m) => m[1])).toEqual(['game', 'tavern', 'lofi']);
  const more = between(html, '<details', '</details>');
  expect(more).toContain('<summary');
  expect([...more.matchAll(/data-style="(\w+)"/g)].map((m) => m[1])).toEqual(['maqsum', 'house']);
  expect(more).toContain('data-try-chip="surprise"');
});

test('coming soon: the notify form, no box and no way to sign in; the orb still plays', () => {
  const html = renderToStaticMarkup(<SiteContext.Provider value={{ comingSoon: true, signInHref: '/auth/google', path: '/' }}><Landing signInHref="/auth/google" comingSoon /></SiteContext.Provider>);
  expect(html).toContain('action="/interest"');
  expect(html).not.toContain('data-try=');
  expect(html).not.toContain('/auth/google');
  expect(html).not.toContain('data-mine=');
  expect(html).toContain('data-orb-go');
});
