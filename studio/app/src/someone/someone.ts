// "A track for someone". The question screen has one more start card: pick the occasion (Birthday, Graduation, Eid,
// A friend), answer three short questions with one tap each (who it is for, as a relation word from a fixed list;
// how it should feel; which sound leads), and the answers become ONE request sentence. Nothing new on the server
// writes the request.
//
// This browser remembers which of its tracks were made this way (the occasion and who, never words of the maker's),
// so the share made from any of its share buttons sets the line.
//
// No free text: a "what do they like" field was left out on purpose. The chat may echo a request's words into the
// track's code, and the code is public on the track page ("See how it is made"), so typed words could reach the page.
//
// The events below count exactly that, with nothing personal.
import { someoneLine, SOMEONE_OCCASIONS, SOMEONE_RELATIONS, type SomeoneFor, type SomeoneOccasion, type SomeoneRelation, isSomeoneOccasion, isSomeoneRelation } from '@shawarma/shared';
import { lang, langHeaders, tIn, type MessageKey } from '../i18n';
import { track } from '../seo/track';

export { SOMEONE_OCCASIONS, SOMEONE_RELATIONS };
export type { SomeoneFor, SomeoneOccasion, SomeoneRelation };

export const SOMEONE_FEELS = ['calm', 'proud', 'funny', 'big'] as const;
export type SomeoneFeel = (typeof SOMEONE_FEELS)[number];
export const SOMEONE_SOUNDS = ['oud', 'piano', 'synth', 'strings'] as const;
export type SomeoneSound = (typeof SOMEONE_SOUNDS)[number];

export interface SomeoneAnswers { occasion: SomeoneOccasion; relation: SomeoneRelation; feel: SomeoneFeel; sound: SomeoneSound }

/** The one-tap answers already chosen when an occasion is picked. */
export const DEFAULTS: Record<SomeoneOccasion, { feel: SomeoneFeel; sound: SomeoneSound }> = {
  birthday: { feel: 'big', sound: 'synth' },
  graduation: { feel: 'proud', sound: 'strings' },
  eid: { feel: 'calm', sound: 'oud' },
  friend: { feel: 'calm', sound: 'piano' },
};

// ---- the steps: never ask again what was already answered ------------------------------------------ The occasion
// "A friend" already says who the track is for, so "Who is it for?" (which offered "A friend" again) is skipped for
// it. Eid is "for the family": "My family" is chosen already, and can be changed. How it should feel and which sound
// leads are chosen already from the occasion (DEFAULTS), on one step, and can be changed there.

export type SomeoneStep = 'occasion' | 'who' | 'style';
/** The answer an occasion gives by itself: that question is not asked. */
export const IMPLIED_RELATION: Partial<Record<SomeoneOccasion, SomeoneRelation>> = { friend: 'friend' };
/** The answer an occasion suggests: chosen already when the question shows. */
export const SUGGESTED_RELATION: Partial<Record<SomeoneOccasion, SomeoneRelation>> = { eid: 'family' };

/** The steps for an occasion (before one is picked: the full three). */
export function someoneSteps(occasion: SomeoneOccasion | null): SomeoneStep[] {
  return occasion && IMPLIED_RELATION[occasion] ? ['occasion', 'style'] : ['occasion', 'who', 'style'];
}

/**
 * Who the track is for once the occasion is picked: the occasion's own answer, else the person's earlier answer, else
 * the occasion's suggestion; null: still to be asked.
 */
export function relationAfter(occasion: SomeoneOccasion, before: SomeoneRelation | null, beforeOccasion: SomeoneOccasion | null = null): SomeoneRelation | null {
  const implied = IMPLIED_RELATION[occasion];
  if (implied) return implied;
  // an answer the person gave stays; one the earlier occasion gave by itself (or suggested) does not
  const givenByOccasion = beforeOccasion !== null && (IMPLIED_RELATION[beforeOccasion] === before || SUGGESTED_RELATION[beforeOccasion] === before);
  if (before && !givenByOccasion) return before;
  return SUGGESTED_RELATION[occasion] ?? null;
}

/** The step after `step` for this occasion, or null after the last one. */
export function stepAfter(step: SomeoneStep, occasion: SomeoneOccasion | null): SomeoneStep | null {
  const steps = someoneSteps(occasion);
  return steps[steps.indexOf(step) + 1] ?? null;
}

type Lang = 'en' | 'ar';

