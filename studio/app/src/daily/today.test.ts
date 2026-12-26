// "Today's track" on the question screen and the home page: shown only while the machine is on and a track is public.
import { afterEach, expect, test } from 'vitest';
import { resetMachinePages } from '../landing/machinePages';
import { loadToday, resetToday, todayShown, todayWords } from './today';
import type { DailyView } from './api';

const VIEW: DailyView = {
  track: { id: 'd1', day: '2026-11-11', title: { en: 'Rain on the souq', ar: 'مطر على السوق' }, request: { en: 'Oud and darbuka in the rain', ar: 'عود ودربكة تحت المطر' }, code: 'setcpm(30)\ns("bd")', plays: 3 },
  earlier: [],
};
afterEach(() => { resetToday(); resetMachinePages(); });

test('shown only when the machine says so, a track loaded, and the chat is on', () => {
  expect(todayShown({ daily: true, library: false }, VIEW)).toBe(true);
  expect(todayShown({ daily: false, library: true }, VIEW)).toBe(false);
  expect(todayShown(null, VIEW)).toBe(false);
  expect(todayShown({ daily: true, library: false }, null)).toBe(false);
  expect(todayShown({ daily: true, library: false }, { ...VIEW, track: { ...VIEW.track, code: '  ' } })).toBe(false);
  expect(todayShown({ daily: true, library: false }, VIEW, true)).toBe(false);
});

test('its name and line in the page\'s language', () => {
  expect(todayWords(VIEW, 'en')).toEqual({ name: 'Rain on the souq', line: 'Oud and darbuka in the rain' });
  expect(todayWords(VIEW, 'ar')).toEqual({ name: 'مطر على السوق', line: 'عود ودربكة تحت المطر' });
});

const answer = (body: unknown, ok = true) => Promise.resolve({ ok, status: ok ? 200 : 404, json: () => Promise.resolve(body) } as Response);

test('the machine off: nothing is asked for the track, and nothing shows', async () => {
  const seen: string[] = [];
  const fetcher = ((url: string) => { seen.push(url); return answer({ daily: false, library: false }); }) as typeof fetch;
  expect(await loadToday(fetcher)).toBeNull();
  expect(seen).toEqual(['/api/site/machines']);
});

test('the machine on: today\'s track; a failure shows nothing', async () => {
  const real = globalThis.fetch;
  globalThis.fetch = ((url: string) => answer(url === '/api/daily' ? VIEW : { daily: true })) as typeof fetch;
  try {
    expect((await loadToday())?.track.id).toBe('d1');
    resetToday(); resetMachinePages();
    globalThis.fetch = ((url: string) => (url === '/api/daily' ? answer({ error: 'none' }, false) : answer({ daily: true }))) as typeof fetch;
    expect(await loadToday()).toBeNull();
  } finally { globalThis.fetch = real; }
});
