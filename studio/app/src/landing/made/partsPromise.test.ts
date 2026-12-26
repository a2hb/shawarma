// Its answer now says what is true: the parts pack (each part as its own file, in one zip) is on Pro, from
// Downloads, under the product's own names ("Parts pack", "Get the parts" / «حزمة الأجزاء», «خذ الأجزاء»), in
// English and Arabic.
import { expect, test } from 'vitest';
import { MUSIC_WITH_STEMS } from './music-with-stems';
import { MUSIC_WITH_STEMS_AR } from './ar/music-with-stems';
import { en } from '../../i18n/en';

test('the page\'s answer about downloading parts on their own names the parts pack on Pro, in both languages', () => {
  const answer = MUSIC_WITH_STEMS.faq!.find((f) => /download the stems on their own/.test(f.q))!.a;
  expect(answer).toContain(en['studio.parts.title']);
  expect(answer).toContain(en['studio.parts.get']);
  expect(answer).toMatch(/\bPro\b/);
  expect(answer).toContain('each part as its own WAV file');
  expect(answer).toContain('MIDI');
  const ar = MUSIC_WITH_STEMS_AR.faq!.find((f) => /الستيمز لحالها/.test(f?.q ?? ''))!.a ?? '';
  expect(ar).toContain('حزمة الأجزاء');
  expect(ar).toContain('خذ الأجزاء');
  expect(ar).toContain('Pro');
  expect(ar).toContain('MIDI');
});
