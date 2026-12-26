import { describe, expect, it } from 'vitest';
import { format, formatDate, formatNumber, LOCALES, langRedirect, localePath, placeholders, preferredLang, savedLang, splitLangPath } from './i18n';

describe('i18n engine', () => {
  it('fills placeholders, with numbers through Intl', () => {
    expect(format('en', 'Hi {name}, {n} left', { name: 'Sam', n: 1200 })).toBe('Hi Sam, 1,200 left');
    expect(format('ar', '{n}', { n: 1200 })).toBe('1,200');
    expect(format('en', 'keeps {unknown}')).toBe('keeps {unknown}');
  });
  it('chooses plural forms (six in Arabic)', () => {
    const ar = { zero: 'z', one: 'o', two: 't', few: 'f', many: 'm', other: 'x {count}' };
    expect([0, 1, 2, 3, 11, 100].map((count) => format('ar', ar, { count }))).toEqual(['z', 'o', 't', 'f', 'm', 'x 100']);
    expect(format('en', { one: '{count} track', other: '{count} tracks' }, { count: 1 })).toBe('1 track');
    expect(format('en', { one: '{count} track', other: '{count} tracks' }, { count: 3 })).toBe('3 tracks');
  });
  it('writes Western digits in Arabic', () => {
    expect(formatNumber('ar', 1234567.5)).toBe('1,234,567.5');
  });
  // Safari's ICU gives ar-SA the Umm al-Qura (Hijri) calendar by default; Node's gives Gregorian, so the calendar must be
  // written in the locale itself (the Intl.Locale check fails without it here too, whatever ICU Node has)
  it('dates are Gregorian in Arabic, as in the emails and invites', () => {
    expect(new Intl.Locale(LOCALES.ar).calendar).toBe('gregory');
    expect(new Intl.DateTimeFormat(LOCALES.ar).resolvedOptions().calendar).toBe('gregory');
    expect(new Intl.DateTimeFormat(LOCALES.ar).resolvedOptions().numberingSystem).toBe('latn');
    expect(formatDate('ar', new Date('2026-11-16T12:00:00Z'), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })).toMatch(/16 نوفمبر،? 2026/);
  });
  it('lists placeholders', () => {
    expect(placeholders({ one: '{count} x', other: '{count} {name}' })).toEqual(['count', 'name']);
  });
  it('reads the preferred language from Accept-Language and navigator.languages', () => {
    expect(preferredLang('ar-SA,ar;q=0.9,en;q=0.8')).toBe('ar');
    expect(preferredLang('en-US,en;q=0.9,ar;q=0.8')).toBe('en');
    expect(preferredLang('fr;q=1, ar;q=0.5')).toBe('ar');
    expect(preferredLang('de')).toBe('en');
    expect(preferredLang(['ar-AE', 'en'])).toBe('ar');
    expect(preferredLang(undefined)).toBe('en');
  });
  it('splits and builds language paths', () => {
    expect(splitLangPath('/ar')).toEqual({ lang: 'ar', path: '/' });
    expect(splitLangPath('/ar/learn/tutorial')).toEqual({ lang: 'ar', path: '/learn/tutorial' });
    expect(splitLangPath('/arcade')).toEqual({ lang: 'en', path: '/arcade' });
    expect(localePath('ar', '/')).toBe('/ar');
    expect(localePath('ar', '/pricing')).toBe('/ar/pricing');
    expect(localePath('ar', '/ar/pricing')).toBe('/ar/pricing');
    expect(localePath('en', '/ar/pricing')).toBe('/pricing');
    expect(localePath('ar', '/auth/google')).toBe('/auth/google');
    expect(localePath('ar', 'https://x.example/a')).toBe('https://x.example/a');
  });
  it('redirects: saved choice wins, an Arabic browser goes to /ar, an English browser stays on /ar links', () => {
    expect(langRedirect('/pricing', null, 'ar')).toBe('/ar/pricing');
    expect(langRedirect('/pricing', null, 'en')).toBeNull();
    expect(langRedirect('/ar/pricing', null, 'en')).toBeNull();
    expect(langRedirect('/ar/pricing', 'en', 'ar')).toBe('/pricing');
    expect(langRedirect('/', 'ar', 'en')).toBe('/ar');
    expect(langRedirect('/ar', 'ar', 'en')).toBeNull();
  });
  it('reads the saved choice from a Cookie header', () => {
    expect(savedLang('a=1; lang=ar')).toBe('ar');
    expect(savedLang('lang=fr')).toBeNull();
    expect(savedLang(undefined)).toBeNull();
    // a badly encoded value is no choice, not an error (it would fail every page and every API answer)
    expect(savedLang('lang=%E0%A4%A')).toBeNull();
    expect(savedLang('lang=%E0%A4%A; lang=ar')).toBe('ar');
  });
});

describe('langRedirect never leaves the site', () => {
  it('a path that starts with // or /\\ is another origin to the browser: no redirect', () => {
    expect(langRedirect('//evil.com/x', null, 'ar')).toBeNull();
    expect(langRedirect('/ar//evil.com/y', 'en', 'en')).toBeNull();
    expect(langRedirect('/\\evil.com/x', null, 'ar')).toBeNull();
    expect(langRedirect('/ar/\\evil.com/x', 'en', 'en')).toBeNull();
  });
});
