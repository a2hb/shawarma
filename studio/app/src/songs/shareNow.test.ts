// Sharing in one tap ("Share after Keep"): the old-server fallback, how the link goes out, and the line's memory.
import { afterEach, expect, test, vi } from 'vitest';
import { ServerError } from '../api';
import type { OwnShare } from './api';
import { askedAt, copyText, discordText, forgetLineAnswers, lineAnswer, setAsked, sendLink, setLineAnswer, shareNow, shortLink } from './shareNow';

const SHARE = { id: 'abc234', shared: true, remix: true, plays: 0, remixes: 0, upToDate: true, takenDown: false, updatedAt: '2026-11-10T10:00:00.000Z' } as OwnShare;
afterEach(() => forgetLineAnswers());

test('one call shares, and the answer carries the name the page shows', async () => {
  const share = vi.fn(async () => ({ share: SHARE, nickname: 'Quiet Fox 27' }));
  expect(await shareNow('night-drive', false, share)).toEqual({ share: SHARE, nickname: 'Quiet Fox 27' });
  expect(share).toHaveBeenCalledTimes(1);
  expect(share).toHaveBeenCalledWith('night-drive', false);
});

test('a server from before the release asks for a nickname: the track is shared with no name instead of stopping', async () => {
  const share = vi.fn(async (_id: string, _update?: boolean, noNickname?: boolean) => {
    if (!noNickname) throw new ServerError('Pick a nickname first: it shows on the track page.', 409, 'nickname_required');
    return { share: SHARE };
  });
  expect(await shareNow('night-drive', false, share)).toEqual({ share: SHARE, nickname: null });
  expect(share).toHaveBeenLastCalledWith('night-drive', false, true);
});

test('"A track for someone": after a new share, the page\'s line is set (shareForSomeone decides if the track is one); not on an update, not on a refusal', async () => {
  const share = vi.fn(async () => ({ share: SHARE, nickname: 'Quiet Fox 27' }));
  const forSomeone = vi.fn(async () => true);
  expect(await shareNow('graduation-day', false, share, forSomeone)).toEqual({ share: SHARE, nickname: 'Quiet Fox 27' });
  expect(forSomeone).toHaveBeenCalledWith('graduation-day');
  forSomeone.mockClear();
  await shareNow('graduation-day', true, share, forSomeone);
  expect(forSomeone).not.toHaveBeenCalled();
  const refused = vi.fn(async () => { throw new ServerError('You can share 20 new tracks a day. Try again tomorrow.', 429, 'share_limit'); });
  await expect(shareNow('graduation-day', false, refused, forSomeone)).rejects.toMatchObject({ code: 'share_limit' });
  expect(forSomeone).not.toHaveBeenCalled();
});

test('any other refusal (the day\'s limit, a taken-down track) is not retried', async () => {
  const share = vi.fn(async () => { throw new ServerError('You can share 20 new tracks a day. Try again tomorrow.', 429, 'share_limit'); });
  await expect(shareNow('night-drive', false, share)).rejects.toMatchObject({ code: 'share_limit' });
  expect(share).toHaveBeenCalledTimes(1);
});

test('a phone opens the share sheet; closing it is fine; a refused sheet copies; a laptop copies; a refused copy says so', async () => {
  const url = 'https://shawarma.test/s/abc234';
  const abort = Object.assign(new Error('closed'), { name: 'AbortError' });
  const refused = Object.assign(new Error('no'), { name: 'NotAllowedError' });
  const copy = vi.fn(async () => {});
  const sheet = vi.fn(async () => {});
  expect(await sendLink(url, true, { sheet, copy })).toBe('sheet');
  expect(sheet).toHaveBeenCalledWith({ url });
  expect(copy).not.toHaveBeenCalled();
  expect(await sendLink(url, true, { sheet: async () => { throw abort; }, copy })).toBe('sheet');
  expect(copy).not.toHaveBeenCalled();
  expect(await sendLink(url, true, { sheet: async () => { throw refused; }, copy })).toBe('copied');
  expect(await sendLink(url, true, { copy })).toBe('copied');   // a phone browser with no sheet
  sheet.mockClear();
  expect(await sendLink(url, false, { sheet, copy })).toBe('copied');   // a laptop never opens the sheet
  expect(sheet).not.toHaveBeenCalled();
  expect(await sendLink(url, false, { copy: async () => { throw refused; } })).toBe('none');
});

test('the line remembers its answer per track for the visit; the link shows without its scheme', () => {
  expect(lineAnswer('a')).toBeNull();
  setLineAnswer('a', { answer: 'not-now', at: 'p1' });
  expect(lineAnswer('a')).toEqual({ answer: 'not-now', at: 'p1' });
  expect(lineAnswer('b')).toBeNull();
  expect(shortLink('https://shawarma.example/s/k7m2pq')).toBe('shawarma.example/s/k7m2pq');
});

test('for Discord: the title in bold with its marks and pings switched off, then the link alone on its line', async () => {
  expect(discordText('Cave Drip Loop', 'https://shawarma.test/s/abc234')).toBe('**Cave Drip Loop**\nhttps://shawarma.test/s/abc234');
  expect(discordText('a*b_c\n`d` @everyone', 'u')).toBe('**a\\*b\\_c \\`d\\` @\u200beveryone**\nu');
  expect(await copyText('x', { copy: async () => {} })).toBe('copied');
  expect(await copyText('x', { copy: async () => { throw new Error('no'); } })).toBe('none');
});

test('the line is remembered per track for good: the first change it showed under, and broken storage is no trouble', () => {
  const m = new Map<string, string>();
  const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
  expect(askedAt('a', s)).toBeNull();
  setAsked('a', 'p1', s);
  setAsked('a', 'p2', s);
  expect(askedAt('a', s)).toBe('p1');
  expect(askedAt('b', s)).toBeNull();
  m.set('shawarma.shareAsked', '{broken');
  expect(askedAt('a', s)).toBeNull();
  setAsked('a', 'p3', s);
  expect(askedAt('a', s)).toBe('p3');
  expect(() => setAsked('a', 'p1', null)).not.toThrow();
});
