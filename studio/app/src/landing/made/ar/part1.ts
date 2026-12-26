// The Arabic words of the first half of the "Made for" pages, by page id (made/ar/index.ts joins the parts).
import type { Words } from '../../layOver';
import type { MadeFor } from '../types';
import { CHIPTUNE_MUSIC_AR } from './chiptune-music';
import { CINEMATIC_MUSIC_AR } from './cinematic-music';
import { DND_MUSIC_AR } from './dnd-music';
import { GAME_MUSIC_AR } from './game-music';
import { HORROR_MUSIC_AR } from './horror-music';
import { LOFI_STUDY_MUSIC_AR } from './lofi-study-music';
import { SUNO_ALTERNATIVE_AR } from './suno-alternative';
import { SYNTHWAVE_MUSIC_AR } from './synthwave-music';

export const MADE_AR_1: Readonly<Record<string, Words<MadeFor>>> = {
  'suno-alternative': SUNO_ALTERNATIVE_AR,
  'dnd-music': DND_MUSIC_AR,
  'game-music': GAME_MUSIC_AR,
  'chiptune-music': CHIPTUNE_MUSIC_AR,
  'synthwave-music': SYNTHWAVE_MUSIC_AR,
  'lofi-study-music': LOFI_STUDY_MUSIC_AR,
  'horror-music': HORROR_MUSIC_AR,
  'cinematic-music': CINEMATIC_MUSIC_AR,
};
