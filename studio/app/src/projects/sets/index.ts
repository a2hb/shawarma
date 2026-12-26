// The Arabic game sets: five ready tracks, each a whole game's music (menu, level, boss, win, lose) on ONE melody in ONE
// maqam, opened as a track of the person's own (/open?example=set-<id>, projects/openLink.ts). Each names its maqam
// and its rhythm; check-service's arabicSets.test.ts holds them to it: every note in the maqam, quarter tones as
// written, the drum's strokes in the rhythm's places, the melody in every scene.
//
// The strokes (D = doum, T = tek), read in: M. Frishkopf, "Some Arab rhythmic cycles", University of Alberta, 2009;
// the Middle Eastern Rhythms FAQ (khafif.pages.dev/rhy); MaqamWorld's iqa'at. The scales: MaqamWorld, and shared
// arabic.ts. Names of rhythms vary by place; "the Gulf rhythm" is the khaleeji of the first two (3 + 3 + 2).
import type { Lang, MaqamId } from '@shawarma/shared';
import battle from './battle';
import desert from './desert';
import market from './market';
import night from './night';
import palace from './palace';

export interface ArabicSet {
  /** The /open?example= id. */
  id: string;
  name: Record<Lang, string>;
  sound: Record<Lang, string>;
  maqam: MaqamId;
  /** The level's rhythm, one bar: D, T and rests. */
  rhythm: string;
  code: string;
}

export const ARABIC_SETS: readonly ArabicSet[] = [
  { id: 'set-market', name: { en: 'Market day', ar: 'يوم السوق' }, maqam: 'rast', rhythm: 'D T - T D - T -', code: market,
    sound: { en: 'maqam Rast on maqsum: oud, ney, darbuka and riq', ar: 'مقام راست على إيقاع مقسوم: عود وناي ودربكة ورق' } },
  { id: 'set-desert', name: { en: 'Desert road', ar: 'طريق الصحراء' }, maqam: 'bayati', rhythm: 'D - - D - - T - D - - D - - T -', code: desert,
    sound: { en: 'maqam Bayati on a Gulf rhythm: ney, oud and darbuka', ar: 'مقام بياتي على إيقاع خليجي: ناي وعود ودربكة' } },
  { id: 'set-palace', name: { en: 'The palace', ar: 'القصر' }, maqam: 'nahawand', rhythm: 'D - - T - D D T - -', code: palace,
    sound: { en: 'maqam Nahawand on samai thaqil, ten beats: harp, oud and strings', ar: 'مقام نهاوند على إيقاع سماعي ثقيل بعشر ضربات: هارب وعود ووتريات' } },
  { id: 'set-battle', name: { en: 'Battle', ar: 'المعركة' }, maqam: 'hijaz', rhythm: 'D T - D D - T -', code: battle,
    sound: { en: 'maqam Hijaz on saidi and malfuf: oud, brass and drums', ar: 'مقام حجاز على إيقاع صعيدي وملفوف: عود ونحاسيات وطبول' } },
  { id: 'set-night', name: { en: 'Night watch', ar: 'حراسة الليل' }, maqam: 'saba', rhythm: 'D - D - - - T - D - - - T - T -', code: night,
    sound: { en: 'maqam Saba on masmudi kabir: ney, oud and low strings', ar: 'مقام صبا على إيقاع مصمودي كبير: ناي وعود ووتريات منخفضة' } },
];

const SCENE_AR: Readonly<Record<string, string>> = { Menu: 'القائمة', Level: 'المرحلة', Boss: 'الوحش الأخير', Win: 'الفوز', Lose: 'الخسارة' };
/** The set's code with its scenes named in the page's language. */
export const setCode = (s: ArabicSet, lang: Lang): string => (lang === 'ar' ? s.code.replace(/(\/\/ scene: )(\w+) - [^(\n]*/g, (all, mark: string, name: string) => (SCENE_AR[name] ? `${mark}${SCENE_AR[name]} ` : all)) : s.code);
export const arabicSet = (id: string): ArabicSet | undefined => ARABIC_SETS.find((s) => s.id === id);
