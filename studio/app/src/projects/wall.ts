// The styles wall: every ready track the product really ships, to hear at once and to copy ("Make it mine"). A ready
// track is one that has BOTH its code (so a copy is a real track of the person's own) and a recording made from that
// code (landing/learn/audio.json, so a tap plays with no wait and no free change): the editor's starting tracks and
// the tracks written for the "Made for" pages. Nothing is made for the wall and no AI is called: a new ready track
// is a new entry in one of those lists, recorded with `pnpm learn-audio`. Left out: the simple beat (the wall's own
// button), and a track that is another one after a change (the pages' before-and-after pairs: the same track twice).
// Plain data and rules, no browser imports: wall.test.ts checks them, projects/StylesWall.tsx draws them.
import type { Lang } from '@shawarma/shared';
import { lang, tIn, type MessageKey } from '../i18n';
import type { Cover } from '../landing/homeScrollLogic';
import { CLIP_FILES, clipSrc, exampleKey } from '../landing/learn/audio';
import { madePagesFor, songsOf } from '../landing/made/pages';
import { madeClipKey } from '../landing/made/view';
import { BLANK_TEMPLATE, templatesFor } from './templates';

/** What a track is for: the wall's chips. */
export type WallKind = 'arabic' | 'games' | 'calm' | 'dance' | 'video' | 'film';
export const WALL_KINDS: readonly WallKind[] = ['arabic', 'games', 'calm', 'dance', 'video', 'film'];
/** A kind gets a chip only with this many tracks: one track is not a kind to choose. */
export const KIND_MIN = 3;

export interface WallTrack {
  /** The id /open?example= knows (projects/openLink.ts): a template's or a "Made for" track's. */
  id: string;
  name: string;
  /** What you hear, in a few words. */
  sound: string;
  code: string;
  /** Its recording and how long it is, in seconds. */
  src: string;
  seconds: number;
  cover: Cover;
  kind: WallKind;
}

/** The kind of each "Made for" page's tracks, by the page's id. */
const PAGE_KIND: Readonly<Record<string, WallKind>> = {
  'suno-alternative': 'calm', 'dnd-music': 'games', 'game-music': 'games', 'chiptune-music': 'games', 'synthwave-music': 'dance',
  'lofi-study-music': 'calm', 'horror-music': 'film', 'cinematic-music': 'film', 'video-background-music': 'video',
  'music-with-stems': 'dance', 'chord-progression': 'calm', 'loop-maker': 'dance', 'claude-music': 'calm', 'arabic-music': 'arabic',
};
const TEMPLATE_KIND: Readonly<Record<string, WallKind>> = { house: 'dance', ambient: 'calm', maqam: 'arabic', breakbeat: 'dance' };
/** A track whose kind is not its page's. */
const TRACK_KIND: Readonly<Record<string, WallKind>> = {
  'made-udio-first': 'dance', 'made-mcp-boss': 'games', 'made-mcp-written': 'dance', 'made-swap-piano': 'calm', 'made-ramadan-night': 'arabic',
  'set-market': 'arabic', 'set-desert': 'arabic', 'set-palace': 'arabic', 'set-battle': 'arabic', 'set-night': 'arabic',
};
/** One cover per kind, and a second so a row of one kind is not one colour. */
const COVERS: Readonly<Record<WallKind, readonly Cover[]>> = {
  arabic: ['maqam'], games: ['boss', 'yours'], calm: ['ambient', 'sleep'], dance: ['house', 'maqam'], video: ['yours', 'house'], film: ['sleep', 'boss'],
};
/**
 * Tracks whose name on their page is about the page, not the music ("The first version", "Written by the agent"):
 * the wall gives them a name and a line of their own (studio.wall.own.<id>.*).
 */
const OWN_WORDS: ReadonlySet<string> = new Set(['made-suno-first', 'made-udio-first', 'made-stems-all', 'made-claude-first', 'made-mcp-boss', 'made-mcp-written']);
/** The home page's twelve (landing/homeScrollLogic.ts READY, by this wall's ids): they come first, in its order. */
export const HOME_TWELVE: readonly string[] = ['maqam', 'made-dnd-tavern', 'made-game-boss', 'made-lofi-rain', 'made-meditate-sleep', 'house', 'ambient',
  'made-game-level', 'made-tiktok-hook', 'made-synth-drive', 'made-cinema-rise', 'made-loop-afro'];

type Raw = Pick<WallTrack, 'id' | 'name' | 'sound' | 'code' | 'kind'> & { clip: string };

/** Every ready track, in the page's language: the home page's twelve first, then the rest as their lists have them. */
export function wallTracks(l: Lang = lang()): WallTrack[] {
  const raw: Raw[] = [
    ...templatesFor(l).filter((x) => x.id !== BLANK_TEMPLATE.id).map((x) => ({ id: x.id, name: x.name, sound: x.sound, code: x.code, kind: TEMPLATE_KIND[x.id] ?? 'dance', clip: exampleKey(x.id) })),
    ...madePagesFor(l).flatMap((p) => songsOf(p).flatMap((s) => ('own' in s && !s.own.ask
      ? [{ id: s.own.id, name: s.own.name, sound: s.own.sound, code: s.own.code, kind: TRACK_KIND[s.own.id] ?? PAGE_KIND[p.id] ?? 'video', clip: madeClipKey(s.own) }] : []))),
  ];
  const place = (id: string) => { const i = HOME_TWELVE.indexOf(id); return i < 0 ? HOME_TWELVE.length : i; };
  const seen = new Map<WallKind, number>();
  return raw
    .map((r, i) => ({ r, i }))
    .sort((a, b) => place(a.r.id) - place(b.r.id) || a.i - b.i)
    .flatMap(({ r }) => {
      const src = clipSrc(r.clip);
      // no recording, no card: a tap must play at once
      if (!src || !r.code.trim()) return [];
      const n = seen.get(r.kind) ?? 0;
      seen.set(r.kind, n + 1);
      const own = OWN_WORDS.has(r.id);
      return [{
        id: r.id,
        name: own ? tIn(l, `studio.wall.own.${r.id}.name` as MessageKey) : r.name,
        sound: own ? tIn(l, `studio.wall.own.${r.id}.sound` as MessageKey) : r.sound,
        code: r.code, src, seconds: CLIP_FILES[r.clip]?.seconds ?? 0,
        cover: COVERS[r.kind][n % COVERS[r.kind].length], kind: r.kind,
      }];
    });
}

/** The kinds that get a chip: those with KIND_MIN tracks or more, in WALL_KINDS order, with how many. */
export function wallKinds(tracks: readonly WallTrack[]): { kind: WallKind; count: number }[] {
  return WALL_KINDS.map((kind) => ({ kind, count: tracks.filter((x) => x.kind === kind).length })).filter((k) => k.count >= KIND_MIN);
}

/** The cards a chip shows (`null`: all of them). */
export const wallShown = (tracks: readonly WallTrack[], kind: WallKind | null): readonly WallTrack[] => (kind ? tracks.filter((x) => x.kind === kind) : tracks);

/** "0:12 of 0:20": where the card that plays is. */
export const wallClock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