/** The request sentence from the answers, in the page's language: "A proud graduation track for a friend, led by warm strings. …" */
export function someoneRequest(a: SomeoneAnswers, l: Lang = lang()): string {
  return tIn(l, `someone.req.${a.occasion}` as MessageKey, {
    feel: tIn(l, `someone.reqFeel.${a.feel}` as MessageKey),
    who: tIn(l, `someone.reqWho.${a.relation}` as MessageKey),
    sound: tIn(l, `someone.reqSound.${a.sound}` as MessageKey),
  });
}

/** The new track's name (and its public page's title): "Graduation day". Never anything typed. */
export const someoneTrackName = (occasion: SomeoneOccasion, l: Lang = lang()) => tIn(l, `someone.name.${occasion}` as MessageKey);

/** The line the public page will show, for the note under "Who is it for?". */
export const previewLine = (f: SomeoneFor, l: Lang = lang()) => someoneLine(l, f);

// ---- this browser's tracks made from the card ------------------------------------------------------------------------

const KEY = 'shawarma.someone';
/** The most tracks remembered (the oldest go first). */
const KEEP = 50;
const storage = (): Storage | null => { try { return window.localStorage; } catch { return null; } };

function readAll(s: Storage | null): Record<string, SomeoneFor> {
  try {
    const raw = JSON.parse(s?.getItem(KEY) ?? '{}') as Record<string, { occasion?: unknown; relation?: unknown }>;
    const out: Record<string, SomeoneFor> = {};
    for (const [id, v] of Object.entries(raw ?? {})) if (isSomeoneOccasion(v?.occasion) && isSomeoneRelation(v?.relation)) out[id] = { occasion: v.occasion, relation: v.relation };
    return out;
  } catch { return {}; }
}

/** Remembers that the track `projectId` was made for someone (only the two fixed values). */
export function rememberSomeone(projectId: string, f: SomeoneFor, s: Storage | null = storage()): void {
  const all = readAll(s);
  delete all[projectId];
  all[projectId] = { occasion: f.occasion, relation: f.relation };
  const ids = Object.keys(all);
  for (const id of ids.slice(0, Math.max(0, ids.length - KEEP))) delete all[id];
  try { s?.setItem(KEY, JSON.stringify(all)); } catch { /* full or blocked: the share simply has no line */ }
}

/** Whether (and for whom) this browser made the track from the card; null for any other track. */
export const someoneOf = (projectId: string, s: Storage | null = storage()): SomeoneFor | null => readAll(s)[projectId] ?? null;

// ---- the server ------------------------------------------------------------------------------------------------------

const call = async (url: string, init: RequestInit = {}): Promise<Response> => fetch(url, { ...init, headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), ...langHeaders() } });

/**
 * Asked before the questions: can a new track be made now? The plan's track limit in the server's own words, or null.
 * A server that does not know the question (local mode, or the release before this one during a deploy), or no answer
 * at all: null (the request itself still says the truth if it is refused).
 */
export async function trackRoom(): Promise<{ message: string; upgrade: boolean } | null> {
  try {
    const r = await call('/api/someone/room');
    if (!r.ok) return null;
    const body = (await r.json()) as { ok?: boolean; error?: string; canUpgrade?: boolean };
    return body.ok === false && body.error ? { message: body.error, upgrade: Boolean(body.canUpgrade) } : null;
  } catch { return null; }
}

/**
 * Sets the line on the track's share, right after it was shared, when this browser made it from the card. Never throws:
 * a server from before this release (404) or no network leaves the page without the line, and the share stands.
 */
export async function shareForSomeone(projectId: string, s: Storage | null = storage()): Promise<boolean> {
  const f = someoneOf(projectId, s);
  if (!f) return false;
  try {
    const r = await call(`/api/projects/${encodeURIComponent(projectId)}/share/for`, { method: 'PUT', body: JSON.stringify(f) });
    if (!r.ok) return false;
    track('someone-shared', { occasion: f.occasion });
    return true;
  } catch { return false; }
}

// ---- "Make one for someone" on a shared page --------------------------------------------------------------------------

/** The public page's button: the app's /open address with the card's question (signed out, sign-in comes first). */
export const SOMEONE_OPEN = '/open?someone=1';
let asked = false;
/** /open?someone=1 was the page's address (projects/openLink.ts reads it before the address goes back to /). */
export const noteSomeoneAsk = (search: string) => { if (new URLSearchParams(search).get('someone') === '1') asked = true; };
/** The card's sheet is waiting to open (App shows the question screen over an open track). */
export const someoneAsked = () => asked;
/** The card takes the ask once, and opens its sheet. */
export const takeSomeoneAsk = () => { const was = asked; asked = false; return was; };
