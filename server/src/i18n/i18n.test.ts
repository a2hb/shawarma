import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { placeholders, type Message } from '@shawarma/shared';
import { en } from './en';
import { ar } from './ar';
import { isUntranslated } from './untranslated';
import { t } from './index';

const texts = (m: Message) => (typeof m === 'string' ? [m] : Object.values(m).filter((v): v is string => typeof v === 'string'));

test('Arabic has the same keys as English, both ways', () => {
  expect(Object.keys(ar).sort()).toEqual(Object.keys(en).sort());
});

test('no empty values', () => {
  for (const cat of [en, ar] as Record<string, Message>[]) {
    for (const [key, m] of Object.entries(cat)) {
      expect(texts(m).length, key).toBeGreaterThan(0);
      for (const s of texts(m)) expect(s.trim(), key).not.toBe('');
      if (typeof m !== 'string') expect(m.other, key).toBeTruthy();
    }
  }
});

test('the same placeholders in both languages', () => {
  for (const key of Object.keys(en) as (keyof typeof en)[]) {
    // a plural message may leave {count} out of a form ("one track"), so compare the union over its forms
    expect(placeholders(ar[key]), key).toEqual(placeholders(en[key]));
  }
});

test('English never says "song" to people', () => {
  for (const [key, m] of Object.entries(en)) for (const s of texts(m)) expect(s.replace(/\{\w+\}/g, ''), key).not.toMatch(/\bsongs?\b/i);
});

test('the "back in a moment" page Caddy shows while the server restarts never says "song" either', () => {
  const caddy = readFileSync(new URL('../../../deploy/Caddyfile', import.meta.url), 'utf8');
  const page = caddy.slice(caddy.indexOf('respond <<HTML'), caddy.indexOf('HTML 503'));
  expect(page).toContain('<h1>Back in a moment</h1>');
  expect(page).not.toMatch(/\bsongs?\b/i);
});

test('lists the Arabic entries not translated yet', () => {
  const left = Object.entries(ar).filter(([, m]) => isUntranslated(m)).map(([k]) => k);
  if (left.length) console.info(`server catalogue: ${left.length} of ${Object.keys(en).length} Arabic entries are not translated yet`);
});

test.skipIf(!process.env.I18N_STRICT)('has every Arabic entry translated (I18N_STRICT=1)', () => {
  expect(Object.entries(ar).filter(([, m]) => isUntranslated(m)).map(([k]) => k)).toEqual([]);
});

test('Arabic never says «أغنية»', () => {
  // أغنية, أغنيتك, الأغنية, أغاني, أغانيك … (with or without the hamza)
  for (const [key, m] of Object.entries(ar)) for (const s of texts(m)) expect(s, key).not.toMatch(/[أا]غني|[أا]غان/);
});

test('t fills placeholders and plurals', () => {
  expect(t('en', 'error.auth.wrong', { count: 1 })).toBe('That code is wrong. 1 try left.');
  expect(t('en', 'error.auth.wrong', { count: 3 })).toBe('That code is wrong. 3 tries left.');
  expect(t('en', 'email.code.subject', { code: '123456' })).toBe('Your Shawarma code: 123456');
});
