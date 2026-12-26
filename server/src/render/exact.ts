// A track made to an exact length on the server: the app's own rule (shared fit.ts), with the notes read by the check
// service. No AI runs, and the saved track is not changed: only the code of this one render is.
import { fitNoteRange, fitTrack, type NoteRow, OPEN_TRACK } from '@shawarma/shared';
import { inspect, queryNotes } from '../check/client';

/** The track cannot be made to that length by rule. */
export class ExactLengthError extends Error {}

export async function exactCode(code: string, seconds: number, ownerId: string, ask = { inspect, queryNotes }): Promise<string> {
  const who = { user: ownerId };
  const map = (await ask.inspect(code, who)).map;
  const sections = map?.sections.length ? map.sections.map((s) => ({ label: s.label, cycles: s.cycles })) : OPEN_TRACK;
  const { from, to } = fitNoteRange(sections);
  const r = await ask.queryNotes(code, from, to, who);
  const fit = fitTrack({ code, sections, cps: map?.cps ?? r.cps, seconds, rows: r.notes as NoteRow[] });
  if (!fit.ok) throw new ExactLengthError(`This track cannot be made to ${seconds} seconds by itself: its sections or its tempo are written in a way that cannot be rearranged. Ask change_song for the length, or end the code with one arrange() of plain [cycles, pattern] sections.`);
  return fit.code;
}
