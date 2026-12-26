// The "Made for" pages: one public page per thing people look for (a Suno alternative, D&D music, game music, lofi,
// video music, stems, a drum tool). Each page is one content file in this folder, drawn by one template
// (made/MadePage.tsx) and listed once in made/pages.ts. Plain data, no browser imports: the check service's tests
// evaluate every song, learn/audio.ts records them, projects/openLink.ts opens them.
import type { Lang } from '@shawarma/shared';
import type { Faq } from '../faq';
import type { SnippetId } from '../learn/snippets';
import type { MadeTool } from './tools';
import { RIGHTS_ANSWER } from '@shawarma/shared';
import { CREDITS_AR } from './ar/own';

/** A page's world (landing/worlds.css, landing/useCase.css): its scene, colours, title face and player. `brand` is the
 *  site's own look, `agent` is /developers' (landing/Developers.tsx): an agent's terminal at night. */
export type WorldTheme = 'halloween' | 'tavern' | 'pixel' | 'lofi' | 'editor' | 'mixer' | 'drum-machine' | 'brand'
  | 'synthwave' | 'cinema' | 'keys' | 'looper' | 'agent' | 'clay';

/** A song written for a page: its code is evaluated by the check service and recorded for its card. */
export interface MadeSong {
  /** `made-<page>-<name>` (two lofi songs keep their older `quick-` ids): the clip key and the /open?example= id. */
  id: string;
  emoji: string;
  name: string;
  /** What you hear, in a few words. */
  sound: string;
  /** The request that changed the song before it into this one (a before-and-after pair). */
  ask?: string;
  code: string;
  /** Where the recording starts, in cycles: the song in full swing. */
  clipFrom: number;
  /** The recording's key in learn/audio.json and its length, where they are not the id and MADE_SECONDS (learn/audio.ts). */
  clip?: string;
  seconds?: number;
}

/** A song a page plays: its own, or one the site already has (a guide's snippet). */
export type MadeSongRef =
  | { own: MadeSong }
  | { snippet: SnippetId; emoji: string; name: string; sound: string }
  /** One of the editor's starting tracks (projects/templates.ts), with the recording the examples guide plays. */
  | { template: string; emoji: string; name: string; sound: string };

/** A plain section of its own (the agent guides: setup cards for each agent, a table of tools), under the songs. */
export interface MadeSection {
  id: string;
  heading: string;
  text?: string;
  /** Cards side by side: a name, a line, and lines to paste or steps to follow. `badge`: the badge's two pictures. */
  cards?: { title: string; text: string; lines?: string; steps?: string[]; badge?: true }[];
  /** A plain table: the header row, then the rows (the first cell is code: a tool's name). */
  table?: { head: string[]; rows: string[][] };
  /** A link at the end of the section. */
  link?: { href: string; text: string };
}

export interface MadeFor {
  id: string;
  /** /suno-alternative, /make/<thing> or /tools/<thing>. */
  path: string;
  /** The page's name in the list page ("What you can make") and the other pages' lists. */
  name: string;
  /** One line under the name in the other pages' lists. */
  blurb: string;
  /** The <title>: under 60 characters. */
  title: string;
  /** The meta description: under 155 characters. */
  description: string;
  h1: string;
  /** The h1's last words, drawn in the world's second colour (must end the h1). */
  h1Tail: string;
  /** The page's world (landing/worlds.css): its scene, colours, title face and player. */
  theme: WorldTheme;
  /** The first paragraphs, short (none on a page that opens with `facts`). */
  intro: string[];
  /**
   * Dated facts on the first screen, in place of the first paragraphs: each a short label, one plain line and a
   * sentence, then one line saying when and where the facts were checked. Every sentence about another company here
   * must come from that company's own pages, with its date.
   */
  facts?: { label: string; items: { tag: string; head: string; text: string }[]; checked: string };
  /** A page of ours where this is ready to play now, first in the hero (D&D music: the game table). */
  door?: { href: string; text: string };
  songsHeading: string;
  /** 2 or 3 songs that play: the first in the big player at the top, the others as smaller cards under this heading
   *  (on the Suno page, all three as the story of one song). */
  songs: readonly MadeSongRef[];
  /** A small tool in place of the big player (made/tools.ts): pick two things, hear the pair, hand it to the box. */
  tool?: MadeTool;
  /** A tool for the visitor's own sound files in place of the big player (landing/filetools): nothing they drop leaves the browser. */
  fileTool?: FileToolKind;
  /** Plain side-by-side tables, one per other tool (the Suno and Udio page). */
  compare?: { heading: string; /** A line under the heading. */ text?: string; them: string; us: string; rows: { what: string; them: string; /** since when their cell is true */ since?: string; us: string }[];
    /** One line under the table: when and where their cells were read */ checked?: string;
    /** A link under the table: a source that is not the other tool's own page. */ link?: { href: string; text: string } }[];
  /** More rows of tracks, each under its own heading (the video page: for YouTube and TikTok, then for Ramadan). */
  more?: { heading: string; /** A line under the heading. */ text?: string; songs: readonly MadeSongRef[] }[];
  /** Tracks of pages that were folded into this one and that it does not show: they still open from the links that were
   *  sent (/open?example=) and stand on the app's styles wall. */
  kept?: readonly MadeSongRef[];
  /** Sections of their own, under the songs (made/MadePage.tsx draws them in the page's world). */
  sections?: MadeSection[];
  /** Why it fits: three short points (`steps`: they happen in order, so they are numbered). */
  points: { heading: string; steps?: boolean; items: { icon: string; title: string; text: string }[] };
  /** Things to ask for once the song plays. */
  asks: string[];
  faq: Faq[];
  /** The closing song box: its heading, a line, and the request already typed in. */
  box: { heading: string; text: string; request: string };
}

/** Who owns the music and where it may be used: the one rule (shared/rights.ts; never "royalty-free" or "copyright-free"). */
export const OWN_IT = RIGHTS_ANSWER.en;
export const CREDITS = 'Some built-in sounds ask for a credit; the list is on the Terms page.';
/** CREDITS as each language's content files write it: a page whose words have it links to the sound credits
 *  (made/MadePage.tsx, landing/Developers.tsx). The Arabic line is made/ar/own.ts CREDITS_AR. */
export const CREDITS_IN: { en: string } & Partial<Record<Lang, string>> = { en: CREDITS, ar: CREDITS_AR };

/** Which tool for a visitor's own file (landing/filetools). */
export type FileToolKind = 'loop' | 'length' | 'level';
