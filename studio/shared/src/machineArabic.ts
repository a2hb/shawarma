// Arabic mode for the machines: the daily track (dailyRequests.ts) and the library pages (library.ts) lead a third
// or more with Arabic sounds. A machine request for such a track goes to the model with the same precise Arabic mode
// hint a person's request gets (arabic.ts arabicHint: the maqam's notes as numbers, quarter tones included, the
// rhythm's pattern, the lead's sound), through the same server path (ai/agent.ts AgentInput.hint), and its notes are
// checked against the maqam the same way (server/src/ai/arabicCheck.ts).
//
// Where the picks come from:
// - the request's own words, when they name a maqam, a rhythm or a lead (arabicPicksIn: "oud" names the lead);
// - for the maqam and the rhythm, which no request's words name, the fixed table below: one maqam per Arabic request
//   or page, chosen for its mood, and a rhythm only where the words ask for drums. Written here, read by the owner,
//   never chosen at run time, so the same request always makes the same kind of track.
import { LEADS, MAQAMAT, RHYTHMS, type ArabicPicks, type LeadId, type MaqamId, type RhythmId } from './arabic';
import { DAILY_REQUESTS, type DailyRequest } from './dailyRequests';
import { LIBRARY_PAGES, libraryPageById } from './library';

const firstOf = <T extends { id: string; en: string; ar: string }>(list: readonly T[], words: string): T['id'] | undefined => {
  let best: { id: T['id']; at: number } | undefined;
  for (const x of list) {
    const re = new RegExp(`(?:^|[^\\p{L}])(?:${x.en}|(?:[وب])?(?:ال)?${x.ar})(?:$|[^\\p{L}])`, 'iu');
    const m = re.exec(words);
    if (m && (!best || m.index < best.at)) best = { id: x.id, at: m.index };
  }
  return best?.id;
};

/** The maqam, rhythm and lead the words name (English or Arabic); the first named lead when there are two. */
export function arabicPicksIn(words: string): ArabicPicks {
  const maqam = firstOf(MAQAMAT, words), rhythm = firstOf(RHYTHMS, words), lead = firstOf(LEADS, words);
  return { ...(maqam ? { maqam } : {}), ...(rhythm ? { rhythm } : {}), ...(lead ? { lead } : {}) };
}

/** Words that ask for an Arabic sound the engine has (the lists' "led by an Arabic sound"). */
const ARABIC_SOUND = /\b(?:oud|ney|darbuka|riq)\b/i;
/** Words that ask for drums (a rhythm then fits), and words that ask for none. */
const DRUMS = /\b(?:darbuka|riq|drums?|beat|hand drum)\b/i;
const NO_DRUMS = /\bno drums\b/i;

type Fixed = { maqam: MaqamId; rhythm?: RhythmId };

/** The daily track's Arabic requests: the maqam for each, and its rhythm where the words ask for drums. */
export const DAILY_ARABIC: Readonly<Record<string, Fixed>> = {
  'market-dusk': { maqam: 'bayati', rhythm: 'maqsum' },
  'lantern-walk': { maqam: 'kurd', rhythm: 'baladi' },
  'desert-chase': { maqam: 'hijaz', rhythm: 'malfuf' },
  'ney-dawn': { maqam: 'saba' },
  'riq-party': { maqam: 'rast', rhythm: 'maqsum' },
  'oud-rain': { maqam: 'nahawand' },
  'darbuka-dance': { maqam: 'hijaz', rhythm: 'saidi' },
  'ney-strings': { maqam: 'bayati' },
  'oud-bass-drive': { maqam: 'kurd', rhythm: 'maqsum' },
  'riq-coffee': { maqam: 'rast', rhythm: 'baladi' },
  'darbuka-boss': { maqam: 'hijaz', rhythm: 'saidi' },
  'oud-sea': { maqam: 'bayati', rhythm: 'baladi' },
  'ney-night': { maqam: 'saba' },
  'darbuka-run': { maqam: 'rast', rhythm: 'malfuf' },
  'ney-riq-tea': { maqam: 'bayati', rhythm: 'maqsum' },
  'oud-sunset': { maqam: 'hijaz', rhythm: 'saidi' },
};

