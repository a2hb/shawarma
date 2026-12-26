// "Video for TikTok": the server decides what the clip shows; the browser draws, encodes and uploads it, and the
// export route turns it into an MP4.
//  - The window: 15 to 30 s, starting at the busiest section of the arrangement (most notes per second;
//    the later one on a tie, usually the drop). A loop gets about 15-30 s of itself. Songs under 15 s are
//    clipped whole.
//  - The notes in that window (from the song checker), for the moving roll.
//  - The mark: "shawarma.example" and, when the song is shared, its link. Pro can turn the mark off.
import { CLIP_MAX_SEC, type InspectReport } from '@shawarma/shared';

export const CLIP_MIN_SEC = 15;
/** The longest video for TikTok (shared: the app holds Free's device-saved video to it too). */
export { CLIP_MAX_SEC };
export const CLIP_FPS = 30;
export const CLIP_SIZE = { width: 1080, height: 1920 } as const;
/** Notes sent for drawing at most (a very busy song shows its first ones). */
export const CLIP_MAX_NOTES = 6000;

export interface ClipWindow { fromCycle: number; toCycle: number; fromSec: number; toSec: number; section: string | null }

/** The clip's window in whole cycles (see the top of this file). */
export function clipWindow(report: Pick<InspectReport, 'map' | 'sectionEventCounts'>, cps: number): ClipWindow {
  const c = cps > 0 && Number.isFinite(cps) ? cps : 0.5;
  const cycles = (sec: number) => Math.max(1, Math.round(sec * c));
  const map = report.map;
  if (!map || !map.sections.length || map.durationSec <= 0) {
    // a loop: whole cycles, at least CLIP_MIN_SEC, at most CLIP_MAX_SEC
    let n = Math.max(1, Math.ceil(CLIP_MIN_SEC * c));
    while (n > 1 && n / c > CLIP_MAX_SEC) n--;
    return { fromCycle: 0, toCycle: n, fromSec: 0, toSec: n / c, section: null };
  }
  const total = map.totalCycles;
  const totalSec = total / c;
  if (totalSec <= CLIP_MIN_SEC) return { fromCycle: 0, toCycle: total, fromSec: 0, toSec: totalSec, section: null };
  let best = 0, bestRate = -1;
  map.sections.forEach((s, i) => {
    const len = Math.max(1e-6, s.cycles / c);
    const rate = (report.sectionEventCounts[i] ?? 0) / len;
    if (rate >= bestRate) { best = i; bestRate = rate; }
  });
  const s = map.sections[best];
  const wantCycles = Math.min(cycles(CLIP_MAX_SEC), Math.max(cycles(CLIP_MIN_SEC), s.cycles));
  let from = s.startCycle;
  let to = Math.min(total, from + wantCycles);
  // too close to the end for a full clip: start earlier
  if ((to - from) / c < CLIP_MIN_SEC) { from = Math.max(0, total - cycles(CLIP_MIN_SEC)); to = total; }
  while (to - from > 1 && (to - from) / c > CLIP_MAX_SEC) to--;
  return { fromCycle: from, toCycle: to, fromSec: from / c, toSec: to / c, section: s.label };
}

/** A note to draw: seconds from the clip's start, how long it lasts, its row. */
export interface ClipNote { t: number; d: number; sound: string; note?: string | number }

/** Notes from the checker's rows (no durations there: a note lasts until that sound's next one, at most 0.5 s). */
export function clipNotes(rows: { sec: number; sound: string; note?: string | number }[], fromSec: number, toSec: number): ClipNote[] {
  const sorted = rows.filter((r) => r.sec >= fromSec - 1e-6 && r.sec < toSec).sort((a, b) => a.sec - b.sec).slice(0, CLIP_MAX_NOTES);
  const nextBySound = new Map<string, number>();
  const out: ClipNote[] = new Array(sorted.length);
  for (let i = sorted.length - 1; i >= 0; i--) {
    const r = sorted[i];
    const next = nextBySound.get(r.sound) ?? toSec;
    out[i] = { t: Math.round((r.sec - fromSec) * 1000) / 1000, d: Math.round(Math.max(0.06, Math.min(0.5, next - r.sec)) * 1000) / 1000, sound: r.sound, ...(r.note !== undefined ? { note: r.note } : {}) };
    nextBySound.set(r.sound, r.sec);
  }
  return out;
}

export interface ClipMark { title: string; line: string }

/** The mark: always on Free (and trials); Pro may turn it off. The line points at the shared song if there is one. */
export function clipMark(opts: { pro: boolean; wanted: boolean; host: string; shareId: string | null }): ClipMark | null {
  if (opts.pro && !opts.wanted) return null;
  return { title: opts.host, line: opts.shareId ? `remix it: ${opts.host}/s/${opts.shareId}` : 'make music with code' };
}
