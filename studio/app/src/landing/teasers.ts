// The home page's example songs (Landing.tsx: the floating cards and "Hear what people are making"), a short clip
// each. Plain data: learn/audio.ts renders the clips from the templates (projects/templates.ts); a test keeps the
// names and words equal to the templates'.
import manifest from './learn/audio.json';

/** How long each clip is. */
export const TEASER_SECONDS = 14;

export interface Teaser {
  /** The template it plays. */
  id: string;
  /** Where the clip starts, in cycles: where the song is in full swing. */
  begin: number;
  /** The template's name and what you hear (its `sound`). */
  name: string;
  sound: string;
}

export const TEASERS: readonly Teaser[] = [
  { id: 'house', begin: 4, name: 'House groove', sound: 'A steady dance beat with a bouncing bass and piano chords.' },
  { id: 'ambient', begin: 8, name: 'Ambient pad', sound: 'Slow, soft chords that drift, with a few bell notes.' },
  { id: 'maqam', begin: 4, name: 'Maqam groove', sound: 'Darbuka drums in the maqsum rhythm under a melody in Hijaz.' },
];

export const teaserKey = (templateId: string) => `teaser-${templateId}`;

const files = manifest as Record<string, { file: string }>;
/** A teaser's recording, or null when it has none. */
export const teaserSrc = (id: string): string | null => {
  const key = teaserKey(id);
  return Object.hasOwn(files, key) ? `/learn-audio/${files[key].file}` : null;
};
