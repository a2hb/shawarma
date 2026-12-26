import { afterEach, expect, test } from 'vitest';
import { setLang } from '../i18n';
import { usd } from './proPrices';

afterEach(() => setLang('en'));

test('prices read "$12" in English and in Arabic (not "12 US$"), with Western digits', () => {
  for (const l of ['en', 'ar'] as const) {
    setLang(l);
    expect(usd(12)).toBe('$12');
    expect(usd(120)).toBe('$120');
    expect(usd(9.99)).toBe('$9.99');
    expect(usd(1200)).toBe('$1,200');
  }
});
