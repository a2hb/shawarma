/** The ambiences of the game table, in the order of the row. */
import { AMBIENCE_IDS } from '@shawarma/shared';
export const AMBIENCES = AMBIENCE_IDS;
export type AmbienceId = (typeof AMBIENCES)[number];
export const isAmbienceId = (x: unknown): x is AmbienceId => AMBIENCES.includes(x as AmbienceId);
