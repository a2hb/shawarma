// What the assistant hears: the browser measures a render (studio/shared/src/tone.ts: loudness, band shares,
// width, onsets, crest per section) and this turns the numbers into findings in plain words, each with a
// suggested fix in Strudel terms. The thresholds are ours (private); the measuring is generic and public.
// The findings go to the model as a short readout (formatListen) and to the chat as a picture (listenCard.ts).
import { LIMIT_CEILING_DB, levelGainDb, TARGET_LUFS, type AnalysisReport, type SectionLevels, type ToneLevels } from '@shawarma/shared';

export type FindingKind = 'clipping' | 'quiet' | 'loud' | 'bassHeavy' | 'thin' | 'muddy' | 'harsh' | 'narrow' | 'flat' | 'noBuild' | 'busy';

export interface Finding {
  kind: FindingKind;
  /** The sections it is about (indexes into ListenResult.sections); empty for the whole song. */
  sections: number[];
  /** The band at fault, highlighted in the picture. */
  band?: 'bass' | 'lowMid' | 'high';
  /** 'fix' = worth fixing before sharing the song; 'note' = a matter of taste. */
  weight: 'fix' | 'note';
  /** What is heard, for the person ("the low-mids crowd the kick"). */
  says: string;
  /** The suggested fix, for the person ("thin the pads below 200 Hz"). */
  fix: string;
  /** How to do it in Strudel, for the model. */
  how: string;
}

export interface ListenSection { label: string; startSec: number; endSec: number; tone: ToneLevels; clipped: number }
export interface ListenResult { fromSec: number; toSec: number; whole: ToneLevels; clipped: number; sections: ListenSection[]; findings: Finding[] }

// Thresholds. Loudness in LUFS (streaming services play songs at about -14). Band shares are of the energy (0-1),
// and music is naturally bass-heavy by energy: pink noise, the usual reference for a balanced mix, measures bass
// 0.48 / low-mids 0.15 / mids 0.20 / highs 0.18 with these filters (tone.ts). So a kick-driven beat at 0.65-0.8 bass
// is normal (measured on the app's templates); the limits sit well past that.
export const STREAMING_LUFS = TARGET_LUFS;
/**
 * Playback and downloads level every track to STREAMING_LUFS and limit its peaks (shared/loudness.ts), so a track is
 * never too loud, too quiet or clipped any more. What is left to hear: peaks so far above the rest that the limiter
 * must take more than this off them (dB) at that loudness: the loud hits are squashed, the rest sounds small.
 */
const LIMIT_WORK_DB = 6;
const QUIET_LUFS = -20;      // after export (which raises the peak to -1 dBFS): still this quiet = too peaky
const BASS_HEAVY = 0.8;      // bass nearly all of it...
const BASS_HEAVY_REST = 0.05;  // ...and mids + highs nearly nothing
const THIN_BASS = 0.1;
const MUDDY = 0.45;          // low-mids about 4.7 dB over pink...
const MUDDY_CLEAR = 0.15;    // ...with little above them to keep it clear (pads with bright parts on top are fine)
const HARSH = 0.35;          // highs about 3 dB over pink
const NARROW = 0.01;
const MELODIC = 0.2;         // mids + highs share above which a mono mix is worth a note (drum-only beats are often mono)
const FLAT_CREST_DB = 6;
const NO_BUILD_LU = 1.5;     // every section within this of each other: no rise or fall
const BUSY_ONSETS = 14;      // onsets a second
const MIN_SECTION_SEC = 1;   // shorter sections are too short to judge on their own
const MIN_SHOWN_SEC = 0.25;  // shorter slivers of a section (at the window's edges) are left out

/** The tone limits other measures share (the rating, rate/score.ts). */
export const TONE_LIMITS = { thinBass: THIN_BASS, muddy: MUDDY, muddyClear: MUDDY_CLEAR } as const;

const pct = (x: number) => `${Math.round(x * 100)}%`;
/** "the intro", "the intro and outro", "the intro, verse and outro" */
const listNames = (names: string[]) => `the ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]}`;

