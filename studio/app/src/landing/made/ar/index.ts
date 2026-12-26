// The Arabic words of the "Made for" pages, by page id (made/pages.ts lays them over the English pages). One file
// per page (made/ar/<id>.ts, exporting a Words<MadeFor>), gathered in part1.ts and part2.ts and joined here. Words
// only: code, ids, paths, sound names and emoji come from the English page. A page with no file here stays English.
import type { Words } from '../../layOver';
import type { MadeFor } from '../types';
import { MADE_AR_1 } from './part1';
import { MADE_AR_2 } from './part2';
import { MADE_AR_3 } from './part3';

export const MADE_AR: Readonly<Record<string, Words<MadeFor>>> = { ...MADE_AR_1, ...MADE_AR_2, ...MADE_AR_3 };
