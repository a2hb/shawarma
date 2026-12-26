// The daily track's "Make your own from this": /?ask=<words> fills the home page's box (signed out).
import { expect, test } from 'vitest';
import { arabicAskParam, askParam, prefillAsk, withoutAsk } from './askPrefill';
import { askHref } from '../daily/api';

test('the words are tidied, kept to the box\'s length, and too short words are none', () => {
  expect(askParam('?ask=calm%20oud%20and%20soft%20drums')).toBe('calm oud and soft drums');
  expect(askParam('?ask=%20%20two%0Alines%20')).toBe('two lines');
  expect(askParam(`?ask=${'a'.repeat(400)}`)).toHaveLength(300);
  expect(askParam('?ask=ab')).toBeNull();
  expect(askParam('?from=tiktok')).toBeNull();
  expect(askParam(`?ask=${encodeURIComponent('عود هادي لسوق المغرب')}`)).toBe('عود هادي لسوق المغرب');
});

test('the box gets the words and the address loses them; a page with no box is left alone', () => {
  const box = { value: '' } as HTMLTextAreaElement;
  const doc = (found: HTMLTextAreaElement | null) => ({ querySelector: (sel: string) => (sel === '[data-try] textarea' ? found : null) }) as unknown as Document;
  const urls: string[] = [];
  const done = prefillAsk(doc(box), { pathname: '/ar', search: '?ask=riq%20and%20darbuka&from=daily', hash: '' }, { replaceState: (_d, _t, u) => { urls.push(String(u)); } });
  expect(done).toBe(true);
  expect(box.value).toBe('riq and darbuka');
  expect(urls).toEqual(['/ar?from=daily']);
  expect(prefillAsk(doc(null), { pathname: '/', search: '?ask=hello%20there', hash: '' })).toBe(false);
  expect(withoutAsk('/', '?ask=x')).toBe('/');
});

test('a track made in Arabic mode: the link carries its picks; the question screen reads them; the address loses them', () => {
  const href = askHref('/', 'calm oud and soft drums', { maqam: 'bayati', rhythm: 'maqsum', lead: 'oud' });
  expect(href).toBe('/?ask=calm%20oud%20and%20soft%20drums&arabic=bayati%2Cmaqsum%2Coud');
  const search = href.slice(1);
  expect(askParam(search)).toBe('calm oud and soft drums');
  expect(arabicAskParam(search)).toEqual({ maqam: 'bayati', rhythm: 'maqsum', lead: 'oud' });
  expect(arabicAskParam('?ask=x&arabic=sikah,,qanun')).toBeNull();
  expect(askHref('/ar', 'بيانو ناعم')).toBe(`/ar?ask=${encodeURIComponent('بيانو ناعم')}`);
  expect(withoutAsk('/', search + '&from=daily')).toBe('/?from=daily');
});

test('a person\'s own words come after a #, which no server sees, and leave the address too', () => {
  const hash = `#ask=${encodeURIComponent('Music for the harbour & the boss')}`;
  expect(askParam('', hash)).toBe('Music for the harbour & the boss');
  expect(askParam('', '#pricing')).toBeNull();
  expect(withoutAsk('/', '?from=x', hash)).toBe('/?from=x');
  expect(withoutAsk('/', '', '#pricing')).toBe('/#pricing');
});
