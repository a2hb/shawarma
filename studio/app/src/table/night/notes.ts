// Notes to table: a game master's own notes, in English or Arabic, become scenes in the order they come, each with a
// ready scene, its ambience and three effects, matched by its words. In the page and by rules: the notes go nowhere,
// nothing is spent. A list, a page with headings and a plan said in one line all work (notes.test.ts). The board
// opens at once; what the words did not say is marked in the editor (night/NightSheets.tsx).
import { NIGHT_SCENES_MAX, NOTE_MAX, SCENE_FX_MAX, type AmbienceName, type EffectName, type NightScene } from '@shawarma/shared';
import { readyTable } from '../ready';

/** Arabic as it is typed: with or without vowel marks, the hamza and the dots of the last letter. */
const plain = (s: string) => s.replace(/[\u064b-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
/** Whole words or beginnings in English. In Arabic a word may carry و، ف، ب، ل، ك and ال in front; a short one (up to
 *  three letters) must also end there, but for its usual endings: «دم» is not in «خادم», «فخ» is not in «فخم». */
function words(en: string, ar: string): RegExp {
  const alts = ar.split('|').map(plain).map((w) => (/^[\u0600-\u06ff]{1,3}(?:\(|$)/.test(w) ? `${w}(?:ه|ها|هم|ين|ان|ات|ي)?(?![\\p{L}])` : w)).join('|');
  return new RegExp(`\\b(?:${en})|(?<![\\p{L}])(?:[وفس]?[بلك]?(?:ال)?|و?لل)(?:${alts})`, 'giu');
}
/** What each ready scene is about. */
const WORDS: Record<string, [RegExp, number][]> = {};
const say = (id: string, en: string, ar: string, weight = 2) => { (WORDS[id] ??= []).push([words(en, ar), weight]); };
say('tavern/tavern', 'tavern|inn\\b|pub\\b|alehouse|saloon|taproom|bartender|barmaid|brewery|tankard|flagon|drinks\\b|drunken|barkeep|innkeeper|feast|ale\\b|wedding|celebrat', 'حانة|خان(?!ق)|نزل|وليمة|مقهى|عرس|حفلة');
// a tavern's name, a weak sign: a rusty gate in a dungeon stays in the dungeon
say('tavern/tavern', '(?:prancing|rusty|laughing|jolly|merry|salty|tipsy) [a-z]', '(?!)', 1);
say('tavern/corner', 'secret meeting|informant|whispered deal|quiet talk|private room|stranger|contact\\b|negotiat|parley|interrogat', 'زاوية|مخبر|لقاء سري|غريب ينتظر|يهمس|مفاوضات|استجواب');
say('tavern/cards', 'cards?\\b|gambl|bet\\b|bets\\b|con\\b|cheat|dice game|swindl', 'ورق|قمار|رهان|نصب|غش');
say('tavern/brawl', 'brawl|bar ?fight|fist ?fight|drunks?\\b', 'هوشة|مضاربة|عراك|سكران');
say('tavern/road', 'night road|by night|travel at night|road at night|moonlit|midnight walk|lantern', 'طريق الليل|في الليل|ليلا|منتصف الليل|ضوء القمر');
say('tavern/fireside', 'farewell|epilogue|story by the fire|storytell|long rest|sleep', 'وداع|خاتمة|حكاية|ينامون|راحة طويلة');
say('dungeon/down', 'stairs|descend|entrance|way down|sewer|cellar|mine\\b|mines\\b|well\\b|caves?\\b|cavern|tunnel|lair', 'درج|ينزلون|مدخل|مجاري|قبو|منجم|بئر|كهف|مغارة|نفق|وكر');
say('dungeon/halls', 'dungeon|corridor|hall\\b|halls\\b|crypt|tomb|catacomb|torch|keep\\b|castle|prison|jail|fortress|vaults\\b', 'سرداب|ممر|ممرات|قبر|مقبرة|قلعة|مشاعل|زنزانة|سجن|حصن');
say('dungeon/moves', 'trap|stealth|sneak|something moves|listen|patrol|puzzle|riddle|sentry', 'فخ|تسلل|يتسلل|حركة|دورية|لغز|حارس');
say('dungeon/fight', 'fight|battle|combat|skeleton|goblin|orcs?\\b|undead|guards attack|kobold|warren|initiative|encounter|duel|arena|siege|war\\b', 'قتال|معركة|هياكل|عفاريت|أورك|يهجم|هجوم|يهاجم|اشتباك|مبارزة|حصار|حرب|غول');
say('dungeon/boss', 'boss|dragon|lich|demon|beholder|warlord|final (?:fight|battle)|last (?:monster|fight|battle)|villain|necromancer|vampire|overlord|hydra|mad king|tyrant|showdown', 'وحش الأخير|تنين|شيطان|شرير|معركة الأخيرة|ساحر الأسود|زعيم|بوس|مصاص الدماء|طاغية|قتال الأخير', 3);
say('dungeon/gold', 'treasure|loot|gold\\b|hoard|vault|reward', 'كنز|غنيمة|ذهب|خزنة|مكافأة');
say('wilderness/path', 'forest|wood(?:s|land)\\b|glade|druid|elves|elven|jungle', 'غابة|أشجار|أدغال');
say('wilderness/path', 'trail|travel|journey|road\\b', 'رحلة|سفر|يسافر|طريق(?! الليل)|درب', 1);   // on the way: the place, when there is one, says more
say('wilderness/pass', 'mountain|pass\\b|cliff|peak|summit|valley|vista|bridge', 'جبل|جبال|وادي|قمة|جسر|منحدر');
say('wilderness/storm', 'storm|blizzard', 'عاصفة');
say('wilderness/storm', 'thunder|lightning|heavy rain|snow', 'رعد|برق|مطر|ثلج', 1);   // weather: only when no place is named
say('wilderness/hunted', 'hunted|followed|track(?:s|ed|ing)\\b|wolves|beast|stalk|prowl', 'مطاردين|يتبعهم|أثر|ذئاب|وحش(?! الأخير)|يتربص');
say('wilderness/ambush', 'ambush|bandit|raiders in the woods|highwaymen|surrounded', 'كمين|قطاع طرق|لصوص|محاصر', 3);
say('wilderness/camp', 'camp|short rest|campfire|rest\\b|watch shift', 'مخيم|يخيمون|استراحة|راحة|حطب');
say('city/market', 'market|town|city|shop|street|festival|merchant|village', 'سوق المدينة|بلدة|مدينة|دكان|شارع|مهرجان|تاجر|قرية');
say('city/court', 'court\\b|king\\b|queen|noble|ball\\b|audience|council|throne|duke|baron|politic', 'بلاط|ملك|نبلاء|حفل|مجلس|عرش|وزير');
say('city/roofs', 'roof|heist|burgl|thief|thieves|steal|spy|spies|assassin', 'سطح|أسطح|سرقة|حرامي|يسرق|جاسوس|قاتل مأجور');
say('city/chase', 'chase|run through|escape|flee|pursu|getaway', 'مطاردة|هروب|يهربون|فرار');
say('city/temple', 'temple|priest|shrine|cathedral|church|monk|prayer|altar|library|archive', 'معبد|كاهن|ضريح|راهب|مذبح|مكتبة');
say('city/docks', 'docks?\\b|smuggl|warehouse|wharf|pier', 'رصيف|مهربين|تهريب|مستودع');
say('horror/house', 'haunted|old house|mansion|manor|attic|doll|witch|hag\\b|hut\\b|cottage|cabin', 'مسكون|بيت قديم|قصر مهجور|علية|دمية|ساحرة|كوخ', 3);
say('horror/whispers', 'whisper|dread|ghost|spirit|madness|nightmare|fog|graveyard|cemetery|swamp|marsh|bog\\b', 'همسات|شبح|أرواح|جنون|كابوس|ضباب|مقابر|مستنقع');
say('horror/here', 'horror|it is here|creature|monster in the dark|body|corpse|blood', 'رعب|جثة|دم|مخلوق');
say('horror/run', 'run for your|run!|scream|they run|collapse', 'اركض|صراخ|ينهار');
say('horror/ritual', 'ritual|cult|summon|sacrifice|chant', 'طقس|طقوس|طائفة|استدعاء|قربان', 3);
say('horror/dawn', 'dawn|aftermath|it is over|sunrise|morning after', 'فجر|شروق|انتهى|بعد المعركة');
say('sea/sail', 'ship|sail|voyage|ocean|sea\\b|deck|captain', 'سفينة|إبحار|بحر|محيط|قبطان');
say('sea/harbour', 'harbou?r|port\\b|sailor|fishing', 'ميناء|بحارة|صيادين');
say('sea/gale', 'storm at sea|gale|shipwreck|waves|kraken', 'عاصفة بحرية|أمواج|غرق', 3);
say('sea/boarders', 'pirate|boarding|boarders|cannon', 'قراصنة|مدافع', 5);
say('sea/deep', 'underwater|sunken|deep sea|merfolk|abyss', 'تحت الماء|غارقة|غارق|أعماق', 3);
say('sea/island', 'island|beach|lagoon', 'جزيرة|شاطئ', 3);
say('desert/souk', 'souk|bazaar', 'سوق(?! المدينة)|بازار', 3);
say('desert/caravan', 'caravan|desert|dune|camel', 'قافلة|صحراء|كثبان|جمال|إبل');
say('desert/oasis', 'oasis', 'واحة', 3);
say('desert/ruins', 'ruin|ancient|pyramid|buried city|obelisk', 'أطلال|آثار|أهرام|مدفونة|خرائب');
say('desert/raid', 'raid|riders|gallop|cavalry|horsemen', 'غارة|فرسان|خيول', 3);
say('desert/palace', 'palace|sultan|vizier|djinn|genie', 'قصر(?! مهجور)|سلطان|جني', 3);

/** The time of day says how a scene sounds, not which one it is ("the harbour at dawn"). */
const TIME = /\b(?:at|by|before|after|around|until) (?:dusk|dawn|night|midnight|sunset|sunrise|nightfall)\b|(?<![\p{L}])(?:وقت|عند|مع|في|قبل|بعد) (?:ال)?(?:غروب|فجر|شروق|مغرب|ليل)(?![\p{L}])/giu;
/** A line's ready scenes, the nearest first; of two as near, the one named first. */
export function matches(text: string): string[] {
  const near = (x: string) => Object.entries(WORDS).map(([id, ws]) => {
    let n = 0, at = Infinity;
    for (const [re, w] of ws) for (const m of x.matchAll(re)) { n += w; at = Math.min(at, m.index); }
    return { id, n, at };
  }).filter((r) => r.n > 0).sort((a, b) => b.n - a.n || a.at - b.at).map((r) => r.id);
  const all = plain(text);
  const placed = near(all.replace(TIME, ' '));
  return placed.length ? placed : near(all);
}

// ---- ambience and effects ----
const AMB: [AmbienceName, RegExp, number][] = [
  ['rain', words('rain|downpour|drizzle|storm', 'مطر|عاصفة'), 0.5], ['thunder', words('thunder|lightning|storm', 'رعد|برق|عاصفة'), 0.4],
  ['wind', words('wind|gale|cliff|mountain|blizzard|snow', 'ريح|رياح|جبل|ثلج'), 0.4], ['fire', words('campfire|fireplace|hearth|bonfire|burning|torch', 'نار|حطب|مشاعل|موقد|يحترق'), 0.45],
  ['crowd', words('crowd|busy|festival|feast|market|celebrat', 'زحمة|مهرجان|وليمة|سوق'), 0.5], ['sea', words('sea\\b|waves|beach|harbou?r|ship|docks?\\b|coast', 'بحر|أمواج|شاطئ|ميناء|سفينة'), 0.4],
  ['stream', words('river|stream|brook|waterfall|fountain', 'نهر|شلال|نافورة|ساقية'), 0.45], ['drips', words('cave|cavern|damp|sewer|dripping', 'كهف|مغارة|مجاري|قطرات'), 0.45],
  ['crickets', words('nights?\\b|dusk|nightfall|midnight|evening|sunset', 'ليل|غروب|مغرب|مساء|ليلا'), 0.5], ['birds', words('morning|dawn|sunrise', 'صباح|صبح|فجر|شروق'), 0.45],
];
/** Where crickets and birds are heard: outside, away from a crowd. */
const OUTSIDE = /^(?:wilderness|desert|sea)\/|^tavern\/road$/;
const FX: [EffectName, RegExp][] = [
  ['thunder', words('thunder|lightning|storm', 'رعد|برق|عاصفة')], ['door', words('doors?\\b|gate|knock', 'باب|بوابة|يدق')],
  ['sword', words('sword|blade|duel|fight|battle|guards?\\b|bandit|goblin|ambush', 'سيف|سيوف|مبارزة|قتال|معركة|حراس|كمين|لصوص')], ['arrow', words('arrow|archer|bow\\b|ambush|hunter', 'سهم|سهام|رماة|كمين|صياد')],
  ['spell', words('spell|magic|wizard|witch|mage|curse|sorcer|portal|lich', 'سحر|تعويذة|ساحر|لعنة|بوابة سحرية')], ['fireball', words('fireball|explo|burning', 'كرة نار|انفجار|يحترق')],
  ['roar', words('roar|dragon|beast|monster|boss|troll|giant|demon', 'زئير|تنين|وحش|زعيم|غول|شيطان')], ['bell', words('bells?\\b|temple|church|harbou?r', 'جرس|أجراس|معبد|ميناء')],
  ['coins', words('coin|gold\\b|silver|treasure|merchant|pay|bribe|shop|market', 'عملات|ذهب|كنز|تاجر|رشوة|سوق')], ['heartbeat', words('heartbeat|fear|dread|hide|hiding', 'نبض|خوف|يختبئ|يتخبى')],
  ['horn', words('horn|army|war\\b|siege|charge|cavalry', 'بوق|جيش|حرب|حصار|فرسان')], ['glass', words('glass|window|bottle|brawl|mirror', 'زجاج|نافذة|شباك|هوشة|مرآة')],
  ['wolf', words('wolf|wolves|howl|werewol', 'ذئب|ذئاب|عواء|ذيب')], ['dice', words('dice|gambl|cards?\\b|bets?\\b', 'نرد|قمار|ورق|رهان')],
  ['steps', words('footstep|follow|chase|sneak|stairs|patrol|run\\b', 'خطوات|يتبع|مطاردة|تسلل|درج|دورية')], ['sting', words('trap|betray|reveal|surprise|body|corpse|twist', 'فخ|خيانة|مفاجأة|جثة')],
];
/** What fits each ready scene when the notes say nothing about it. */
const FITS: Record<string, readonly [EffectName, EffectName, EffectName]> = {
  'tavern/tavern': ['door', 'coins', 'glass'], 'tavern/corner': ['door', 'coins', 'sting'], 'tavern/cards': ['dice', 'coins', 'glass'], 'tavern/brawl': ['glass', 'sword', 'door'], 'tavern/road': ['wolf', 'steps', 'sting'], 'tavern/fireside': ['wolf', 'steps', 'bell'],
  'dungeon/down': ['door', 'steps', 'heartbeat'], 'dungeon/halls': ['door', 'steps', 'sting'], 'dungeon/moves': ['steps', 'sting', 'heartbeat'], 'dungeon/fight': ['sword', 'arrow', 'spell'], 'dungeon/boss': ['roar', 'fireball', 'sting'], 'dungeon/gold': ['coins', 'door', 'spell'],
  'wilderness/path': ['steps', 'wolf', 'arrow'], 'wilderness/pass': ['horn', 'thunder', 'steps'], 'wilderness/storm': ['thunder', 'steps', 'wolf'], 'wilderness/hunted': ['wolf', 'steps', 'heartbeat'], 'wilderness/ambush': ['arrow', 'sword', 'sting'], 'wilderness/camp': ['wolf', 'steps', 'dice'],
  'city/market': ['coins', 'bell', 'steps'], 'city/court': ['door', 'horn', 'steps'], 'city/roofs': ['steps', 'glass', 'bell'], 'city/chase': ['steps', 'door', 'glass'], 'city/temple': ['bell', 'door', 'spell'], 'city/docks': ['bell', 'steps', 'door'],
  'horror/house': ['door', 'glass', 'sting'], 'horror/whispers': ['heartbeat', 'sting', 'bell'], 'horror/here': ['heartbeat', 'roar', 'sting'], 'horror/run': ['steps', 'door', 'roar'], 'horror/ritual': ['spell', 'bell', 'sting'], 'horror/dawn': ['bell', 'door', 'steps'],
  'sea/sail': ['bell', 'horn', 'thunder'], 'sea/harbour': ['bell', 'coins', 'door'], 'sea/gale': ['thunder', 'bell', 'glass'], 'sea/boarders': ['sword', 'horn', 'arrow'], 'sea/deep': ['roar', 'heartbeat', 'bell'], 'sea/island': ['steps', 'coins', 'roar'],
  'desert/souk': ['coins', 'bell', 'steps'], 'desert/caravan': ['bell', 'steps', 'horn'], 'desert/oasis': ['steps', 'wolf', 'coins'], 'desert/ruins': ['door', 'steps', 'sting'], 'desert/raid': ['horn', 'sword', 'arrow'], 'desert/palace': ['door', 'horn', 'coins'],
};
type Cues = { fx: EffectName[] } & Pick<NightScene, 'amb'>;
/** Ambience and effects for a ready scene, from the words said about it; `amb` only when the words change it. */
export function cuesFor(ready: string, text = ''): Cues {
  const x = plain(text);
  const said = (re: RegExp) => { re.lastIndex = 0; return re.test(x); };
  const first = (re: RegExp) => x.search(new RegExp(re.source, 'iu'));
  const fx = [...FX.filter(([, re]) => said(re)).sort((a, b) => first(a[1]) - first(b[1])).map(([f]) => f), ...(FITS[ready] ?? [])];
  const [table, scene] = ready.split('/');
  const has = readyTable(table)?.scenes.find((s) => s.id === scene)?.amb ?? {};
  const amb: NonNullable<NightScene['amb']> = { ...has };
  for (const [a, re, level] of AMB) if (said(re) && !(amb[a]! >= level) && !((a === 'crickets' || a === 'birds') && !OUTSIDE.test(ready))) amb[a] ??= level;
  // one time of day at once: what the words say goes before what the ready scene has
  if (amb.birds && amb.crickets) delete amb[has.birds && !said(AMB[9][1]) ? 'birds' : has.crickets && !said(AMB[8][1]) ? 'crickets' : 'birds'];
  const changed = Object.keys(amb).join() !== Object.keys(has).join();
  return { fx: [...new Set(fx)].slice(0, SCENE_FX_MAX), ...(changed ? { amb } : {}) };
}

export interface Found extends Cues { ready: string; name: string; note: string; /** No word of ours in it: look at this one. */ guess: boolean }

const LEAD = /^\s*(?:[-*•–—·]+|#+|\(?\d{1,2}[.):-]|(?:scene|act|part|chapter|المشهد|مشهد|الفصل)\s*[\p{L}\p{N}]{0,8}\s*[:.\-–—]|(?:opening|start|beginning|middle|end|ending|finale|البداية|الوسط|النهاية)\s*[:：])\s*/iu;
/** Headings of a prepared session: the scenes are under these … */
const SCENES_UNDER = /^(?:strong start|opening|potential scenes|scenes?|the scenes|outline|plan|المشاهد|مشاهد|البداية(?: القوية)?|الخطة)$/iu;
/** … and what is under any other heading (secrets, people, treasure) is not a scene. */
const heading = (l: string): string | null => { const m = /^\s*(?:#+\s*(.+?)|(.{3,40}?))\s*[:：]?\s*$/u.exec(l); return m && (m[1] !== undefined || /[:：]\s*$/.test(l)) && !/^\s*(?:[-*•]|\d)/.test(l) ? (m[1] ?? m[2]).replace(/\*+/g, '').trim() : null; };
function underScenes(lines: string[]): string[] {
  if (!lines.some((l) => SCENES_UNDER.test(heading(l) ?? ''))) return lines;
  let on = false;
  return lines.filter((l) => { const h = heading(l); if (h === null) return on; on = SCENES_UNDER.test(h); return false; });
}

const THEN = /\s*(?:->|=>|→|←|[;؛]|[,،]?\s*\b(?:and then|then|finally|after that|afterwards)\b|[,،]?\s*(?<![\p{L}])(?:وبعدها|بعدها|وبعدين|بعدين|ثم|وأخيرا|وأخيرًا|وفي النهاية)(?![\p{L}]))[,،]?\s*/iu;
const COMMA = /\s*[,،]\s*(?:and\s+)?/iu;
/** Reads as a scene of its own: "the witch's hut", "an ambush", "they flee", «كوخ الساحرة». */
const STANDS = /^(?:an?|the|they|we|to|into|at|in|back|up|down)\s|^(?:ال|في |إلى |يوصل|يدخل|يلق)/iu;
/** A plan said in one breath ("the harbour, an ambush, the boss"): its parts, or null when it is ordinary prose. */
function oneBreath(line: string): string[] | null {
  const steps = line.split(THEN).map((x) => x.trim().replace(/^[,،.]+|[.,،]+$/g, '').trim()).filter(Boolean);
  const parts = steps.flatMap((x) => { const c = x.split(COMMA).filter(Boolean); return c.every((p) => p.length <= 48) ? c : [x]; });
  if (parts.length < 2 || (parts.length < 3 && steps.length < 2) || parts.some((p) => p.length > 90)) return null;
  return parts.filter((p) => matches(p).length).length * 2 >= parts.length ? parts : null;
}

/** The scenes in these notes, in order. Lines are scenes; one long text is cut into sentences, a short plan into its parts. */
export function scenesInNotes(notes: string): Found[] {
  const all = notes.replace(/\r/g, '').split('\n').map((l) => l.replace(/\*\*/g, '').trim()).filter(Boolean);
  const lines = underScenes(all);
  const said = lines.length === 1 && !LEAD.test(lines[0]) ? lines[0].split(/(?<=[.!?؟])\s+/).flatMap((x) => oneBreath(x)?.map((text) => ({ text, part: true })) ?? [{ text: x, part: false }]) : null;
  const pieces = said ?? lines.flatMap((l) => (LEAD.test(l) || l.length < 160 ? [l] : l.split(/(?<=[.!?؟])\s+/))).map((text) => ({ text, part: false }));
  const out: Omit<Found, 'fx'>[] = [];
  const used = new Set<string>();
  const more = (f: { note: string }, text: string) => { f.note = `${f.note} ${text}`.trim().slice(0, NOTE_MAX); };
  for (const p of pieces) {
    const marked = LEAD.test(p.text) || (p.part && STANDS.test(p.text));
    const text = p.text.replace(LEAD, '').trim();
    if (!text) continue;
    const head = /^([^:(\n]{2,48}):\s*(.*)$/su.exec(text) ?? /^(.{2,48}?)\s+[–—-]\s+(.*)$/su.exec(text);
    const title = head ? head[1].trim() : text.length <= 48 ? text.replace(/[.!؟?،,]+$/, '') : '';
    // the title says what the scene is; the words after it only help
    const by = [...new Set([...matches(title), ...matches(text)])];
    const id = by.find((x) => !used.has(x));
    if (!by.length && !marked) { const last = out.at(-1); if (last) more(last, text); continue; }
    if (by.length && !id) { const same = out.find((f) => f.ready === by[0]); if (same) { more(same, text); continue; } }
    if (id) used.add(id);
    out.push({ ready: id ?? '', name: title, note: (head ? head[2] : title ? '' : text).trim().slice(0, NOTE_MAX), guess: !id });
    if (out.length >= NIGHT_SCENES_MAX) break;
  }
  // a line with no word of ours takes what nobody else wanted, and says so
  const spare = ['wilderness/path', 'city/market', 'tavern/corner', 'dungeon/halls', 'desert/caravan', 'sea/island', 'city/temple'].filter((x) => !used.has(x));
  return out.flatMap((f) => { const ready = f.ready || spare.shift(); return ready ? [{ ...f, ready, ...cuesFor(ready, `${f.name} ${f.note}`) }] : []; });
}

/** The lines a private note needs in its field, about: for a browser that cannot fit a field to its text. */
export const noteRows = (note = ''): number => Math.min(5, note.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 34)), 0));
