// What is on the home page, as plain rules: the ideas in the track box, the ready tracks and Claude's three steps. No
// browser imports: the page (Landing.tsx, HomeSections.tsx, SongBox.tsx) and the tests use it. The words come from the
// catalogue while rendering: functions, never constants (the prerender renders both languages from one module).
import type { Lang } from '@shawarma/shared';
import { lang, t, tIn, type MessageKey } from '../i18n';


/** A track cover (tokens.css --cover-<name>). */
export type Cover = 'house' | 'ambient' | 'maqam' | 'yours' | 'boss' | 'sleep';

/** "0:20": a recording's length on its row. */
export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** Three one-tap requests: "Surprise me" makes a track from one of them. */
export type ChipId = 'lofi' | 'boss' | 'khaleeji';
export interface RequestChip { id: ChipId; text: string }
const CHIP_ORDER: Record<Lang, readonly ChipId[]> = { en: ['lofi', 'boss', 'khaleeji'], ar: ['khaleeji', 'lofi', 'boss'] };
export const requestChips = (l: Lang = lang()): readonly RequestChip[] =>
  CHIP_ORDER[l].map((id) => ({ id, text: t(`site.home.chip.${id}` as MessageKey) }));

/**
 * A ready track: a recording the site already ships (learn/audio.json key; no AI makes it), its name, its cover and a sentence that asks for that sound: "Make it mine" puts the sentence in the box.
 */
export type ReadyId = 'maqam' | 'tavern' | 'boss' | 'lofi' | 'sleep' | 'house' | 'ambient' | 'level' | 'hook' | 'drive' | 'trailer' | 'afro';
export interface ReadyTrack { id: ReadyId; clip: string; cover: Cover; name: string; ask: string }
const READY: Record<ReadyId, { clip: string; cover: Cover }> = {
  maqam: { clip: 'teaser-maqam', cover: 'maqam' },
  tavern: { clip: 'made-dnd-tavern', cover: 'yours' },
  boss: { clip: 'made-game-boss', cover: 'boss' },
  lofi: { clip: 'made-lofi-rain', cover: 'ambient' },
  sleep: { clip: 'made-meditate-sleep', cover: 'sleep' },
  house: { clip: 'teaser-house', cover: 'house' },
  ambient: { clip: 'teaser-ambient', cover: 'ambient' },
  level: { clip: 'made-game-level', cover: 'house' },
  hook: { clip: 'made-tiktok-hook', cover: 'maqam' },
  drive: { clip: 'made-synth-drive', cover: 'boss' },
  trailer: { clip: 'made-cinema-rise', cover: 'yours' },
  afro: { clip: 'made-loop-afro', cover: 'house' },
};
const ready = (id: ReadyId): ReadyTrack => ({
  id, ...READY[id], name: t(`site.ready.${id}.name` as MessageKey), ask: t(`site.ready.${id}.ask` as MessageKey),
});

/** The twelve ready tracks. */
export const readyTracks = (): readonly ReadyTrack[] => (Object.keys(READY) as ReadyId[]).map(ready);

/**
 * The ideas in the track box: a tap plays five seconds of a recording the site ships and writes a full request into
 * the box, to edit; a second tap on the same one, or "Make my track", makes it. The first FIRST_IDEAS stand in the
 * box, the rest behind "More" with "Surprise me". Games and game nights lead, as the visitors do; in Arabic the
 * Arabic sound does. `isNew`: the one style added last ("New"): on one entry at most, off again when it is no longer
 * new. None is today.
 */
export type BoxStyleId = 'maqsum' | 'lofi' | 'house' | 'game' | 'tavern';
export interface BoxStyle { id: BoxStyleId; clip: string; name: string; ask: string; isNew?: boolean }
const BOX_STYLES: Record<BoxStyleId, { clip: string; isNew?: boolean }> = {
  maqsum: { clip: 'teaser-maqam' },
  lofi: { clip: 'made-lofi-rain' },
  house: { clip: 'teaser-house' },
  game: { clip: 'made-game-boss' },
  tavern: { clip: 'made-dnd-tavern' },
};
const IDEA_ORDER: Record<Lang, readonly BoxStyleId[]> = { en: ['game', 'tavern', 'lofi', 'maqsum', 'house'], ar: ['maqsum', 'game', 'lofi', 'tavern', 'house'] };
export const FIRST_IDEAS = 3;
/** How long an idea plays. */
export const BOX_STYLE_SECONDS = 5;
export const boxStyles = (l: Lang = lang()): readonly BoxStyle[] => IDEA_ORDER[l]
  .map((id) => ({ id, ...BOX_STYLES[id], name: tIn(l, `site.box.style.${id}.name` as MessageKey), ask: tIn(l, `site.box.style.${id}.ask` as MessageKey) }));
/** "Surprise me": one tap makes a track from one of the three one-tap requests, picked at the tap. */
export const surpriseChip = (l: Lang = lang()): { id: 'surprise'; text: string; asks: readonly string[] } =>
  ({ id: 'surprise', text: tIn(l, 'site.box.surprise'), asks: requestChips(l).map((c) => c.text) });

/** The words a one-tap chip sends: its own words, or for "Surprise me" one of its requests (`random` in [0, 1)). */
export function chipWords(chip: { textContent: string | null; dataset: { tryAsks?: string } }, random: () => number = Math.random): string {
  let asks: unknown = null;
  try { asks = chip.dataset.tryAsks ? JSON.parse(chip.dataset.tryAsks) : null; } catch { asks = null; }
  const list = Array.isArray(asks) ? asks.filter((a): a is string => typeof a === 'string' && a.trim().length > 0) : [];
  return list.length ? list[Math.min(list.length - 1, Math.floor(random() * list.length))] : (chip.textContent ?? '');
}

/** "Works in Claude": the three steps to add Shawarma to Claude as a custom connector. */
export const claudeSteps = (): readonly { title: string; text: string }[] => (['open', 'paste', 'allow'] as const)
  .map((k) => ({ title: t(`site.home.claude.${k}.title`), text: t(`site.home.claude.${k}.text`) }));