/** Sections with tone measurements (older browsers send none: then there is nothing to listen to). */
function sectionsOf(r: AnalysisReport): ListenSection[] {
  return r.sections
    .filter((s): s is SectionLevels & { tone: ToneLevels } => Boolean(s.tone))
    .map((s) => ({ label: s.label, startSec: s.startSec ?? r.fromSec, endSec: s.endSec ?? r.toSec, tone: s.tone, clipped: s.clipped }))
    // a window that starts a moment before a section boundary catches a sliver of the one before: not a section heard
    .filter((s) => s.endSec - s.startSec >= MIN_SHOWN_SEC);
}

/** Findings for the render, most important first; null when the browser sent no tone measurements. */
export function listen(r: AnalysisReport): ListenResult | null {
  if (!r.tone) return null;
  const sections = sectionsOf(r);
  const whole = r.tone;
  const out: Finding[] = [];
  const judged = sections.map((s, i) => ({ s, i })).filter(({ s }) => s.endSec - s.startSec >= MIN_SECTION_SEC && s.tone.lufs > -60);
  const one = sections.length <= 1;

  // how much the limiter must take off the peaks once the track is levelled (the render is raw: no ceiling on it)
  const work = r.peakDb + levelGainDb(whole.lufs) - LIMIT_CEILING_DB;
  if (whole.lufs > -60 && work > LIMIT_WORK_DB) {
    const worst = sections.map((s, i) => ({ s, i })).sort((a, b) => b.s.clipped - a.s.clipped)[0];
    out.push({
      kind: 'clipping', sections: worst && worst.s.clipped > 0 && !one ? [worst.i] : [], weight: 'fix',
      says: `A few hits are far louder than the rest (${Math.round(work)} dB over what fits), so they get squashed and the rest sounds small.`,
      fix: 'Turn the loudest hits down a little.',
      how: 'lower .gain() on the layer with the sharpest peaks (often the kick, an 808 or a crash); do not change the overall level: playback and downloads level every track to -14 LUFS',
    });
  }
  // per-section problems, one finding per kind across the sections that have it
  const where = (ids: number[]) => (one ? '' : ` in ${listNames(ids.map((i) => sections.at(i)!.label))}`);
  const top = (ids: number[], f: (t: ToneLevels) => number) => pct(Math.max(...ids.map((i) => f(sections.at(i)!.tone))));
  const upTo = (ids: number[]) => (ids.length > 1 ? 'up to ' : '');
  const pick = (f: (t: ToneLevels) => boolean) => judged.filter(({ s }) => f(s.tone)).map(({ i }) => i);
  const bassy = pick((t) => t.bands.bass > BASS_HEAVY && t.bands.mid + t.bands.high < BASS_HEAVY_REST);
  if (bassy.length) out.push({
    kind: 'bassHeavy', sections: one ? [] : bassy, band: 'bass', weight: 'fix',
    says: `The bass is ${upTo(bassy)}${top(bassy, (t) => t.bands.bass)} of the energy${where(bassy)}, so it covers everything else.`,
    fix: 'Turn the bass and kick down a little, or shorten the bass notes.',
    how: 'lower .gain() on the bass/808 layer, or shorten it with .decay()/.release(); check the kick and bass are not both long and low',
  });
  const thin = whole.bands.bass >= THIN_BASS ? pick((t) => t.bands.bass < THIN_BASS) : [];
  if (thin.length && !one) out.push({
    kind: 'thin', sections: thin, band: 'bass', weight: 'note',
    says: `There's almost no bass${where(thin)}, so it sounds thin next to the rest.`,
    fix: 'Add a bass line or a low kick there, unless the thinness is on purpose.',
    how: 'add a low layer in that section (e.g. a sine or sawtooth bass an octave down, or bd)',
  });
  const muddy = pick((t) => t.bands.lowMid > MUDDY && t.bands.mid + t.bands.high < MUDDY_CLEAR);
  if (muddy.length) out.push({
    kind: 'muddy', sections: one ? [] : muddy, band: 'lowMid', weight: 'fix',
    says: `It's muddy${where(muddy)}: the low-mids are ${upTo(muddy)}${top(muddy, (t) => t.bands.lowMid)} of the energy, which clouds the low end.`,
    fix: 'Thin the pads or chords below about 200 Hz so the bass has room.',
    how: 'add .hpf(200) (or higher) to the pad/chord/keys layers in those sections; keep the bass and kick as they are',
  });
  const harsh = pick((t) => t.bands.high > HARSH);
  if (harsh.length) out.push({
    kind: 'harsh', sections: one ? [] : harsh, band: 'high', weight: 'fix',
    says: `It's harsh${where(harsh)}: the highs are ${upTo(harsh)}${top(harsh, (t) => t.bands.high)} of the energy.`,
    fix: 'Soften the hats and bright synths.',
    how: 'add .lpf(7000) or lower .gain() on the hi-hats/cymbals/bright leads',
  });
  if (whole.width < NARROW && whole.bands.mid + whole.bands.high > MELODIC) out.push({
    kind: 'narrow', sections: [], weight: 'note',
    says: 'Everything sits in the middle: the mix is mono.',
    fix: 'Spread a few layers left and right.',
    how: 'add .pan(0.3)/.pan(0.7) to hats or pads, or .jux(rev) on one layer; keep kick and bass centred',
  });
  if (whole.crestDb < FLAT_CREST_DB && whole.lufs > QUIET_LUFS) out.push({
    kind: 'flat', sections: [], weight: 'note',
    says: `The hits don't stand out (${whole.crestDb} dB between the peaks and the average): it sounds flat.`,
    fix: 'Give the drums more room: lower the pads, or shorten sustained sounds.',
    how: 'lower .gain() on sustained layers (pads, long notes) or shorten them with .release()',
  });
  if (judged.length >= 3) {
    const l = judged.map(({ s }) => s.tone.lufs);
    if (Math.max(...l) - Math.min(...l) < NO_BUILD_LU) out.push({
      kind: 'noBuild', sections: [], weight: 'note',
      says: 'Every section is about as loud as the others, so nothing builds or drops.',
      fix: 'Make the intro or a break quieter, so the main part hits harder.',
      how: 'in the intro/break sections lower .gain() or drop the kick and bass so the following section lands',
    });
  }
  const busy = pick((t) => t.onsetsPerSec > BUSY_ONSETS);
  if (busy.length) out.push({
    kind: 'busy', sections: one ? [] : busy, weight: 'note',
    says: `It's very busy${where(busy)}: up to about ${Math.round(Math.max(...busy.map((i) => sections.at(i)!.tone.onsetsPerSec)))} hits a second.`,
    fix: 'Leave some gaps: drop a layer or thin a fast pattern.',
    how: 'remove one rhythmic layer there, or replace some steps with ~ in the fastest pattern',
  });
  const order = (f: Finding) => (f.weight === 'fix' ? 0 : 1);
  out.sort((a, b) => order(a) - order(b));
  return { fromSec: r.fromSec, toSec: r.toSec, whole, clipped: r.clipped, sections, findings: out };
}

