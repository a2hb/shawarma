// The Arabic words of the tracks in made/songs, in the same order (the pages' content files lay them over the English ones).
import type { Words } from '../../layOver';
import type { MadeSongRef } from '../types';

type SongWords = readonly Words<MadeSongRef>[];

export const MENU_SONGS_AR: SongWords = [
  { own: { name: 'شاشة البداية', sound: 'سرعة 96 BPM، هارب وفلوت وطبول ناعمة' } },
  { own: { name: 'شاشة الإيقاف', sound: 'نفس اللوب، بدون طبول ولا فلوت', ask: 'نسخة أهدى لشاشة الإيقاف' } },
];

export const WIN_SONGS_AR: SongWords = [
  { own: { name: 'خلصت المرحلة', sound: 'سرعة 130 BPM، فانفار مربّع، وبعده لوب ماريمبا' } },
  { own: { name: 'أقصر وأوضح', sound: 'مازورة وحدة، أعلى بأوكتاف، ومعها جرس', ask: 'خلّ النغمة أقصر وأوضح' } },
];

export const YOUTUBE_SONGS_AR: SongWords = [
  { own: { name: 'فلوق بفصول', sound: 'سرعة 104 BPM، كيبورد مشرق وتصفيق، مع مقدمة وخاتمة' } },
  { own: { name: 'موسيقى لفيديو شرح', sound: 'سرعة 90 BPM، بيانو ناعم وإيقاع خفيف، تحت الصوت' } },
  { own: { name: 'فتح صندوق', sound: 'سرعة 118 BPM، جيتار مكتوم وباص سينث وطقّة أصابع' } },
];

export const TIKTOK_SONGS_AR: SongWords = [
  { own: { name: 'يشد من أول ثانية', sound: 'سرعة 128 BPM، نغمة سينث مشرقة ودروب' } },
  { own: { name: 'لحن ما يخلص', sound: 'سرعة 96 BPM، ماريمبا وإيقاع ناعم يعيد نفسه' } },
  { own: { name: 'قبل وبعد', sound: 'سرعة 100 BPM، بداية هادية تكبر، وبعدين لحظة المفاجأة' } },
];

export const RAMADAN_SONGS_AR: SongWords = [
  { own: { name: 'فوانيس', sound: 'سرعة 72 BPM، عود وناي على مقام نهاوند' } },
  { own: { name: 'فوانيس، مع رق', sound: 'نفس اللحن، مع دربوكة ورق ناعمين', ask: 'حط رق ودربوكة ناعمين' } },
];

export const PODCAST_SONGS_AR: SongWords = [
  { own: { name: 'مقدمة ودودة', sound: 'سرعة 110 BPM، تصفيق وكيبورد وكورد أخير' } },
  { own: { name: 'موسيقى تتكلم فوقها', sound: 'سرعة 88 BPM، كيبورد ناعم ما يزاحمك' } },
  { own: { name: 'افتتاحية أخبار', sound: 'سرعة 120 BPM، وتريات وترمبيت ونبض' } },
];

export const AMBIENT_SONGS_AR: SongWords = [
  { own: { name: 'الشفق القطبي', sound: 'سرعة 48 BPM، بادات دافية وأجراس ناعمة' } },
  { own: { name: 'المد', sound: 'سرعة 56 BPM، بيانو فوق وتريات وموية' } },
];

export const MEDITATION_SONGS_AR: SongWords = [
  { own: { name: 'تنفّس', sound: 'صوت ممتد ناعم، وعاء تبتي، وأصوات كورال' } },
  { own: { name: 'قبل النوم', sound: 'سرعة 52 BPM، بيانو بطيء، باد دافي ومطر' } },
];

export const STUDY_SONGS_AR: SongWords = [
  { own: { name: 'تركيز', sound: 'سرعة 74 BPM، كيبورد ناعم وكاليمبا وإيقاع بطيء' } },
  { own: { name: 'تركيز، مع مطر', sound: 'نفس اللحن، وتحته مطر خفيف', ask: 'حط مطر خفيف تحته' } },
];

export const MAQSUM_SONGS_AR: SongWords = [
  { own: { name: 'مقسوم', sound: 'سرعة 100 BPM، دربوكة ورق' } },
  { own: { name: 'مقسوم مع عود', sound: 'نفس الإيقاع، ومعه عود على مقام حجاز', ask: 'حط عود على مقام حجاز فوقه' } },
];

export const KHALEEJI_SONGS_AR: SongWords = [
  { own: { name: 'إيقاع خليجي', sound: 'سرعة 96 BPM، دربوكة وتصفيق ورق' } },
  { own: { name: 'مع عود وباص', sound: 'نفس الإيقاع، ومعه عود وباص', ask: 'حط عود وباص' } },
];

export const HIJAZ_SONGS_AR: SongWords = [
  { own: { name: 'حجاز على الناي', sound: 'سرعة 80 BPM، ناي فوق وتريات ممدودة ودف' } },
  { own: { name: 'حجاز على العود', sound: 'نفس النوتات على عود، مع دربوكة', ask: 'خلّها على عود، مع دربوكة' } },
];

export const SWAP_SONGS_AR: SongWords = [
  { own: { name: 'على البيانو', sound: 'سرعة 96 BPM، ري صغير، نغمة بيانو فوق الكيبورد' } },
  { own: { name: 'على العود', sound: 'نفس النغمة، الحين على عود', ask: 'خلّ اللحن على عود، والباقي على حاله' } },
  { own: { name: 'الكوردات على وتريات', sound: 'نغمة العود، فوق وتريات ممدودة', ask: 'الحين خلّ الكوردات على وتريات' } },
];

export const KEEP_SONGS_AR: SongWords = [
  { own: { name: 'لوب لفيديو', sound: 'سرعة 92 BPM، كيبورد وباص ولحن فايبرافون' } },
  { own: { name: 'لحن كامل وله نهاية', sound: 'نفس اللوب، وفيه وسط هادي وكورد أخير', ask: 'خلّه لحن كامل وله نهاية، جاهز للتنزيل' } },
];

export const GROOVE_SONGS_AR: SongWords = [
  { own: { name: 'النسخة الأولى', sound: 'هاوس، كوردات بيانو وباص عميق' } },
  { own: { name: 'أوضح وأنشط', sound: 'نفس الإيقاع، والكيبورد أعلى بأوكتاف', ask: 'كيبورد أوضح وأخف، وهاي هات أكثر' } },
  { own: { name: 'مع بريك داون', sound: 'باد، ووقفة قبل الدروب', ask: 'زيد بريك داون قبل الدروب' } },
];

export const AGENT_SONGS_AR: SongWords = [
  { own: { name: 'قاعة الوحش الأخير', sound: 'سرعة 140 BPM، وتريات منخفضة وطبول حرب، من make_song' } },
  { own: { name: 'كتبه الوكيل', sound: 'سرعة 100 BPM، نقرات وإيقاع، من write_song في الباقة المجانية' } },
];

export const HALLOWEEN_SONGS_AR: SongWords = [
  { own: { name: 'حفلة البيت المسكون', sound: 'أورغ يزحف، وصفير شبح، وأجراس كنيسة، على سرعة 118 BPM وسلّم D minor' } },
];
