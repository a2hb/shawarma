// The Arabic words of the third part of the "Made for" pages, by page id (made/ar/index.ts).
import type { Words } from '../../layOver';
import type { MadeFor } from '../types';
import { ARABIC_MUSIC_AR } from './arabic-music';
import { SEAMLESS_LOOP_AR } from './seamless-loop';
import { MUSIC_LENGTH_AR } from './music-length';
import { LOUDNESS_AR } from './loudness';

export const MADE_AR_3: Record<string, Words<MadeFor>> = {
  'arabic-music': ARABIC_MUSIC_AR,
  'seamless-loop': SEAMLESS_LOOP_AR,
  'music-length': MUSIC_LENGTH_AR,
  'loudness': LOUDNESS_AR,
};
