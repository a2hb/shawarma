// First sound fast: the groove a new track plays at once, while its first reply is written. Picked by plain keyword
// match of the request against the shipped grooves (prompt.ts GROOVES): no AI call, no network, the same answer for
// the same words. Nothing in the request names a shipped style: the simple beat every new track starts as. The
// starter is only played by the page: it is never saved and never the code the model edits.
import { moodOf, RHYTHMS, rhythmOf, tempoFor, type ArabicPicks, type Mood, type Rhythm, type StarterGroove } from '@shawarma/shared';
import { ASKS_ARABIC, GROOVES, grooveFor } from './prompt';

/** The simple beat a new track is created with (studio/app/src/projects/templates.ts, 'empty-beat'). */
export const SIMPLE_BEAT: StarterGroove = { id: 'beat', style: 'Simple beat', bpm: 120, code: 'setcpm(30) // 120 BPM\n\ns("bd*4, [~ hh]*4").gain(.8)\n' };

/** Each shipped groove's id (the page has its name in both languages) and the words that ask for it. */
const STYLES: readonly { id: string; groove: string; words: readonly string[] }[] = [
  { id: 'maqsum', groove: 'Maqsum (Arabic)', words: ['maqsum', 'maqsoum', 'arabic', 'arab', 'khaleeji', 'khaliji', 'gulf', 'oud', 'darbuka', 'tabla', 'dabke', 'middle eastern', 'oriental', 'belly dance', 'hand drums',
    'مقسوم', 'عربي', 'عربية', 'خليجي', 'خليجية', 'عود', 'طبول', 'طبلة', 'دربوكة', 'دبكة', 'شرقي', 'عرس'] },
  { id: 'saidi', groove: 'Saidi (Arabic)', words: ['saidi', 'saeedi', 'egyptian', 'صعيدي', 'مصري'] },
  { id: 'boombap', groove: 'Boom bap', words: ['boom bap', 'boombap', 'hip hop', 'hiphop', 'hip-hop', 'rap', 'old school', 'هيب هوب', 'راب'] },
  { id: 'house', groove: 'House', words: ['house', 'techno', 'club', 'disco', 'dance', 'edm', 'rave', 'هاوس', 'تكنو', 'ديسكو', 'رقص'] },
  { id: 'trap', groove: 'Trap', words: ['trap', 'drill', '808', '808s', 'تراب', 'دريل'] },
  { id: 'latin', groove: 'Latin congas', words: ['latin', 'salsa', 'conga', 'congas', 'bongo', 'bongos', 'reggaeton', 'samba', 'bossa', 'cumbia', 'لاتيني', 'سالسا', 'كونغا'] },
  { id: 'lofi', groove: 'Lo-fi', words: ['lofi', 'lo-fi', 'lo fi', 'chill', 'chillhop', 'study', 'relax', 'relaxing', 'calm', 'sleep', 'rainy', 'cafe', 'coffee',
    'لوفاي', 'لو فاي', 'هادي', 'هادية', 'هادئ', 'هادئة', 'مذاكرة', 'قهوة', 'مطر', 'نوم', 'استرخاء', 'رايق', 'رايقة'] },
];

const starterOf = (s: (typeof STYLES)[number]): StarterGroove => {
  const g = GROOVES.find((x) => x.style === s.groove);
  if (!g) throw new Error(`no shipped groove called ${s.groove}`);
  return { id: s.id, style: g.style, bpm: g.bpm, code: g.code };
};
/** Every starter: the simple beat, then one per shipped groove. */
export const STARTERS: readonly StarterGroove[] = [SIMPLE_BEAT, ...STYLES.map(starterOf)];

