// Arabic mode's switch and picks on this device (off and visible for everyone else). The person's own choice is kept
// and wins over the page's language from then on.
import { useState } from 'react';
import { LEADS, MAQAMAT, RHYTHMS, type ArabicCard, type ArabicPicks, type Lang } from '@shawarma/shared';
import { lang } from '../i18n';

export interface ArabicState { on: boolean; picks: ArabicPicks }

const KEY = 'shawarma.arabicMode';
/** What the pickers start on the first time; each can be tapped off. */
export const FIRST_PICKS: ArabicPicks = { maqam: 'bayati', rhythm: 'maqsum', lead: 'oud' };

/** Only ids the app knows (a stored value may come from another version). */
export function cleanPicks(v: unknown): ArabicPicks {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const pick = <T extends { id: string }>(list: readonly T[], x: unknown) => list.find((i) => i.id === x)?.id as T['id'] | undefined;
  const maqam = pick(MAQAMAT, o.maqam), rhythm = pick(RHYTHMS, o.rhythm), lead = pick(LEADS, o.lead);
  return { ...(maqam ? { maqam } : {}), ...(rhythm ? { rhythm } : {}), ...(lead ? { lead } : {}) };
}

/** The stored choice, else on for the Arabic pages and off for the others. */
export function loadArabic(lang: Lang, storage: Pick<Storage, 'getItem'> | null = safeStorage()): ArabicState {
  try {
    const raw = storage?.getItem(KEY);
    if (raw) {
      const v = JSON.parse(raw) as { on?: unknown; picks?: unknown };
      return { on: v.on === true, picks: cleanPicks(v.picks) };
    }
  } catch { /* unreadable: as new */ }
  return { on: lang === 'ar', picks: FIRST_PICKS };
}

export function saveArabic(s: ArabicState, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try { storage?.setItem(KEY, JSON.stringify(s)); } catch { /* private mode: this visit only */ }
}

function safeStorage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}

/** A stored chat reply that carries Arabic mode's card (server: role 'assistant' with `arabic`). */
export function isArabicCard(v: unknown): v is ArabicCard {
  if (!v || typeof v !== 'object') return false;
  const c = v as Partial<ArabicCard>;
  return Boolean(c.picks && typeof c.picks === 'object') && (c.check === null || (typeof c.check === 'object' && Array.isArray(c.check?.outside)));
}

/** The switch and picks for the request screen, kept on this device as they change. */
export function useArabicMode(): [ArabicState, (next: ArabicState) => void] {
  const [state, setState] = useState(() => loadArabic(lang()));
  return [state, (next) => { setState(next); saveArabic(next); }];
}
