// A part's readable name, sound first (the phone's parts list and the laptop's lanes). In English the code's name for it
// ("oudMelodyInMaqamHijazLow", "drums 2") becomes the sound and the rest of the code's words ("Oud — melody in maqam
// hijaz low"). In Arabic it is the sound alone, numbered when a sound repeats («عود»، «عود 2»): the code's words are
// English, and half-English lines are no good. A name with no known sound is «جزء N» there.
import type { SongPart } from '@shawarma/shared';
import { lang, t, type MessageKey } from '../i18n';

/** The sounds a name can start with (or name anywhere), as code words, longest first where they overlap. */
const SOUNDS: readonly (readonly [words: string, key: MessageKey])[] = [
  ['darbuka', 'studio.part.darbuka'], ['doum', 'studio.part.darbuka'], ['riq', 'studio.part.riq'], ['oud', 'studio.part.oud'], ['ney', 'studio.part.ney'],
  ['bongo', 'studio.part.bongos'], ['bongos', 'studio.part.bongos'], ['conga', 'studio.part.congas'], ['congas', 'studio.part.congas'],
  ['kick', 'studio.part.kick'], ['bd', 'studio.part.kick'], ['snare', 'studio.part.snare'], ['sd', 'studio.part.snare'], ['clap', 'studio.part.clap'], ['cp', 'studio.part.clap'],
  ['closed hats', 'studio.part.closedHats'], ['closed hat', 'studio.part.closedHats'], ['open hats', 'studio.part.openHat'], ['open hat', 'studio.part.openHat'],
  ['hihats', 'studio.part.hats'], ['hihat', 'studio.part.hats'], ['hi hats', 'studio.part.hats'], ['hats', 'studio.part.hats'], ['hat', 'studio.part.hats'], ['hh', 'studio.part.hats'],
  ['toms', 'studio.part.toms'], ['tom', 'studio.part.toms'], ['cymbal', 'studio.part.cymbal'], ['reverse cymbal', 'studio.part.reverseCymbal'], ['crash', 'studio.part.cymbal'],
  ['drums', 'studio.part.drums'], ['drum', 'studio.part.drums'], ['percussion', 'studio.part.percussion'], ['perc', 'studio.part.percussion'],
  ['sub bass', 'studio.part.subBass'], ['saw bass', 'studio.part.sawBass'], ['bassline', 'studio.part.bass'], ['bass', 'studio.part.bass'],
  ['supersaw lead', 'studio.part.supersawLead'], ['lead', 'studio.part.lead'], ['pluck', 'studio.part.pluck'], ['plucks', 'studio.part.pluck'],
  ['pad', 'studio.part.pad'], ['pads', 'studio.part.pad'], ['piano', 'studio.part.piano'], ['keys', 'studio.part.keys'], ['organ', 'studio.part.organ'],
  ['guitar', 'studio.part.guitar'], ['strings', 'studio.part.strings'], ['flute', 'studio.part.flute'], ['bells', 'studio.part.bells'],
  ['choir', 'studio.part.choir'], ['voice', 'studio.part.voice'], ['vocals', 'studio.part.voice'], ['vocal', 'studio.part.voice'],
  ['rain', 'studio.part.rain'], ['rainfall', 'studio.part.rain'], ['drizzle', 'studio.part.rain'],
  ['noise riser', 'studio.part.noiseRiser'], ['riser', 'studio.part.riser'], ['noise', 'studio.part.noise'], ['fx', 'studio.part.fx'],
  ['synth', 'studio.part.synth'], ['supersaw', 'studio.part.supersaw'], ['sawtooth', 'studio.part.sawSynth'], ['saw', 'studio.part.sawSynth'],
  ['square pluck', 'studio.part.pluck'], ['square', 'studio.part.squareSynth'], ['triangle', 'studio.part.softSynth'], ['sine', 'studio.part.sine'],
];
/** Words that name what a part does rather than its sound: used only when nothing names the sound. */
const ROLES: readonly (readonly [words: string, key: MessageKey])[] = [
  ['melody', 'studio.part.melody'], ['chords', 'studio.part.chords'], ['chord', 'studio.part.chords'], ['stabs', 'studio.part.chords'],
  ['arpeggio', 'studio.part.arpeggio'], ['arp', 'studio.part.arpeggio'], ['beat', 'studio.part.beat'], ['groove', 'studio.part.beat'],
];

