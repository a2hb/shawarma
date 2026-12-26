// The "Made for" pages. To add a page: write its content file (types.ts says what goes in it) and list it here;
// seo/routes.ts, the clips and the tests follow. The list page "What you can make" needs it in a group
// (landing/footerLinks.ts listGroups) and the server's PUBLIC_PAGES needs the path (tests say so).
import type { Lang } from '@shawarma/shared';
import { layOver, type Words } from '../layOver';
import { MADE_AR } from './ar';
import { CLAUDE_MUSIC } from './claude-music';
import { CHIPTUNE_MUSIC } from './chiptune-music';
import { CHORD_PROGRESSION } from './chord-progression';
import { CINEMATIC_MUSIC } from './cinematic-music';
import { DND_MUSIC } from './dnd-music';
import { DRUM_PATTERN } from './drum-pattern';
import { GAME_MUSIC } from './game-music';
import { HORROR_MUSIC } from './horror-music';
import { LOFI_STUDY_MUSIC } from './lofi-study-music';
import { LOOP_MAKER } from './loop-maker';
import { MUSIC_WITH_STEMS } from './music-with-stems';
import { SUNO_ALTERNATIVE } from './suno-alternative';
import { SYNTHWAVE_MUSIC } from './synthwave-music';
import type { MadeFor, MadeSong, MadeSongRef } from './types';
import { VIDEO_BACKGROUND_MUSIC } from './video-background-music';
import { ARABIC_MUSIC } from './arabic-music';
import { SEAMLESS_LOOP } from './seamless-loop';
import { MUSIC_LENGTH } from './music-length';
import { LOUDNESS } from './loudness';

export const MADE_PAGES: readonly MadeFor[] = [
  SUNO_ALTERNATIVE,
  DND_MUSIC,
  GAME_MUSIC,
  CHIPTUNE_MUSIC,
  SYNTHWAVE_MUSIC,
  LOFI_STUDY_MUSIC,
  HORROR_MUSIC,
  CINEMATIC_MUSIC,
  VIDEO_BACKGROUND_MUSIC,
  MUSIC_WITH_STEMS,
  DRUM_PATTERN,
  CHORD_PROGRESSION,
  LOOP_MAKER,
  CLAUDE_MUSIC,
  ARABIC_MUSIC,
  SEAMLESS_LOOP,
  MUSIC_LENGTH,
  LOUDNESS,
];

/**
 * Drafts: drawn by the same template and prerendered with noindex so they can be looked at, but in no footer,
 * sitemap, robots.txt or server list while they are being made (seo/routes.ts DRAFT_ROUTES). Nobody approves one:
 * once its tests pass, move it into MADE_PAGES and add its path to the server's PUBLIC_PAGES.
 */
export const DRAFT_MADE_PAGES: readonly MadeFor[] = [];

/** Every track a page holds: the ones it opens with, the rows further down, and those kept from the pages folded into it. */
export const songsOf = (p: MadeFor): readonly MadeSongRef[] => [...p.songs, ...(p.more ?? []).flatMap((m) => m.songs), ...(p.kept ?? [])];

/** Every song written for these pages, drafts too (not the ones they borrow, nor the tools' pairs: made/tools.ts). */
export const MADE_SONGS: readonly MadeSong[] = [...MADE_PAGES, ...DRAFT_MADE_PAGES].flatMap((p) => songsOf(p).flatMap((s) => ('own' in s ? [s.own] : [])));

/**
 * The "Made for" pages in a language: the English content with the Arabic text laid over it where an Arabic content
 * file exists (i18n/content.ts). Code, ids and paths are the same in every language.
 */
const WORDS: Partial<Record<Lang, Readonly<Record<string, Words<MadeFor>>>>> = { ar: MADE_AR };
const inLang = (pages: readonly MadeFor[], lang: Lang): readonly MadeFor[] => {
  const words = WORDS[lang];
  return words ? pages.map((p) => layOver(p, words[p.id])) : pages;
};
export const madePagesFor = (lang: Lang): readonly MadeFor[] => inLang(MADE_PAGES, lang);
export const draftMadePagesFor = (lang: Lang): readonly MadeFor[] => inLang(DRAFT_MADE_PAGES, lang);
