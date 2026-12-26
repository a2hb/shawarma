// The question screen's four ways to start (seven ways to start that all looked different). Now one row of four
// equal cards, and the chosen card's panel under them: Describe it (the request box), Game night board (the scenes),
// For someone (the steps) and Start from a ready track (the styles wall). Pure, so tests can read it;
// projects/AskFirst.tsx draws it.
import { MAX_SCENES } from '@shawarma/shared';
import { lang, t, tIn, type MessageKey } from '../i18n';

export const ASK_CARDS = ['describe', 'board', 'someone', 'ready'] as const;
export type AskCard = (typeof ASK_CARDS)[number];
/** The cards that show a panel on this screen (the ready tracks open the styles wall instead). */
export type PanelCard = Exclude<AskCard, 'ready'>;

export const isAskCard = (v: unknown): v is AskCard => typeof v === 'string' && (ASK_CARDS as readonly string[]).includes(v);

/**
 * The card chosen when the screen opens: the one a link asked for (the home page's "Make a board", a shared track's
 * "Make one for someone"), else Describe it. A card that needs the chat is never chosen while the chat is off.
 */
export function firstCard(asked: AskCard | null, chatOff = false): AskCard {
  if (chatOff) return 'ready';
  return asked ?? 'describe';
}

/**
 * A tap on a card: the panel it opens (the same card again keeps it open: a card is not a switch). The ready tracks
 * open the wall, so the panel under the cards stays as it was.
 */
export function chooseCard(now: PanelCard, tapped: AskCard): { panel: PanelCard; wall: boolean } {
  return tapped === 'ready' ? { panel: now, wall: true } : { panel: tapped, wall: false };
}

// ---- links that open the screen on a card ----------------------------------------------------------------------------

/** The home page's "Make a board": /open?start=board (signed out, Root sends it through sign-in and back). */
export const BOARD_OPEN = '/open?start=board';
let asked: AskCard | null = null;
/** /open?start=<card> was the page's address (projects/openLink.ts reads it before the address goes back to /). */
export function noteStartCard(search: string): void {
  const v = new URLSearchParams(search).get('start');
  if (isAskCard(v) && v !== 'describe') asked = v;
}
/** A card is waiting to be chosen (App shows the question screen over an open track). */
export const startCardAsked = (): boolean => asked !== null;
/** The card waiting, without taking it (a first render may run twice). */
export const peekStartCard = (): AskCard | null => asked;
/** The screen takes the card once. */
export const takeStartCard = (): AskCard | null => { const was = asked; asked = null; return was; };

// ---- the game night board's scenes -------------------------------------------------------------------------------------

/** The scenes the board starts with (Travel, Fight, Boss, Rest) and the ideas to add. */
export const BOARD_SCENES = ['tavern', 'travel', 'fight', 'boss', 'rest'] as const;
export const SCENE_IDEAS = ['dungeon', 'market', 'victory', 'sad'] as const;
/** A scene's name as typed: at most this long (the board's own name limit is 40; a chip stays short). */
export const SCENE_NAME_MAX = 24;
export const sceneWord = (id: string) => t(`studio.ask.scene.${id}` as MessageKey);
export const defaultScenes = (): string[] => BOARD_SCENES.map(sceneWord);

const same = (a: string, b: string) => a.toLocaleLowerCase() === b.toLocaleLowerCase();

/** A scene added: trimmed, at most SCENE_NAME_MAX letters, never twice (any case), at most MAX_SCENES in all. */
export function addScene(list: readonly string[], name: string): string[] {
  const n = name.replace(/\s+/g, ' ').trim().slice(0, SCENE_NAME_MAX).trim();
  if (!n || list.length >= MAX_SCENES || list.some((s) => same(s, n))) return [...list];
  return [...list, n];
}
export const removeScene = (list: readonly string[], name: string): string[] => list.filter((s) => s !== name);
/** The ideas not on the board yet. */
export const sceneIdeasLeft = (list: readonly string[]): string[] => SCENE_IDEAS.map(sceneWord).filter((w) => !list.some((s) => same(s, w)));
/** A board needs two scenes or more (shared/scenes.ts MIN_SCENES: one scene is a loop, not a set). */
export const BOARD_MIN = 2;

/**
 * The one request the board sends (intent 'board'): "Music for our Friday game: tavern, travel, fight, boss, rest".
 * English writes the scenes in small letters, as a sentence does; Arabic joins them with «،».
 */
export function boardRequest(scenes: readonly string[], l = lang()): string {
  const list = l === 'ar' ? scenes.join('، ') : scenes.map((s) => s.toLocaleLowerCase('en')).join(', ');
  return tIn(l, 'studio.ask.boardWords', { scenes: list });
}
