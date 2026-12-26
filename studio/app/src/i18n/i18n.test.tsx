import { describe, expect, it } from 'vitest';
import { placeholders, type Message } from '@shawarma/shared';
import { en } from './en';
import { ar } from './ar';
import { isUntranslated } from './untranslated';
import { richText } from './rich';
import { renderToStaticMarkup } from 'react-dom/server';
import { appPath, href, registerCatalogue, setLang, t } from './index';

const keys = (o: object) => Object.keys(o).sort();
const forms = (m: Message) => (typeof m === 'string' ? [m] : Object.values(m) as string[]);

describe('catalogues', () => {
  it('have the same keys in English and Arabic', () => {
    expect(keys(ar).filter((k) => !(k in en))).toEqual([]);
    expect(keys(en).filter((k) => !(k in ar))).toEqual([]);
  });
  it('have no empty values', () => {
    for (const [cat, name] of [[en, 'en'], [ar, 'ar']] as const) {
      const empty = Object.entries(cat).filter(([, m]) => forms(m as Message).some((s) => !s.trim())).map(([k]) => `${name}:${k}`);
      expect(empty).toEqual([]);
    }
  });
  it('use the same placeholders and tags in both languages', () => {
    const tags = (m: Message) => [...new Set(forms(m).flatMap((s) => [...s.matchAll(/<(\w+)>/g)].map((x) => x[1])))].sort();
    const bad = Object.keys(en).filter((k) => {
      const a = (ar as Record<string, Message>)[k];
      const e = (en as Record<string, Message>)[k];
      return JSON.stringify(placeholders(a)) !== JSON.stringify(placeholders(e)) || JSON.stringify(tags(a)) !== JSON.stringify(tags(e));
    });
    expect(bad).toEqual([]);
  });
  it('give plurals an "other" form', () => {
    const bad = Object.entries({ ...en, ...ar }).filter(([, m]) => typeof m !== 'string' && !(m as { other?: string }).other).map(([k]) => k);
    expect(bad).toEqual([]);
  });
  it('lists the Arabic entries not translated yet', () => {
    const missing = Object.entries(ar).filter(([, m]) => isUntranslated(m)).map(([k]) => k);
    // Phase 3 translates them; until then every untranslated entry is a copy of its English
    for (const k of missing) expect((ar as Record<string, Message>)[k]).toEqual((en as Record<string, Message>)[k]);
    console.info(`Arabic: ${Object.keys(ar).length - missing.length} of ${Object.keys(ar).length} entries translated`);
  });
  it.skipIf(!process.env.I18N_STRICT)('has every Arabic entry translated (I18N_STRICT=1)', () => {
    expect(Object.entries(ar).filter(([, m]) => isUntranslated(m)).map(([k]) => k)).toEqual([]);
  });
  it('never says «أغنية» in Arabic (the word is «لحن»)', () => {
    // أغنية, أغنيتك, الأغنية, أغاني, أغانيك … (with or without the hamza)
    const bad = Object.entries(ar).filter(([, m]) => forms(m as Message).some((s) => /[أا]غني|[أا]غان/.test(s))).map(([k]) => k);
    expect(bad).toEqual([]);
  });
  it('never says "song" in English (the word is "track")', () => {
    const bad = Object.entries(en).filter(([, m]) => forms(m as Message).some((s) => /\bsongs?\b/i.test(s))).map(([k]) => k);
    expect(bad).toEqual([]);
  });
});

describe('runtime', () => {
  it('fills messages and links in the page language', () => {
    registerCatalogue('ar', ar);   // the browser loads it on demand (loadLang); the prerender registers it
    setLang('ar');
    expect(href('/pricing')).toBe('/ar/pricing');
    expect(href('/')).toBe('/ar');
    expect(t('common.loading')).toBe((ar as Record<string, Message>)['common.loading']);
    setLang('en');
    expect(href('/pricing')).toBe('/pricing');
    expect(t('common.loading')).toBe('Loading…');
    expect(appPath('/ar/learn')).toBe('/learn');
  });
  it('places elements in rich messages', () => {
    const html = renderToStaticMarkup(<>{richText('Read the <a>Terms</a>, {name}.', { a: (c) => <a href="/terms">{c}</a>, name: <b>Sam</b> })}</>);
    expect(html).toBe('Read the <a href="/terms">Terms</a>, <b>Sam</b>.');
  });
});
