// The words of the featured players' parts (songParts.ts): a part's name comes from the comment on its arrange line
// and its layers from the code's `const` names, both English in the code. These lay the page's language over them
// (and in English, fix a comment that still says "song"). A name with no entry is shown as written.
import type { Lang } from '@shawarma/shared';

export interface PartWords { names: Readonly<Record<string, string>>; layers: Readonly<Record<string, string>>; comma: string }

const EN: PartWords = { names: { 'The song': 'The full track' }, layers: {}, comma: ', ' };

const AR: PartWords = {
  names: {
    'The loop': 'اللوب',
    'The groove': 'الإيقاع',
    'The keys come in': 'يدخل الكيبورد',
    'The guitar comes in': 'يدخل الغيتار',
    'The door opens': 'الباب ينفتح',
    'The band plays': 'الفرقة تعزف',
    'The map': 'الخريطة',
    'The adventure': 'المغامرة',
    'The highway': 'الطريق السريع',
    'Full speed': 'بأقصى سرعة',
    'Keys and vinyl': 'كيبورد وأسطوانة',
    'The drums come in': 'تدخل الطبول',
    'The first light': 'أول ضوء',
    'The sky moves': 'السما تتحرك',
    'Settle in': 'استقر',
    'Breathe': 'تنفّس',
    'Something is wrong': 'فيه شي غلط',
    'It is in the house': 'هو داخل البيت',
    'The setup': 'البداية',
    'The rise': 'الصعود',
    'The opening shot': 'اللقطة الأولى',
    'On the road': 'على الطريق',
    'The intro': 'المقدمة',
    'The last chord': 'آخر كورد',
    'The chords': 'الكوردات',
    'The song': 'اللحن كامل',
    'Chapter one': 'الفصل الأول',
    'Under your voice': 'تحت صوتك',
    'The outro': 'الختام',
    'The first second': 'أول ثانية',
    'The drop': 'الدروب',
    'The morning': 'الصباح',
    'The day starts': 'يبدأ اليوم',
    'The doors open': 'الأبواب تنفتح',
    'The fight': 'المعركة',
    'The menu': 'القائمة',
    'Paused': 'إيقاف مؤقت',
    'The tune': 'النغمة',
    'Focus': 'تركيز',
    'Level complete': 'خلصت المرحلة',
    'The results screen': 'شاشة النتايج',
    'The evening': 'المغرب',
    'The lanterns': 'الفوانيس',
    'The darbuka': 'الدربوكة',
    'The riq comes in': 'يدخل الرق',
    'The claps': 'التصفيق',
    'The ney alone': 'الناي لحاله',
    'The strings come in': 'تدخل الوتريات',
    'The quiet middle': 'الوسط الهادي',
    'The loop again': 'اللوب مرة ثانية',
  },
  layers: {
    drums: 'الطبول', drum: 'الطبلة', bass: 'الباص', keys: 'الكيبورد', melody: 'النغمة', lead: 'النغمة الرئيسية', tune: 'النغمة',
    lute: 'العود', rain: 'المطر', arp: 'الأربيجيو', pad: 'الباد', air: 'الهواء', bells: 'الأجراس', bell: 'الجرس',
    crackle: 'خشخشة الأسطوانة', drone: 'الصوت الممتد', bowl: 'الوعاء', voices: 'الأصوات', heart: 'نبض القلب', strings: 'الوتريات',
    ostinato: 'الأوستيناتو', brass: 'النحاسيات', choir: 'الكورال', guitar: 'الغيتار', hook: 'الهوك', end: 'الختام', chords: 'الكوردات',
    harp: 'الهارب', oud: 'العود', ney: 'الناي', riq: 'الرق', ka: 'ضربات الكا', claps: 'التصفيق', fanfare: 'الفانفار', hit: 'الضربة',
    roll: 'الرولة', results: 'النتايج',
  },
  comma: '، ',
};

export const PART_WORDS: Readonly<Record<Lang, PartWords>> = { en: EN, ar: AR };
