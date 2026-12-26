// "The feel": when a request names a real artist, band, track, film or game, the model says in the SAME reply what
// it will aim for, in five plain lines (the describe_feel tool, ai/prompt.ts), and the chat shows them as a card.
// The product never writes the name and never claims likeness: this is the last guard on those five lines. With no
// list of artists, a name is found the only way a server can: the capitalised words of the person's own request.
// Best effort: a request typed all in small letters, or in a script with no capitals (Arabic), has no names to find;
// there the prompt's rule is the only guard.
import type { Feel } from '@shawarma/shared';
import { scrubName } from './replyClean';

export const FEEL_FIELDS = ['tempo', 'groove', 'key', 'sounds', 'mood'] as const satisfies readonly (keyof Feel)[];
/** The longest line of the card. */
export const FEEL_MAX = 90;

/** Capitalised words that are never a name: how a request starts and joins. Compared in small letters. */
const NEVER = new Set(('i i\'m i\'d the a an something anything make makes making made like give can could please add play want need create write do '
  + 'music track tracks beat beats bpm ok okay hi hey hello how what we you my me it this that some more less and but with for in of on to '
  + 'style sound sounds theme type slow slower fast faster dark darker bright happy sad calm chill').split(' '));
/** Music's own words: a name only next to another name ("Daft Punk" is one, "Punk" alone is a style). */
const MUSIC = new Set(('arabic khaleeji gulf saudi egyptian levantine latin african indian japanese korean celtic spanish turkish persian '
  + 'maqsum saidi hijaz maqam oud darbuka riq ney qanun piano guitar bass drums drum strings flute synth '
  + 'jazz house techno trap rock pop funk soul disco lofi lo-fi hip-hop hip hop rap ambient chiptune synthwave cinematic afrobeat reggae blues metal punk folk country classical '
  + 'tiktok youtube instagram d&d dnd rpg '
  // keys' modes and the drum machines the product ships: never a name in a line of the model's
  + 'major minor dorian phrygian lydian mixolydian aeolian locrian ionian bayati rast nahawand kurd saba sikah 808 909 tr-808 tr-909').split(' '));

const WORD = "\\p{Lu}[\\p{L}\\p{N}]*(?:['’&-][\\p{L}\\p{N}]+)*";
const RUN = new RegExp(`${WORD}(?: ${WORD})*`, 'gu');

