// The daily track's requests: the list the daily track machine (server/src/daily/machine.ts) picks its request from,
// once a day. Each request is the sentence that made the track, shown on the public page under "The request that
// made it", and the title the page gives the track. English and Saudi Arabic. Nobody writes them at run time: no AI
// writes a request or a title, so nothing a person did not read first ever reaches a public page.
//
// The list's rules (dailyRequests.test.ts keeps them): 40 requests; each is something the product's sounds can do
// (oud, ney, darbuka, riq, piano, strings, flute, bells, marimba, synths, drum machines; rain is a recorded loop, wind
// is made from noise); a third or more lead with Arabic sounds; no person, brand, artist, film or game is named; "track" and "beat",
// never "song"; the Arabic is written in the glossary's style («لحن», «إيقاع»).

export interface DailyRequest {
  /** Stable id: what the machine stores, so a request is not used twice within a while. */
  id: string;
  title: { en: string; ar: string };
  en: string;
  ar: string;
}

/** The longest request and title (one or two lines on a phone). */
export const DAILY_REQUEST_MAX = 70;
export const DAILY_TITLE_MAX = 24;

export const DAILY_REQUESTS: readonly DailyRequest[] = [
  { id: 'market-dusk', title: { en: 'Market at dusk', ar: 'سوق المغرب' }, en: 'calm oud and soft drums for a market at dusk', ar: 'عود هادي وطبول ناعمة لسوق وقت المغرب' },
  { id: 'lantern-walk', title: { en: 'Lantern walk', ar: 'مشية الفانوس' }, en: 'slow oud and hand drum for a walk at night', ar: 'عود بطيء وطبلة يد لمشية بالليل' },
  { id: 'desert-chase', title: { en: 'Sandstorm chase', ar: 'مطاردة بالعجاج' }, en: 'fast darbuka and oud for a chase in the desert', ar: 'دربوكة سريعة وعود لمطاردة في البر' },
  { id: 'ney-dawn', title: { en: 'Ney at dawn', ar: 'ناي الفجر' }, en: 'a lone ney over soft wind at dawn', ar: 'ناي لحاله على هوا ناعم وقت الفجر' },
  { id: 'riq-party', title: { en: 'Courtyard party', ar: 'سهرة الحوش' }, en: 'riq and darbuka for a party in the courtyard', ar: 'رق ودربوكة لسهرة في الحوش' },
  { id: 'oud-rain', title: { en: 'Oud in the rain', ar: 'عود تحت المطر' }, en: 'warm oud with rain falling behind it', ar: 'عود دافي والمطر ينزل وراه' },
  { id: 'darbuka-dance', title: { en: 'Wedding steps', ar: 'خطوات العرس' }, en: 'a darbuka beat to dance to at a wedding', ar: 'إيقاع دربوكة للرقص في العرس' },
  { id: 'ney-strings', title: { en: 'Quiet garden', ar: 'حديقة هادية' }, en: 'ney and soft strings for a quiet garden', ar: 'ناي ووتريات ناعمة لحديقة هادية' },
  { id: 'oud-bass-drive', title: { en: 'Desert drive', ar: 'مشوار البر' }, en: 'a steady beat with oud and deep bass for a long drive', ar: 'إيقاع ثابت بعود وباص عميق لمشوار طويل' },
  { id: 'riq-coffee', title: { en: 'Coffee pot', ar: 'دلة القهوة' }, en: 'light riq and oud for pouring coffee with friends', ar: 'رق خفيف وعود لصبّة القهوة مع الربع' },
  { id: 'darbuka-boss', title: { en: 'Palace guards', ar: 'حرس القصر' }, en: 'heavy darbuka and low strings for a boss fight', ar: 'دربوكة ثقيلة ووتريات واطية لمعركة الوحش الأخير' },
  { id: 'oud-sea', title: { en: 'Pearl boat', ar: 'سفينة اللؤلؤ' }, en: 'oud and slow drums for a boat on a calm sea', ar: 'عود وطبول بطيئة لسفينة على بحر هادي' },
  { id: 'ney-night', title: { en: 'Moon over dunes', ar: 'قمر فوق الطعوس' }, en: 'ney and soft bells under a full moon over the dunes', ar: 'ناي وأجراس ناعمة تحت قمر كامل فوق الطعوس' },
  { id: 'darbuka-run', title: { en: 'Morning run', ar: 'جري الصباح' }, en: 'a quick darbuka beat for a morning run', ar: 'إيقاع دربوكة سريع لجري الصباح' },
  { id: 'tavern-night', title: { en: 'Tavern night', ar: 'ليلة الخان' }, en: 'slow tavern music with flute and hand drum for a game night', ar: 'لحن خان بطيء بفلوت وطبلة يد لليلة ألعاب' },
  { id: 'rain-roof', title: { en: 'Rain on the roof', ar: 'مطر على السطح' }, en: 'soft piano and rain for study', ar: 'بيانو ناعم ومطر للمذاكرة' },
  { id: 'quiet-library', title: { en: 'Quiet library', ar: 'مكتبة هادية' }, en: 'slow piano and a soft pad for reading', ar: 'بيانو بطيء وخلفية ناعمة للقراءة' },
  { id: 'cold-harbour', title: { en: 'Cold harbour', ar: 'ميناء بارد' }, en: 'low strings and a far bell for a foggy port', ar: 'وتريات واطية وجرس بعيد لميناء فيه ضباب' },
  { id: 'neon-arcade', title: { en: 'Neon arcade', ar: 'صالة ألعاب' }, en: 'bright chip sounds and a fast beat for an arcade', ar: 'أصوات ألعاب قديمة وإيقاع سريع لصالة ألعاب' },
  { id: 'sunrise-synth', title: { en: 'Sunrise', ar: 'شروق' }, en: 'a sunrise with soft synths and a slow kick', ar: 'شروق بسنث ناعم وكيك بطيء' },
  { id: 'music-box', title: { en: 'Music box', ar: 'صندوق موسيقى' }, en: 'a lullaby on a music box', ar: 'تهويدة بصندوق موسيقى' },
  { id: 'forest-camp', title: { en: 'Forest camp', ar: 'مخيم الغابة' }, en: 'flute and light drums around a camp fire in the forest', ar: 'فلوت وطبول خفيفة حول نار مخيم في الغابة' },
  { id: 'space-drift', title: { en: 'Space drift', ar: 'سرحة في الفضا' }, en: 'slow synth pads for drifting through space', ar: 'سنث بطيء للسرحان في الفضا' },
  { id: 'city-night', title: { en: 'City lights', ar: 'أضواء المدينة' }, en: 'a relaxed beat with electric piano for city lights at night', ar: 'إيقاع رايق ببيانو كهربائي لأضواء المدينة بالليل' },
  { id: 'castle-gate', title: { en: 'Castle gate', ar: 'بوابة القلعة' }, en: 'big drums and brass for opening a castle gate', ar: 'طبول كبيرة ونحاس لفتح بوابة القلعة' },
  { id: 'snow-village', title: { en: 'Snow village', ar: 'قرية الثلج' }, en: 'bells and soft strings for a village in the snow', ar: 'أجراس ووتريات ناعمة لقرية تحت الثلج' },
  { id: 'old-game', title: { en: 'Level one', ar: 'المرحلة الأولى' }, en: 'a happy chip tune for the first level of an old video game', ar: 'لحن ألعاب قديمة فرحان للمرحلة الأولى' },
  { id: 'marimba-beach', title: { en: 'Beach morning', ar: 'صباح الشاطئ' }, en: 'marimba and light drums for a morning at the beach', ar: 'ماريمبا وطبول خفيفة لصباح على الشاطئ' },
  { id: 'spooky-hall', title: { en: 'Empty hall', ar: 'قاعة فاضية' }, en: 'dark strings and a slow heartbeat drum for a spooky hall', ar: 'وتريات غامقة وطبلة مثل نبض القلب لقاعة مخيفة' },
  { id: 'focus-beat', title: { en: 'Deep focus', ar: 'تركيز' }, en: 'a calm beat with soft keys for deep focus', ar: 'إيقاع هادي بكيبورد ناعم للتركيز' },
  { id: 'train-ride', title: { en: 'Night train', ar: 'قطار الليل' }, en: 'a rolling beat and warm bass for a night train', ar: 'إيقاع يمشي وباص دافي لقطار الليل' },
  { id: 'hero-theme', title: { en: 'Small hero', ar: 'بطل صغير' }, en: 'a brave little tune with flute and drums for a small hero', ar: 'لحن شجاع صغير بفلوت وطبول لبطل صغير' },
  { id: 'ocean-ambient', title: { en: 'Deep water', ar: 'مويه عميقة' }, en: 'slow pads and soft noise like waves for deep water', ar: 'خلفية بطيئة وصوت ناعم مثل الموج لمويه عميقة' },
  { id: 'robot-factory', title: { en: 'Robot factory', ar: 'مصنع روبوتات' }, en: 'metal hits and a steady machine beat for a robot factory', ar: 'ضربات معدن وإيقاع آلة ثابت لمصنع روبوتات' },
  { id: 'podcast-open', title: { en: 'Show opener', ar: 'بداية البرنامج' }, en: 'a short bright opener with piano and claps for a show', ar: 'بداية قصيرة مشرقة ببيانو وتصفيق لبرنامج' },
  { id: 'jungle-trek', title: { en: 'Jungle trek', ar: 'رحلة الأدغال' }, en: 'marimba and busy hand drums for a walk in the jungle', ar: 'ماريمبا وطبول يد كثيرة لمشية في الأدغال' },
  { id: 'clock-tower', title: { en: 'Clock tower', ar: 'برج الساعة' }, en: 'ticking percussion and bells for a clock tower at noon', ar: 'إيقاع مثل التكتكة وأجراس لبرج ساعة وقت الظهر' },
  { id: 'lofi-evening', title: { en: 'Slow evening', ar: 'مسا رايق' }, en: 'a slow beat with warm piano for a quiet evening', ar: 'إيقاع بطيء ببيانو دافي لمسا هادي' },
  { id: 'ney-riq-tea', title: { en: 'Tea on the roof', ar: 'شاهي على السطح' }, en: 'ney and soft riq for tea on the roof', ar: 'ناي ورق ناعم لشاهي على السطح' },
  { id: 'oud-sunset', title: { en: 'Sunset ride', ar: 'غروب على الخيل' }, en: 'oud and a galloping drum for a ride at sunset', ar: 'عود وطبلة مثل ركض الخيل لمشوار وقت الغروب' },
];

/** The request with this id, or undefined (an id from a list of an older release). */
export const dailyRequestById = (id: string) => DAILY_REQUESTS.find((r) => r.id === id);

/** A daily page's date as its address writes it: YYYY-MM-DD, a real day. */
export function isDailyDate(s: string | undefined | null): s is string {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** The UTC day of `now` as YYYY-MM-DD (the daily track's day). */
export const dailyDayOf = (now: Date) => now.toISOString().slice(0, 10);
/** The day `n` days after `day` (YYYY-MM-DD). */
export const dailyAddDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