/** The words of a code name: camelCase, snake_case, kebab-case, spaces and digits apart, lower case. */
export function nameWords(name: string): string[] {
  return name
    .replace(/^gm_/, '')
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-zA-Z])(\d)/g, '$1 $2')
    .split(/[^a-zA-Z\d]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
}

/** The longest dictionary entry at the earliest place in `words`: where it starts and ends, and its key. */
function find(words: string[], dict: typeof SOUNDS): { at: number; end: number; key: MessageKey } | null {
  for (let at = 0; at < words.length; at++) {
    let best: { at: number; end: number; key: MessageKey } | null = null;
    for (const [phrase, key] of dict) {
      const p = phrase.split(' ');
      if (p.every((w, k) => words[at + k] === w) && (!best || p.length > best.end - best.at)) best = { at, end: at + p.length, key };
    }
    if (best) return best;
  }
  return null;
}

const capital = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);

export interface PartName {
  /** The sound, in the page's language ("Oud", «عود»). */
  sound: string;
  /** The rest of the code's words ("melody in maqam hijaz"), or ''. */
  what: string;
  /** Both, as one line ("Oud — melody in maqam hijaz"). */
  full: string;
}

/** The first sound a sentence names ("softer drums" gives "Drums"), in the page's language; null when it names none. */
export function soundIn(text: string): string | null {
  const m = find(nameWords(text), SOUNDS);
  return m ? t(m.key) : null;
}

/** A part's readable name, sound first, in the page's language. */
export function partName(part: Pick<SongPart, 'name' | 'sound'>): PartName {
  const done = (sound: string, rest: string[]): PartName => {
    const what = lang() === 'ar' ? '' : rest.join(' ');
    return { sound, what, full: what ? `${sound} — ${what}` : sound };
  };
  const numbered = /^Part (\d+)$/.exec(part.name);
  if (numbered) return done(t('studio.part.n', { n: numbered[1] }), []);
  const words = nameWords(part.name);
  if (!words.length) return done(part.name, []);
  // "drums 2" (two parts with one name): the number stays with the sound
  const tail = words.length > 1 && /^\d+$/.test(words.at(-1)!) ? words.at(-1)! : null;
  const body = tail ? words.slice(0, -1) : words;
  const withTail = (s: string) => (tail ? `${s} ${tail}` : s);
  const rest = (m: { at: number; end: number }) => [...body.slice(0, m.at), ...body.slice(m.end)];
  const named = find(body, SOUNDS);
  if (named) return done(withTail(t(named.key)), rest(named));
  const played = part.sound ? find(nameWords(part.sound), SOUNDS) : null;
  if (played) return done(withTail(t(played.key)), body);
  const role = find(body, ROLES);
  if (role) return done(withTail(t(role.key)), rest(role));
  return done(withTail(capital(body.join(' '))), []);
}

/** The names of a track's parts, in order. In Arabic: the sound alone, the second of a sound «عود 2», the third «عود 3». */
export function partNames(parts: readonly Pick<SongPart, 'name' | 'sound'>[]): PartName[] {
  const names = parts.map(partName);
  if (lang() !== 'ar') return names;
  const seen = new Map<string, number>();
  return names.map(({ sound }, i) => {
    const known = /[\u0600-\u06FF]/.test(sound);
    const base = known ? sound.replace(/ \d+$/, '') : t('studio.part.n', { n: i + 1 });
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    const full = n > 1 ? `${base} ${n}` : base;
    return { sound: full, what: '', full };
  });
}
