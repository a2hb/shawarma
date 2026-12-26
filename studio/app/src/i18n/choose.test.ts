// The browser's language choice must agree with the server's (appStatic.ts langRedirectFor reads only the cookie):
// when they disagree, the server sends /ar to / and the page sends / back to /ar, for ever.
import { describe, expect, it } from 'vitest';
import { langRedirect, preferredLang, savedLang } from '@shawarma/shared';
import { otherLangHref, redirectTarget, savedChoice } from './choose';

/** A document with only a cookie jar of one cookie per name, as a browser keeps it. */
function fakeDoc(initial = '') {
  const jar = new Map<string, string>();
  for (const part of initial.split(';')) { const [k, v] = part.trim().split('='); if (k) jar.set(k, v ?? ''); }
  return {
    get cookie() { return [...jar].map(([k, v]) => `${k}=${v}`).join('; '); },
    set cookie(s: string) { const [kv] = s.split(';'); const [k, v] = kv.trim().split('='); jar.set(k, v); },
  } as unknown as Document;
}
function fakeStorage(initial: Record<string, string> = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
}

/** Follows the redirects of server and page, as a browser would; the addresses visited, or a loop. */
function visit(path: string, doc: Document, storage: ReturnType<typeof fakeStorage>, acceptLanguage: string): string[] {
  const seen = [path];
  for (let i = 0; i < 6; i++) {
    const server = langRedirect(path, savedLang(doc.cookie), preferredLang(acceptLanguage));
    const next = server ?? redirectTarget({ pathname: path, search: '', hash: '' }, savedChoice(doc, storage), [acceptLanguage]);
    if (next === null) return seen;
    path = next;
    seen.push(path);
  }
  throw new Error(`redirect loop: ${seen.join(' -> ')}`);
}

describe('the language choice in the browser and on the server', () => {
  it('ends on one page when the stored choice outlived its cookie (Safari keeps script cookies 7 days)', () => {
    const doc = fakeDoc();
    const storage = fakeStorage({ 'shawarma.lang': 'en' });
    expect(visit('/', doc, storage, 'ar')).toEqual(['/', '/ar', '/']);
    expect(savedLang(doc.cookie)).toBe('en');
    expect(visit('/', doc, storage, 'ar')).toEqual(['/']);
  });

  it('follows the cookie when the cookie and the stored choice disagree', () => {
    const doc = fakeDoc('lang=en');
    const storage = fakeStorage({ 'shawarma.lang': 'ar' });
    expect(visit('/', doc, storage, 'ar')).toEqual(['/']);
    expect(visit('/ar/pricing', doc, storage, 'ar')).toEqual(['/ar/pricing', '/pricing']);
    expect(storage.getItem('shawarma.lang')).toBe('en');
  });

  it('moves an Arabic browser without a choice once, and leaves an English browser on an /ar link', () => {
    expect(visit('/pricing', fakeDoc(), fakeStorage(), 'ar-SA,ar;q=0.9')).toEqual(['/pricing', '/ar/pricing']);
    expect(visit('/ar/pricing', fakeDoc(), fakeStorage(), 'en-US,en;q=0.9')).toEqual(['/ar/pricing']);
    expect(visit('/', fakeDoc(), fakeStorage(), '')).toEqual(['/']);
  });
});

describe('the page never moves to another site', () => {
  const loc = (pathname: string, search = '', hash = '') => ({ pathname, search, hash });
  it('an Arabic browser on //evil.com/x, or a saved English choice on /ar//evil.com/y, stays', () => {
    expect(redirectTarget(loc('//evil.com/x', '?q=1'), null, ['ar-SA'])).toBeNull();
    expect(redirectTarget(loc('/ar//evil.com/y'), 'en', ['en-US'])).toBeNull();
    expect(redirectTarget(loc('/\\evil.com/x'), null, ['ar-SA'])).toBeNull();
    expect(redirectTarget(loc('/ar/\\evil.com/x'), 'en', ['en-US'])).toBeNull();
  });
  it('the switcher link of such a page goes to the home page of the language, never another site', () => {
    expect(otherLangHref('ar', loc('//evil.com/x', '?q=1'))).toBe('/ar');
    expect(otherLangHref('en', loc('/ar//evil.com/y'))).toBe('/');
    expect(otherLangHref('en', loc('/ar/\\evil.com/y'))).toBe('/');
  });
  it('ordinary pages still move', () => {
    expect(redirectTarget(loc('/pricing', '?a=1', '#b'), null, ['ar-SA'])).toBe('/ar/pricing?a=1#b');
    expect(otherLangHref('ar', loc('/pricing', '?a=1'))).toBe('/ar/pricing?a=1');
  });
});