/** The library's Arabic pages: the maqam of the page, and the rhythm its drum tracks use. */
export const LIBRARY_ARABIC: Readonly<Record<string, Fixed>> = {
  'oud-hand-drums-wedding-video': { maqam: 'rast', rhythm: 'maqsum' },
  'darbuka-beat-gym-video': { maqam: 'hijaz', rhythm: 'saidi' },
  'ney-calm-reading-video': { maqam: 'bayati' },
  'oud-podcast-intro': { maqam: 'nahawand', rhythm: 'maqsum' },
  'riq-claps-dance-clip': { maqam: 'hijaz', rhythm: 'maqsum' },
  'oud-bass-night-drive': { maqam: 'kurd' },
  'darbuka-riq-eid-video': { maqam: 'rast', rhythm: 'saidi' },
  'ney-strings-ramadan-evening': { maqam: 'saba', rhythm: 'baladi' },
  'oud-desert-travel-video': { maqam: 'hijaz', rhythm: 'malfuf' },
  'darbuka-strings-boss-fight': { maqam: 'kurd', rhythm: 'saidi' },
  'ney-wind-meditation': { maqam: 'saba' },
  'oud-cooking-video': { maqam: 'bayati', rhythm: 'baladi' },
  'riq-oud-coffee-gathering': { maqam: 'bayati', rhythm: 'maqsum' },
  'darbuka-product-video': { maqam: 'nahawand', rhythm: 'malfuf' },
};

/** The picks for request words with the fixed maqam and rhythm; the words' own names win; no rhythm when they ask for no drums. */
function picksFor(words: string, fixed: Fixed | undefined, lead?: LeadId): ArabicPicks | null {
  if (!fixed && !ARABIC_SOUND.test(words)) return null;
  const named = arabicPicksIn(words);
  const maqam = named.maqam ?? fixed?.maqam;
  const drums = DRUMS.test(words) && !NO_DRUMS.test(words);
  const rhythm = named.rhythm ?? (drums ? fixed?.rhythm : undefined);
  const l = named.lead ?? lead;
  const picks: ArabicPicks = { ...(maqam ? { maqam } : {}), ...(rhythm ? { rhythm } : {}), ...(l ? { lead: l } : {}) };
  return picks.maqam ? picks : null;
}

/** Arabic mode's picks for a daily request, or null (not an Arabic request). */
export function dailyArabicPicks(r: Pick<DailyRequest, 'id' | 'en'>): ArabicPicks | null {
  return picksFor(r.en, DAILY_ARABIC[r.id]);
}

/** Arabic mode's picks for a library page's track (its slot's request words), or null (not an Arabic page). */
export function libraryArabicPicks(pageId: string, words: string): ArabicPicks | null {
  const page = libraryPageById(pageId);
  if (!page || !LIBRARY_ARABIC[pageId]) return null;
  const lead = page.sound === 'oud' || page.sound === 'ney' ? page.sound : undefined;
  return picksFor(words, LIBRARY_ARABIC[pageId], lead);
}

/** For tests and the admin: every daily request and library page the tables name exists. */
export const machineArabicIds = () => ({
  daily: DAILY_REQUESTS.filter((r) => DAILY_ARABIC[r.id]).map((r) => r.id),
  library: LIBRARY_PAGES.filter((p) => LIBRARY_ARABIC[p.id]).map((p) => p.id),
});

// ---- "Make your own from this" keeps the picks ---------------------------------------------------------------

/**
 * The picks in an address (`&arabic=bayati,maqsum,oud`; an empty place is a picker left open): "Make your own from
 * this" on a daily or library page whose track used Arabic mode, so the question screen opens with the mode on and
 * the same picks. Only ids; the words stay in `ask`.
 */
export const arabicToParam = (p: ArabicPicks) => [p.maqam ?? '', p.rhythm ?? '', p.lead ?? ''].join(',');

/** The picks of `arabic=` (unknown ids dropped), or null when none is valid. */
export function arabicFromParam(v: string | null | undefined): ArabicPicks | null {
  if (!v || v.length > 40) return null;
  const [m, r, l] = v.split(',');
  const maqam = MAQAMAT.find((x) => x.id === m)?.id, rhythm = RHYTHMS.find((x) => x.id === r)?.id, lead = LEADS.find((x) => x.id === l)?.id;
  const picks: ArabicPicks = { ...(maqam ? { maqam } : {}), ...(rhythm ? { rhythm } : {}), ...(lead ? { lead } : {}) };
  return Object.keys(picks).length ? picks : null;
}

/** The home page's address with the words and, when the track used Arabic mode, its picks. */
export const askQuery = (words: string, arabic?: ArabicPicks | null) =>
  `?ask=${encodeURIComponent(words)}${arabic && Object.keys(arabic).length ? `&arabic=${encodeURIComponent(arabicToParam(arabic))}` : ''}`;
