// "The feel": the five plain lines a reply aims for when the request named an artist or a known work. Plain rules
// with no imports, for the chat (chat/FeelCard.tsx) and the home page's card (landing/tryBox.ts) alike.
import type { Feel } from '@shawarma/shared';

/** The lines, in the card's order. */
export const FEEL_LINES = ['tempo', 'groove', 'key', 'sounds', 'mood'] as const satisfies readonly (keyof Feel)[];

/** The fewest lines a card shows (the server drops a line that was only a name or a claim: server/src/ai/feel.ts). */
export const FEEL_MIN_LINES = 3;
/** The lines of a feel that are there, in the card's order. */
export const feelLines = (f: Feel) => FEEL_LINES.filter((k) => f[k].trim());

/** The five lines of a feel, when `v` is one (each a string; one left empty is left out; three at least). */
export function asFeel(v: unknown): Feel | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (!FEEL_LINES.every((k) => typeof o[k] === 'string')) return null;
  if (FEEL_LINES.filter((k) => (o[k] as string).trim()).length < FEEL_MIN_LINES) return null;
  return { tempo: o.tempo as string, groove: o.groove as string, key: o.key as string, sounds: o.sounds as string, mood: o.mood as string };
}
