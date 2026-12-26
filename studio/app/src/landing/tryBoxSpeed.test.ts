// The site's speed words follow what was measured. The first track of the home page's box is another path. "Right
// away", "instantly" and "15 seconds" stay unbacked. Measured again on the better model: ready in 7.4 s (middle),
// 9.7 s (nine of ten).
import { expect, test } from 'vitest';
import { site as en } from '../i18n/en/site';
import { site as ar } from '../i18n/ar/site';

const FIRST_TRACK_KEYS = ['site.home.promise', 'site.box.makingHint'] as const;

test('the first track: about 10 seconds, the same number in every place, in English and Arabic', () => {
  for (const k of FIRST_TRACK_KEYS) {
    expect(en[k], k).toMatch(/about 10\s?seconds/i);
    expect(ar[k], k).toMatch(/حوالي 10\s?ثواني/);
    expect(en[k], k).not.toMatch(/15 seconds|right away|instantly|under a minute/i);
    expect(ar[k], k).not.toMatch(/15|على طول|فورًا|أقل من دقيقة/);
  }
});

test('a change in the chat: no time promise the measured times do not back', () => {
  for (const k of ['site.home.codeText', 'site.home.codeAsks'] as const) {
    expect(en[k], k).not.toMatch(/seconds|right away|instantly|minute/i);
    expect(ar[k], k).not.toMatch(/ثانية|ثواني|على طول|فورًا|دقيقة/);
  }
});
