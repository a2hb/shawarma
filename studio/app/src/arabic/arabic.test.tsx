// Arabic mode on the request screen and under a reply.
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, expect, test } from 'vitest';
import { ARABIC_TERMS, type ArabicCard } from '@shawarma/shared';
import { loadLang, setLang } from '../i18n';
import { ar } from '../i18n/ar';
import { ArabicMode } from './ArabicMode';
import { ArabicReply, checkLine } from './ArabicReply';
import { cleanPicks, FIRST_PICKS, isArabicCard, loadArabic, saveArabic } from './state';

beforeAll(() => loadLang('ar'));
afterEach(() => setLang('en'));

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('the switch starts on for the Arabic pages and off (but there) for the others; the person\'s choice wins after', () => {
  expect(loadArabic('ar', mem())).toEqual({ on: true, picks: FIRST_PICKS });
  expect(loadArabic('en', mem())).toEqual({ on: false, picks: FIRST_PICKS });
  const s = mem();
  saveArabic({ on: false, picks: { maqam: 'hijaz' } }, s);
  expect(loadArabic('ar', s)).toEqual({ on: false, picks: { maqam: 'hijaz' } });
  // ids from another version are dropped, never sent
  expect(cleanPicks({ maqam: 'sikah', rhythm: 'malfuf', lead: 'qanun' })).toEqual({ rhythm: 'malfuf' });
  expect(loadArabic('en', { getItem: () => '{bad json' })).toEqual({ on: false, picks: FIRST_PICKS });
});

test('off: one line with the switch; on: three pickers with only real sounds, the quarter tone marked (English, Arabic terms beside)', () => {
  const off = renderToStaticMarkup(<ArabicMode value={{ on: false, picks: FIRST_PICKS }} onChange={() => {}} />);
  expect(text(off)).toBe('Arabic mode الوضع العربي');
  expect(off).toContain('role="switch"');
  const on = renderToStaticMarkup(<ArabicMode value={{ on: true, picks: FIRST_PICKS }} onChange={() => {}} />);
  const words = text(on);
  for (const w of ['Maqam المقام', 'Rhythm الإيقاع', 'Lead instrument الآلة الرئيسية', 'Rast راست', 'Bayati بياتي', 'Hijaz حجاز', 'Saba صبا', 'Nahawand نهاوند', 'Kurd كرد',
    'Maqsum مقسوم', 'Saidi صعيدي', 'Baladi بلدي', 'Malfuf ملفوف', 'Oud عود', 'Ney ناي']) expect(words).toContain(w);
  // no picker entry without a real sound behind it
  for (const w of ['Qanun', 'Mizmar', 'Khaleeji', 'Samai']) expect(words).not.toContain(w);
  // the picks are pressed; the scale: D, E half-flat (marked), F, G, A, Bb, C; the line that it plays as written
  expect((on.match(/aria-pressed="true"/g) ?? []).length).toBe(3);
  expect(on).toMatch(/<li class="qt" aria-label="E half-flat" data-step="1.5">/);
  expect((on.match(/<li /g) ?? []).length).toBe(7);
  expect(words).toContain('Bayati has one quarter tone: E half-flat. It plays as written, not moved to the nearest piano note.');
  expect(words).toContain('Warm and close, the everyday maqam');
  expect(words).toContain('Maqsum, 4 beats');
  // a maqam with no quarter tone says so; nothing picked: no scale
  expect(text(renderToStaticMarkup(<ArabicMode value={{ on: true, picks: { maqam: 'hijaz' } }} onChange={() => {}} />))).toContain('Hijaz has no quarter tone: every note is on the piano.');
  expect(renderToStaticMarkup(<ArabicMode value={{ on: true, picks: {} }} onChange={() => {}} />)).not.toContain('arabic-scale');
});

test('the same in Saudi Arabic: Arabic names only, the note names a musician says, Western digits', () => {
  setLang('ar');
  const on = renderToStaticMarkup(<ArabicMode value={{ on: true, picks: { maqam: 'rast', rhythm: 'malfuf', lead: 'ney' } }} onChange={() => {}} />);
  const words = text(on);
  expect(words).toContain('الوضع العربي');
  expect(words).not.toMatch(/[A-Za-z]{3,}/);   // no English beside the Arabic
  expect(on).toMatch(/aria-label="مي نص بيمول"/);
  expect(on).toMatch(/aria-label="سي نص بيمول"/);
  expect(words).toContain('مقام راست فيه ربعين تون: مي نص بيمول وسي نص بيمول.');
  expect(words).toContain('ملفوف، دقتين');
  expect(words).not.toMatch(/[٠-٩]/);
});

test('the Arabic page\'s labels are the terms an English page shows beside its own', () => {
  expect([ar['studio.arabic.mode'], ar['studio.arabic.maqam'], ar['studio.arabic.rhythm'], ar['studio.arabic.lead']]).toEqual(Object.values(ARABIC_TERMS));
});

const card = (check: ArabicCard['check'], used: ArabicCard['used'] = { lead: true, rhythm: true }): ArabicCard => ({ picks: { maqam: 'bayati', rhythm: 'maqsum', lead: 'oud' }, used, check });

test('under the reply: what it used, the check line from the server, Fix them only when notes are outside, Arabic ideas', () => {
  const inside = text(renderToStaticMarkup(<ArabicReply card={card({ notes: 40, outside: [], complete: true })} latest onSend={() => {}} />));
  expect(inside).toBe('Maqam Bayati Maqsum, 4 beats Lead: oud 1 quarter tone Every note is inside the maqam. Try maqam Hijaz Saidi rhythm Ney in front');
  const out = renderToStaticMarkup(<ArabicReply card={card({ notes: 12, outside: [4, 11], complete: true })} latest onSend={() => {}} />);
  expect(text(out)).toContain('2 notes are outside the maqam: E, B. Fix them');
  expect(out).toContain('data-check="outside"');
  // an older card: no taps
  expect(text(renderToStaticMarkup(<ArabicReply card={card({ notes: 12, outside: [4], complete: true })} latest={false} onSend={() => {}} />))).not.toMatch(/Fix them|Try maqam/);
  // a lead the code does not use is not claimed; no check: no line
  const unchecked = text(renderToStaticMarkup(<ArabicReply card={card(null, { lead: false, rhythm: true })} latest onSend={() => {}} />));
  expect(unchecked).not.toContain('Lead: oud');
  expect(unchecked).not.toMatch(/inside|outside/);
  expect(checkLine(card({ notes: 900, outside: [], complete: false }))?.text).toBe('The first 900 notes are inside the maqam.');
  expect(checkLine(card({ notes: 0, outside: [], complete: true }))).toBeNull();
});

test('under the reply in Saudi Arabic', () => {
  setLang('ar');
  const out = text(renderToStaticMarkup(<ArabicReply card={card({ notes: 12, outside: [4, 11], complete: true })} latest onSend={() => {}} />));
  expect(out).toBe('مقام بياتي مقسوم، 4 دقات الآلة: عود ربع تون واحد نوتتين برا المقام: مي، سي. صلّحها جرّب مقام حجاز إيقاع صعيدي خلّ الناي في المقدمة');
});

test('a stored reply is a card only with the card\'s shape', () => {
  expect(isArabicCard(card(null))).toBe(true);
  expect(isArabicCard(card({ notes: 1, outside: [], complete: true }))).toBe(true);
  expect(isArabicCard(undefined)).toBe(false);
  expect(isArabicCard({ picks: {}, check: { outside: 'x' } })).toBe(false);
});