/** The capitalised words of a request that may be a name (an artist, a band, a track, a film, a game), in order, once each. */
export function namesIn(request: string): string[] {
  const out: string[] = [];
  for (const m of request.matchAll(RUN)) {
    const words = m[0].split(' ').map((w) => w.replace(/['’]s$/i, '')).filter((w) => w.length >= 2 && !NEVER.has(w.toLowerCase()));
    // a run of music words only ("Arabic House") names a style, not a work
    if (!words.some((w) => !MUSIC.has(w.toLowerCase()))) continue;
    for (const w of words) if (!out.includes(w)) out.push(w);
  }
  return out;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Words that lean on a name: with the name gone they say nothing ("like", "in the style of"). */
const LEAN = '(?:sounds?\\s+(?:\\w+\\s+){0,2}like|feels?\\s+(?:\\w+\\s+){0,2}like|just\\s+like|in\\s+the\\s+(?:style|vein|spirit|manner|mood)\\s+of|inspired\\s+by|reminiscent\\s+of|similar\\s+to|borrowed\\s+from|as\\s+in|think|like|as|à\\s+la|a\\s+la|from|by)';
/** A claim of likeness, with a name or without: the card never makes one. */
const CLAIM = new RegExp([
  '\\b(?:sounds?|feels?|plays?)\\s+(?:\\w+\\s+){0,2}like\\b', '\\bin\\s+the\\s+(?:style|vein|spirit|manner)\\s+of\\b', '\\binspired\\s+by\\b', '\\breminiscent\\s+of\\b',
  '\\bsimilar\\s+to\\b', '\\bjust\\s+like\\b', '(?<![\\p{L}])(?:à|a)\\s+la(?![\\p{L}])', '\\p{Lu}[\\p{L}\\p{N}]*-style\\b',
  // the same in Arabic: in the way of, in the style of, inspired by, it recalls, it resembles
  'على\\s+طريقة', 'بأسلوب', 'بستايل', 'على\\s+ستايل', 'مستوحى\\s+من', 'مستوحاة\\s+من', 'يذك[ّ]?ر\\s+ب', 'يشبه', 'تشبه', 'شبيه\\s+ب',
].join('|'), 'iu');
const MARK = '\u0000';

/** A run of capitalised words the MODEL wrote that is no name: sentence case at the line's start, or words every line may use. */
function plainRun(run: string, at: number, line: string): boolean {
  const words = run.split(' ').map((w) => w.replace(/['’]s$/i, '').replace(/-(?:style|esque|like|type|ish)$/i, ''));
  if (words.every((w) => w.length <= 1 || NEVER.has(w.toLowerCase()) || MUSIC.has(w.toLowerCase()))) return true;
  // one word at the line's (or a sentence's) start, the next word in small letters: "Warm bass", "Steady 120 BPM"
  const start = at === 0 || /[.!?]\s*$/.test(line.slice(0, at));
  return start && words.length === 1 && !/-(?:style|esque|like|type|ish)$/i.test(run);
}

/** One line of the card: no name (of the request, or one the model wrote), no claim of likeness, one short line. '' when nothing is left. */
function cleanLine(text: string, names: readonly string[]): string {
  let s = scrubName(text).replace(/\s+/g, ' ').trim();
  if (names.length) {
    const any = names.map(esc).join('|');
    // "the Copper Owls", "Copper Owls's", "Copper Owls-style": the run of names with what hangs on it
    const run = new RegExp(`(?:\\bthe\\s+)?(?<![\\p{L}\\p{N}])(?:${any})(?![\\p{L}\\p{N}])(?:\\s+(?:${any})(?![\\p{L}\\p{N}]))*(?:['’]s)?(?:[- ]?(?:style|like|type|esque|ish)\\b)?`, 'giu');
    s = s.replace(run, MARK);
  }
  // a name the model brought itself ("Hans Zimmer-style church organ" for "music like Interstellar"; any name when the
  // request was typed in small letters): its capitalised run, with what hangs on it, goes the same way
  s = s.replace(RUN, (m: string, at: number, whole: string) => (plainRun(m, at, whole) ? m : MARK))
    .replace(new RegExp(`(?:\\bthe\\s+)?${MARK}(?:['’]s)?(?:[- ]?(?:style|like|type|esque|ish)\\b)?`, 'giu'), MARK);
  const lean = new RegExp(`\\b${LEAN}\\s*(?:(?:a|an|the)\\s+)?${MARK}.*$`, 'iu');
  const arabic = /[\u0600-\u06FF]/.test(s);
  const parts = s.split(/\s*[,;،؛]\s*/).map((clause) => {
    // a clause that claims likeness says nothing the card may say
    if (CLAIM.test(clause.replaceAll(MARK, 'x'))) return clause.includes(MARK) ? clause.replace(lean, '').replaceAll(MARK, '').replace(CLAIM, '') : '';
    return clause.includes(MARK) ? clause.replace(lean, '').replaceAll(MARK, ' ') : clause;
  }).map((c) => c.replace(/\s+/g, ' ').replace(/^[\s:.–-]+|[\s:.–-]+$/g, '').trim()).filter((c) => /[\p{L}\p{N}]/u.test(c));
  s = parts.join(arabic ? '، ' : ', ');
  if (s.length > FEEL_MAX) {
    const cut = s.slice(0, FEEL_MAX);
    s = cut.slice(0, Math.max(cut.lastIndexOf(' '), 1)).replace(/[\s,;:.–-]+$/, '');
  }
  // a line of one or two letters says nothing: dropped
  return s.length < 3 ? '' : s;
}

/** The fewest lines a card shows: with fewer left after the names are out, no card. */
export const FEEL_MIN_LINES = 3;

/**
 * The feel as the card may show it, from what the model sent and the person's request: the five lines with no name in
 * them. A line that is left empty (it was only a name, or a claim) is '' and the card leaves it out. Null when it is
 * not five lines of words, or fewer than FEEL_MIN_LINES are left: no card is better than half a card.
 */
export function cleanFeel(raw: unknown, request: string): Feel | null {
  if (!raw || typeof raw !== 'object') return null;
  const names = namesIn(request);
  const out = {} as Feel;
  for (const f of FEEL_FIELDS) {
    const v = (raw as Record<string, unknown>)[f];
    if (typeof v !== 'string') return null;
    out[f] = cleanLine(v, names);
  }
  return FEEL_FIELDS.filter((f) => out[f]).length >= FEEL_MIN_LINES ? out : null;
}

/** A sentence of the reply that claims likeness to a name of the request ("sounds like the Copper Owls"): never shown. */
export function claimsLikeness(sentence: string, names: readonly string[]): boolean {
  if (!names.length || !CLAIM.test(sentence)) return false;
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.map(esc).join('|')})(?![\\p{L}\\p{N}])`, 'iu').test(sentence);
}
