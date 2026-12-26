// /learn/cheat-sheet in English (CheatSheet.tsx draws it; an Arabic cheatSheet.ar.tsx sits next to it). One of the
// three guides that may name the music engine. The rows (code and words) are snippets.ts's CHEAT_SHEET, in English;
// another language lays its words over them with `sheet` and `sounds` (lists by place, code unchanged).
import type { ReactNode } from 'react';
import { href } from '../../../i18n';
import type { Words } from '../../layOver';
import { C } from '../Code';
import type { CheatGroup, SOUND_NAMES } from '../snippets';

export interface CheatSheetText {
  title: string;
  lede: () => ReactNode;
  /** The sound names' line, under its heading. */
  soundsIntro: () => ReactNode;
  /** The last line of the page. */
  end: () => ReactNode;
  /** The rows' words in this language (English: snippets.ts as it is). */
  sheet?: Words<CheatGroup[]>;
  sounds?: Words<typeof SOUND_NAMES>;
}

export const CHEAT_SHEET_EN: CheatSheetText = {
  title: 'Strudel cheat sheet',
  lede: () => <>The parts of Strudel code you reach for most, on one page. Rows that start with a dot are functions you add to a pattern, and they chain: <C>s("bd*4").gain(.8).room(.3)</C>. New to the code? Start with the <a href={href('/learn/tutorial')}>tutorial</a>.</>,
  soundsIntro: () => <>Use these with <C>s()</C>. Many drums and instruments have several recordings, and a number picks one: <C>hh:2</C>.</>,
  end: () => <>For worked examples of these, see <a href={href('/learn/drum-patterns')}>drum patterns</a> and the <a href={href('/learn/examples')}>example tracks</a>.</>,
};
