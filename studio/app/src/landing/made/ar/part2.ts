// The Arabic words of the second half of the "Made for" pages, by page id (made/ar/index.ts joins them in).
import type { Words } from '../../layOver';
import type { MadeFor } from '../types';
import { CHORD_PROGRESSION_AR } from './chord-progression';
import { CLAUDE_MUSIC_AR } from './claude-music';
import { DRUM_PATTERN_AR } from './drum-pattern';
import { LOOP_MAKER_AR } from './loop-maker';
import { MUSIC_WITH_STEMS_AR } from './music-with-stems';
import { VIDEO_BACKGROUND_MUSIC_AR } from './video-background-music';

export const MADE_AR_2: Record<string, Words<MadeFor>> = {
  'video-background-music': VIDEO_BACKGROUND_MUSIC_AR,
  'music-with-stems': MUSIC_WITH_STEMS_AR,
  'drum-pattern': DRUM_PATTERN_AR,
  'chord-progression': CHORD_PROGRESSION_AR,
  'loop-maker': LOOP_MAKER_AR,
  'claude-music': CLAUDE_MUSIC_AR,
};
