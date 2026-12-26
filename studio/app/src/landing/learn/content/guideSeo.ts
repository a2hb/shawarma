// The three guides that name the music engine: their <title> and description. Read only by seo/routes.ts.
import type { Lang } from '@shawarma/shared';

type GuideId = 'tutorial' | 'drums' | 'cheatSheet';
type Seo = Record<GuideId, { title: string; description: string }>;

const EN: Seo = {
  tutorial: {
    title: 'Strudel tutorial: your first loop, notes and sounds',
    description: 'Learn Strudel music code from zero: play a drum loop, write notes and chords, pick sounds, set the tempo and add effects. Every example runs as is.',
  },
  drums: {
    title: 'Strudel drum patterns: kicks, snares and hi-hats',
    description: 'Strudel drum patterns in mini-notation: four on the floor, backbeats, hi-hat grooves, breakbeats, Euclidean rhythms and fills, with code to copy.',
  },
  cheatSheet: {
    title: 'Strudel cheat sheet: mini-notation and functions',
    description: 'Strudel on one page: mini-notation symbols, functions for notes, timing, variation and effects, signals, and the names of the drums and instruments.',
  },
};

const AR: Seo = {
  tutorial: {
    title: 'درس Strudel الأول: أول لوب لك، والنوتات والأصوات',
    description: 'تعلّم كود الموسيقى في Strudel من الصفر: شغّل لوب طبول، اكتب نوتات وكوردات، اختر الأصوات، اضبط السرعة وأضف المؤثرات. كل مثال يشتغل مثل ما هو.',
  },
  drums: {
    title: 'كيك وسنير وهاي هات: أنماط الطبول في Strudel',
    description: 'إيقاعات طبول بكودها في Strudel، منها فور أون ذا فلور، باك بيت، هاي هات، بريك بيت، إيقاعات إقليدية وفِلات، والمقسوم على الدربوكة. انسخ وشغّل.',
  },
  cheatSheet: {
    title: 'الرموز والدوال: الدليل المختصر لـ Strudel',
    description: 'كل Strudel في صفحة وحدة: رموز mini-notation، دوال النوتات والوقت والتنويع والمؤثرات، الإشارات، وأسماء الطبول والآلات.',
  },
};

const SEO: { en: Seo } & Partial<Record<Lang, Seo>> = { en: EN, ar: AR };

export const guideSeo = (lang: Lang, id: GuideId) => (SEO[lang] ?? SEO.en)[id];
