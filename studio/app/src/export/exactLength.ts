// A track made to an exact length, in the app: the one rule (shared fit.ts) with the notes read from the song runtime.
// Nothing is sent anywhere and no AI runs.
import { fitNoteRange, type FitSection, type Fitted, fitTrack, type NoteRow, OPEN_TRACK, type SongMap } from '@shawarma/shared';
import { getRuntime } from '../runtime/client';

/** What the rule needs to know about a track: its sections, its tempo and the notes its end is chosen from. */
export interface TrackFacts { code: string; sections: FitSection[]; cps: number; rows: NoteRow[] }

export async function readTrackFacts(code: string, map: SongMap | null): Promise<TrackFacts> {
  const sections = map?.sections.length ? map.sections.map((s) => ({ label: s.label, cycles: s.cycles })) : OPEN_TRACK;
  const { from, to } = fitNoteRange(sections);
  const r = await getRuntime().request({ type: 'noteFacts', code, begin: from, end: to });
  return { code, sections, cps: map?.cps ?? r.cps, rows: r.notes.map((n): NoteRow => [n[0], n[1], n[3], n[4], n[5]]) };
}

export const fitFacts = (f: TrackFacts, seconds: number, marks: readonly number[] = []): Fitted => fitTrack({ ...f, seconds, marks });