/** The readout the model gets: the numbers it may cite, then the findings with how to fix each. */
export function formatListen(l: ListenResult, levels: AnalysisReport): string {
  const t = (x: ToneLevels) => `${x.lufs} LUFS, bass ${pct(x.bands.bass)} / low-mid ${pct(x.bands.lowMid)} / mid ${pct(x.bands.mid)} / high ${pct(x.bands.high)}, width ${pct(x.width)}, ${x.onsetsPerSec} hits/s, crest ${x.crestDb} dB`;
  const lines = [
    `Listened to ${l.fromSec.toFixed(1)}-${l.toSec.toFixed(1)} s. The user sees a picture of this in the chat (sections, loudness, balance, findings); don't repeat the numbers, say what they mean.`,
    `Whole: ${t(l.whole)}; peak ${levels.peakDb.toFixed(1)} dBFS before levelling. Playback and downloads bring every track to ${STREAMING_LUFS} LUFS and limit its peaks, so overall loudness is never a problem to fix.`,
    ...l.sections.map((s) => `- ${s.label} (${s.startSec.toFixed(1)}-${s.endSec.toFixed(1)} s): ${t(s.tone)}`),
    l.findings.length ? 'Findings (shown to the user with these fixes):' : 'Findings: nothing stands out; the mix is balanced.',
    ...l.findings.map((f, i) => `${i + 1}. [${f.weight}] ${f.sections.length ? f.sections.map((i) => l.sections.at(i)?.label).join(', ') : 'whole track'}: ${f.says} Fix: ${f.fix} How: ${f.how}`),
  ];
  return lines.join('\n');
}