/** The request as words: lower case, Arabic letter forms and marks made plain, anything that is no letter or digit a space. */
function plain(request: string): string {
  return ` ${request.toLowerCase().normalize('NFKD').replace(/[ً-ٰٟـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
}

/** The code at another tempo: its setcpm(...) replaced. */
const atTempo = (code: string, bpm: number, beats: number) => code.replace(/setcpm\([^)]*\)(\s*\/\/[^\n]*)?/, `setcpm(${bpm}/${beats})`);

/**
 * The simple beat at the tempo of the groove idea the model gets for the same words (prompt.ts grooveFor, which picks
 * by mood too): the first track then starts at the tempo the starter played. Before, the beat was always 120 BPM and
 * the model's idea could be the boom bap at 88: a jump the moment the reply landed.
 */
function simpleBeat(request: string): StarterGroove {
  const bpm = grooveFor(request).bpm;
  return bpm === SIMPLE_BEAT.bpm ? SIMPLE_BEAT : { ...SIMPLE_BEAT, bpm, code: `setcpm(${bpm}/4) // ${bpm} BPM\n\ns("bd*4, [~ hh]*4").gain(.8)\n` };
}

/** An Arabic rhythm as a starter, at the mood's tempo: the shipped groove when there is one (maqsum, saidi), else its pattern. */
function rhythmStarter(r: Rhythm, mood: Mood): StarterGroove {
  const bpm = tempoFor(r, mood);
  const shipped = STARTERS.find((x) => x.id === r.id);
  if (shipped) return { ...shipped, bpm, code: atTempo(shipped.code, bpm, r.beats) };
  return { id: r.id, style: `${r.en} (Arabic)`, bpm, code: `setcpm(${bpm}/${r.beats}); s("${r.pattern}")` };
}

// a rhythm named in the words (English or Arabic), so "malfuf rhythm" starts as a malfuf
const RHYTHM_WORDS: Record<string, readonly string[]> = {
  maqsum: ['maqsum', 'maqsoum', 'مقسوم'], saidi: ['saidi', 'saeedi', 'صعيدي'], baladi: ['baladi'], malfuf: ['malfuf', 'malfouf', 'ملفوف'],
};

/** The first of `words` in the text (whole words): its position, or -1. */
function firstAt(text: string, words: readonly string[]): number {
  let best = -1;
  for (const w of words) { const at = text.indexOf(plain(w)); if (at >= 0 && (best < 0 || at < best)) best = at; }
  return best;
}

/**
 * The starter for a request. Arabic mode with a rhythm picked: that rhythm. Otherwise the shipped style whose word
 * comes first in it (whole words only); a request that asks for Arabic music (the model's own test, ASKS_ARABIC) is
 * always Arabic: a rhythm it names, else the Arabic groove the model gets as its idea. Else the simple beat. Arabic
 * rhythms and the simple beat play at the tempo of the request's mood (prompt.ts grooveFor gives the model the same).
 */
export function pickStarter(request: string, picks?: ArabicPicks): StarterGroove {
  const mood = moodOf(request);
  const picked = rhythmOf(picks?.rhythm);
  if (picked) return rhythmStarter(picked, mood);
  const text = plain(request);
  let best: { at: number; id: string } | null = null;
  for (const s of STYLES) {
    const at = firstAt(text, s.words);
    if (at >= 0 && (!best || at < best.at)) best = { at, id: s.id };
  }
  const arabic = ASKS_ARABIC.test(request);
  if (arabic) {
    const named = RHYTHMS.map((r) => ({ r, at: firstAt(text, RHYTHM_WORDS[r.id] ?? []) })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at)[0];
    if (named) return rhythmStarter(named.r, mood);
    const style = best && /\(Arabic\)/.test(STARTERS.find((x) => x.id === best!.id)!.style) ? best.id : arabicGrooveId(request);
    return rhythmStarter(rhythmOf(style)!, mood);
  }
  if (!best) return simpleBeat(request);
  const s = STARTERS.find((x) => x.id === best!.id)!;
  return /\(Arabic\)/.test(s.style) ? rhythmStarter(rhythmOf(s.id)!, mood) : s;
}

/** The Arabic groove a request draws when it names none (the same hash as prompt.ts grooveFor). */
function arabicGrooveId(request: string): string {
  let h = 2166136261;
  for (const ch of request) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619) >>> 0;
  const pool = GROOVES.filter((g) => /\(Arabic\)/.test(g.style));
  const g = pool[h % pool.length];
  return STYLES.find((s) => s.groove === g.style)!.id;
}
