// "A track for someone": a start card asks for the occasion and three short questions, and the track's public page
// (/s/<id>) gets ONE line above its title, "Made for a friend · Graduation".
//
// The line is never the maker's own words: it is made here from two fixed values (an occasion and who the track is for,
// as a relation word, never a name), stored on the share as two enum values (server migration 075), checked by the
// server, and drawn as text (escaped) by the server's page body and the app's track page. Both use the words below,
// so the page says the same thing before and after the app runs.
//
// The name "Made for ..." belongs to the site's marketing pages (landing/made): this feature is "A track for someone"
// in every route, title and event; only the line on the page reads "Made for ...".

/** The four occasions. `friend`: no occasion, "No reason needed". */
export const SOMEONE_OCCASIONS = ['birthday', 'graduation', 'eid', 'friend'] as const;
export type SomeoneOccasion = (typeof SOMEONE_OCCASIONS)[number];

/** Who the track is for: a relation word from this list, never a typed name. */
export const SOMEONE_RELATIONS = ['friend', 'mum', 'dad', 'sister', 'brother', 'family'] as const;
export type SomeoneRelation = (typeof SOMEONE_RELATIONS)[number];

export interface SomeoneFor { occasion: SomeoneOccasion; relation: SomeoneRelation }

export const isSomeoneOccasion = (v: unknown): v is SomeoneOccasion => typeof v === 'string' && (SOMEONE_OCCASIONS as readonly string[]).includes(v);
export const isSomeoneRelation = (v: unknown): v is SomeoneRelation => typeof v === 'string' && (SOMEONE_RELATIONS as readonly string[]).includes(v);

/** Two stored values as a pair, or null when either is missing or not on the lists (an old row, a forged value). */
export function someoneFor(occasion: unknown, relation: unknown): SomeoneFor | null {
  return isSomeoneOccasion(occasion) && isSomeoneRelation(relation) ? { occasion, relation } : null;
}

type Lang = 'en' | 'ar';

/** The line's words, per language: who it is for (with "for" in Arabic, «لـ»), and the occasion (none for `friend`). */
const WORDS: Record<Lang, { who: Record<SomeoneRelation, string>; occasion: Record<SomeoneOccasion, string | null>; line(who: string, occasion: string | null): string }> = {
  en: {
    who: { friend: 'a friend', mum: 'my mum', dad: 'my dad', sister: 'my sister', brother: 'my brother', family: 'my family' },
    occasion: { birthday: 'Birthday', graduation: 'Graduation', eid: 'Eid', friend: null },
    line: (who, occasion) => (occasion ? `Made for ${who} · ${occasion}` : `Made for ${who}`),
  },
  ar: {
    who: { friend: 'لصديق', mum: 'لأمي', dad: 'لأبوي', sister: 'لأختي', brother: 'لأخوي', family: 'لأهلي' },
    occasion: { birthday: 'عيد ميلاد', graduation: 'تخرّج', eid: 'العيد', friend: null },
    line: (who, occasion) => (occasion ? `لحن ${who} · ${occasion}` : `لحن ${who}`),
  },
};

/** The page's line: "Made for a friend · Graduation", «لحن لصديق · تخرّج»; "Made for my sister" for no occasion. */
export function someoneLine(lang: Lang, f: SomeoneFor): string {
  const w = WORDS[lang];
  return w.line(w.who[f.relation], w.occasion[f.occasion]);
}
